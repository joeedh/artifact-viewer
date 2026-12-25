import { isMobileUI, simple } from "path.ux";

import type { Reach, ServerMessage } from "../../shared/protocol";
import { LibraryEditor } from "../editors/library/library_editor";
import { PhoneShell } from "../editors/phone/phone_shell";
import { Connection, socketUrl } from "../model/connection";
import { Library, type Artifact } from "../model/library";
import { SceneFeed } from "../model/scene_feed";
import { Settings, type SettingsStore } from "../model/settings";
import { View } from "../model/view";
import { SceneBody } from "../scene/scene_body";
import { Studio } from "../scene/studio";
import { activeStage } from "../stage/stage_view";
import { ThumbnailMaker } from "../stage/thumbnails";
import "../ops/index";
import { addScreenKeys } from "./commands";
import { ViewerContext } from "./context";
import { buildDesktopLayout } from "./layout";
import { desktopShell } from "./shell";

const REFUSAL_TIME = 5000;

/** The viewer's state: the library, what is open, the settings and the connection. */
export class ViewerState extends simple.AppState {
  readonly library = new Library(() => this.api.notifyChange());
  readonly view = new View(this.library);
  readonly settings: Settings;
  readonly thumbnails = new ThumbnailMaker((id, version, data, step) =>
    this.connection?.send({ type: "thumb", id, version, data, step })
  );
  /** The phone's shell, which a desktop does not have. */
  phone: PhoneShell | undefined;
  connected = false;
  /** False only after a connection was lost, so that starting up shows no warning. */
  everConnected = false;
  lastRefusal = "";
  /** How other devices can reach this viewer, as the server last said. */
  reach: Reach = { lan: false };
  /** How long a refusal stays on the status line, in milliseconds. */
  refusalTime = REFUSAL_TIME;
  /** The uid of an artifact that has just arrived, for the library to bring in. */
  arrived = -1;

  /** The steps of the scene that is open. */
  private feed: SceneFeed | undefined;
  private connection: Connection | undefined;
  /** Draws scenes for the agents that ask. */
  private readonly studio = new Studio({
    send     : (message, data) => this.connection?.send(message, data),
    versionOf: (id, version) =>
      this.library.findId(id)?.info.versions.find((info) => info.version === version),
    onStage: () => {
      const body = activeStage()?.body;
      return body instanceof SceneBody ? body : undefined;
    },
  });
  private refusalTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(store?: SettingsStore) {
    super(ViewerContext);
    this.settings = new Settings(store);
    this.defaultEditorClass = LibraryEditor;
  }

  override createNewFile() {}

  override makeScreen() {
    super.makeScreen();
    addScreenKeys(this.screen!.keymap);
    if (isMobileUI()) {
      this.phone = new PhoneShell(this);
    } else {
      buildDesktopLayout(this.screen!);
    }
  }

  connect() {
    this.connection = new Connection(
      socketUrl(),
      isMobileUI() ? "phone" : desktopShell() ? "electron" : "desktop",
      (message) => this.receive(message),
      (open) => {
        this.connected = open;
        this.everConnected ||= open;
        if (open) {
          this.feed?.ask();
        }
        this.api.notifyChange();
      }
    );
    this.connection.open();
  }

  /** Acts on one message from the server. */
  receive(message: ServerMessage) {
    switch (message.type) {
      case "snapshot": {
        const first = !this.library.loaded;
        this.library.replaceAll(message.artifacts);
        if (first) {
          this.openFirst();
        } else if (this.settings.follow && !this.phone) {
          this.openNewest();
        }
        break;
      }
      case "artifact": {
        const known = this.library.findId(message.artifact.id);
        const before = known?.newest.version;
        const artifact = this.library.upsert(message.artifact);
        // a new thumbnail is announced the same way, and is no arrival
        if (before !== artifact.newest.version) {
          this.arrived = artifact.uid;
          this.followTo(artifact);
        }
        break;
      }
      case "scene-log":
      case "scene-step":
        this.feed?.receive(message);
        this.studio.receive(message);
        break;
      case "ask":
        this.studio.ask(message);
        return;
      case "reach":
        this.reach = { lan: message.lan, tailscale: message.tailscale };
        break;
      case "error":
        console.warn(message.message);
        break;
    }
    this.api.notifyChange();
  }

  /** Starts reading a scene's steps, in place of those of the last scene that was open. */
  openFeed(id: string, version: number): SceneFeed {
    this.feed = new SceneFeed(id, version, (message) => this.connection?.send(message));
    return this.feed;
  }

  closeFeed() {
    this.feed = undefined;
  }

  /** Opens `artifact` at `version`, or at its newest. */
  open(artifact: Artifact, version = artifact.newest.version) {
    this.view.artifact = artifact.uid;
    this.view.version = version;
    this.view.clearStage();
    const hash = `#${artifact.id}${version === artifact.newest.version ? "" : `@${version}`}`;
    if (this.phone) {
      this.phone.showViewer(hash);
    } else {
      history.replaceState(null, "", hash);
    }
    this.api.notifyChange();
  }

  /** Records the reason a refused command gave, and clears it after a while. */
  showRefusal(reason: string) {
    this.lastRefusal = /[.!?]$/.test(reason) ? reason : reason + ".";
    clearTimeout(this.refusalTimer);
    if (Number.isFinite(this.refusalTime)) {
      this.refusalTimer = setTimeout(() => this.clearRefusal(), this.refusalTime);
    }
    this.api.notifyChange("lastRefusal");
  }

  clearRefusal() {
    clearTimeout(this.refusalTimer);
    if (this.lastRefusal !== "") {
      this.lastRefusal = "";
      this.api.notifyChange("lastRefusal");
    }
  }

  // the artifact the address names, else the newest; a phone starts at its library
  private openFirst() {
    const hash = decodeURIComponent(location.hash.slice(1));
    const [, id, version] = /^(.*?)(?:@(\d+))?$/.exec(hash)!;
    const named = this.library.findId(id);
    if (named) {
      const known = named.info.versions.some((v) => v.version === Number(version));
      this.open(named, known ? Number(version) : undefined);
      this.settings.follow &&= this.view.isNewest;
    } else if (!this.phone) {
      this.openNewest();
    }
  }

  private openNewest() {
    const newest = this.library.shown[0];
    if (newest && (newest.uid !== this.view.artifact || this.view.hasLaterVersion)) {
      this.open(newest);
    }
  }

  // an arrival the project or the search hides is not opened over what the person chose to see
  private followTo(artifact: Artifact) {
    const shows = this.library.shown.includes(artifact);
    if (this.settings.follow && shows && (!this.phone || this.phone.viewerOpen)) {
      this.open(artifact);
    }
  }
}
