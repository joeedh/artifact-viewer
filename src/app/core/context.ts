import type { DataAPI, DataStruct } from "path.ux";

import { Commenting } from "../model/commenting";
import { Artifact, Library, Project } from "../model/library";
import { Backdrops, Settings } from "../model/settings";
import { View } from "../model/view";
import type { ViewerState } from "./appstate";
import { desktopShell } from "./shell";

/**
 * The app's context class. The simple framework wraps it and adds `screen`, `api`,
 * `toolstack`, `state` and the message functions. Every piece of state that a command reads is
 * a datapath under it.
 */
export class ViewerContext {
  declare readonly state: ViewerState;

  get library(): Library {
    return this.state.library;
  }
  get view(): View {
    return this.state.view;
  }
  get comment(): Commenting {
    return this.state.commenting;
  }
  get settings(): Settings {
    return this.state.settings;
  }
  /** Whether the server is reachable. */
  get connected(): boolean {
    return this.state.connected;
  }
  /** The reason the last refused command gave, as the status line shows it. */
  get lastRefusal(): string {
    return this.state.lastRefusal;
  }
  /** Whether this window can open the system's file browser. */
  get hasDesktopShell(): boolean {
    return desktopShell() !== undefined;
  }
  /** Whether other devices can reach this viewer over Tailscale. */
  get hasTailscale(): boolean {
    return this.state.reach.tailscale !== undefined;
  }
  /** Whether the phone shows an artifact, with the library behind it. */
  get viewerOpen(): boolean {
    return this.state.phone?.viewerOpen ?? false;
  }

  static defineAPI(api: DataAPI, st: DataStruct): DataStruct {
    st.struct("library", "library", "Library", libraryStruct(api));
    st.struct("view", "view", "View", viewStruct(api));
    st.struct("comment", "comment", "Comment", commentStruct(api));
    st.struct("settings", "settings", "Settings", settingsStruct(api));
    st.bool("connected", "connected", "Connected").readOnly().noUndo();
    st.string("lastRefusal", "lastRefusal", "Last refusal").readOnly().noUndo();
    st.bool("hasDesktopShell", "hasDesktopShell", "Desktop window").readOnly().noUndo();
    st.bool("viewerOpen", "viewerOpen", "Viewer open").readOnly().noUndo();
    st.bool("hasTailscale", "hasTailscale", "Reachable over Tailscale").readOnly().noUndo();
    return st;
  }
}

function settingsStruct(api: DataAPI) {
  const st = api.mapStruct(Settings, true);
  st.bool("follow", "follow", "Follow newest")
    .description("Open each new artifact as it arrives")
    .noUndo();
  st.enum("backdrop", "backdrop", Backdrops, "Backdrop", "What lies behind a picture or a model")
    .uiNames({ GREY: "Grey", BLACK: "Black", WHITE: "White", CHECKER: "Checkered" })
    .noUndo();
  return st;
}

function commentStruct(api: DataAPI) {
  const st = api.mapStruct(Commenting, true);
  st.bool("on", "on", "Commenting").readOnly().noUndo();
  st.bool("aiming", "aiming", "Choosing what to comment on").readOnly().noUndo();
  st.bool("writing", "writing", "Writing a comment").readOnly().noUndo();
  st.bool("canSend", "canSend", "Has a comment to send").readOnly().noUndo();
  return st;
}

function viewStruct(api: DataAPI) {
  const st = api.mapStruct(View, true);
  st.int("artifact", "artifact", "Open artifact").readOnly().noUndo();
  st.int("version", "version", "Open version").readOnly().noUndo();
  st.float("zoom", "zoom", "Zoom").readOnly().noUndo();
  st.int("step", "step", "Step").readOnly().noUndo();
  st.int("steps", "steps", "Steps").readOnly().noUndo();
  for (const [path, name] of [
    ["hasNewer", "Has a newer artifact"],
    ["hasOlder", "Has an older artifact"],
    ["isNewest", "Newest artifact"],
    ["hasEarlierVersion", "Has an earlier version"],
    ["hasLaterVersion", "Has a later version"],
    ["hasFile", "Has a file"],
    ["zoomable", "Can zoom"],
    ["turnable", "Can turn"],
    ["hasActualSize", "Has an actual size"],
    ["hasSteps", "Has steps"],
    ["hasStepBefore", "Has a step before"],
    ["hasStepAfter", "Has a step after"],
    ["playing", "Playing"],
    ["live", "Live"],
    ["cameraFree", "Camera moved by hand"],
  ]) {
    st.bool(path, path, name).readOnly().noUndo();
  }
  // a version is its own key, since an artifact never has two with one number
  st.list<View, number, number | undefined>("", "versions", {
    getStruct: () => api.mapStruct(VersionRow, true),
    get      : (_api: DataAPI, view: View, key: number) => view.versions.find((v) => v === key),
    getKey   : (_api: DataAPI, _view: View, version: number | undefined) => version,
    getIter  : (_api: DataAPI, view: View) => view.versions,
    getLength: (_api: DataAPI, view: View) => view.versions.length,
  });
  return st;
}

/** Stands for a version in the data API, which needs a class for each list's members. */
class VersionRow {}

function libraryStruct(api: DataAPI) {
  const st = api.mapStruct(Library, true);
  st.string("search", "search", "Search")
    .description(
      "Show only artifacts whose name, title, note, project, session or kind has these words"
    )
    .noUndo();
  st.int("project", "project", "Project").readOnly().noUndo();
  st.bool("loaded", "loaded", "Loaded").readOnly().noUndo();

  const artifact = api.mapStruct(Artifact, true);
  artifact.string("name", "name", "Name").readOnly().noUndo();
  artifact.string("title", "title", "Title").readOnly().noUndo();
  const project = api.mapStruct(Project, true);
  project.string("label", "label", "Name").readOnly().noUndo();
  project.int("count", "count", "Artifacts").readOnly().noUndo();

  listByUid(st, "artifacts", artifact, (library) => library.artifacts);
  listByUid(st, "shown", artifact, (library) => library.shown);
  listByUid(st, "projects", project, (library) => library.projects);
  return st;
}

function listByUid<T extends { uid: number }>(
  st: DataStruct,
  name: string,
  struct: DataStruct,
  all: (library: Library) => T[]
) {
  st.list<Library, number, T | undefined>("", name, {
    getStruct: () => struct,
    get: (_api: DataAPI, library: Library, key: number) => all(library).find((x) => x.uid === key),
    getKey   : (_api: DataAPI, _library: Library, item: T | undefined) => item?.uid,
    getIter  : (_api: DataAPI, library: Library) => all(library),
    getLength: (_api: DataAPI, library: Library) => all(library).length,
  });
}
