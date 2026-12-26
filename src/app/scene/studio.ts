import {
  MAX_SHOT,
  type AskPageMessage,
  type ClientMessage,
  type ServerMessage,
  type VersionInfo,
} from "../../shared/protocol";
import { SceneFeed } from "../model/scene_feed";
import { inspectScene } from "./inspect";
import { takeShot } from "./shot";
import { History } from "./state";
import { World } from "./world";

/** How long one question may take. The server has given up on it by then. */
const LONGEST = 45_000;
/** How long a scene that is not on the screen is kept for the next question. */
const KEPT = 60_000;

/** A scene that can be drawn for an agent. */
export interface Sitter {
  readonly feed: SceneFeed;
  readonly world: World;
  readonly history: History;
  /** How many edits the steps in `history` have had. */
  readonly revision: number;
  readonly disposed: boolean;
  /** Puts back what the person sees, if they see it. */
  restore(): void;
}

/** What the page does for the studio. */
export interface StudioHost {
  send(message: ClientMessage, data?: ArrayBuffer): void;
  versionOf(id: string, version: number): VersionInfo | undefined;
  /** The scene on the stage, if there is one. */
  onStage(): Sitter | undefined;
}

/** Answers agents' questions about scenes, one at a time, without changing what the person sees. */
export class Studio {
  private queue: Promise<void> = Promise.resolve();
  private aside: Aside | undefined;
  private asideTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly host: StudioHost) {}

  ask(question: AskPageMessage) {
    this.queue = this.queue.then(async () => {
      const { ref } = question;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, failed) => {
        timer = setTimeout(() => failed(new Error("The scene took too long to load.")), LONGEST);
      });
      try {
        await Promise.race([this.answer(question), late]);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.host.send({ type: "answer", ref, error: reason });
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /** Hands on the steps of a scene that is not on the stage. */
  receive(message: ServerMessage) {
    if (message.type === "scene-log") {
      this.aside?.feed.receive(message);
    }
  }

  private async answer(question: AskPageMessage) {
    const { ref, what, step, width, height, notes, comment, at, revision } = question;
    const sitter = await this.sitterFor(question);
    const { world, history } = sitter;
    const state = history.state(step);
    // from here to `restore` nothing waits, so the screen never shows any of it
    let canvas: HTMLCanvasElement | undefined;
    let report;
    try {
      if (what === "inspect") {
        report = inspectScene(world, state, step, history.up, width / height);
      } else {
        const partway = at === undefined ? undefined : { from: history.state(step - 1), at };
        const options = { notes, comment, partway };
        ({ canvas, report } = takeShot(world, state, step, { width, height }, options));
      }
    } finally {
      sitter.restore();
    }
    report = { ...report, ...(revision === undefined ? {} : { revision }) };
    if (!canvas) {
      this.host.send({ type: "answer", ref, report });
      return;
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob || blob.size > MAX_SHOT) {
      throw new Error("The picture is too large. Ask for a smaller one.");
    }
    const data = await blob.arrayBuffer();
    this.host.send({ type: "answer", ref, report, bytes: data.byteLength }, data);
  }

  /** Finds or makes a scene with the files of the step loaded. */
  private async sitterFor(question: AskPageMessage): Promise<Sitter> {
    const { id, version, step, at = 1, revision = 0 } = question;
    const steps = at < 1 ? [step - 1, step] : [step];
    const shown = this.host.onStage();
    if (shown?.feed.id === id && shown.feed.version === version) {
      const isReady = await Promise.race([this.prepare(shown, steps, revision), closing(shown)]);
      if (isReady) {
        return shown;
      }
      // the person opened something else meanwhile, or an edit waits until their comment is written
    }
    clearTimeout(this.asideTimer);
    this.asideTimer = setTimeout(() => this.dropAside(), KEPT);
    if (this.aside?.feed.id !== id || this.aside.feed.version !== version) {
      this.dropAside();
      const info = this.host.versionOf(id, version);
      if (!info) {
        throw new Error("This page does not know the scene.");
      }
      this.aside = new Aside(id, info, (message) => this.host.send(message));
    }
    const { aside } = this;
    if (aside.feed.steps.length < step || aside.revision !== revision) {
      aside.feed.ask();
    }
    await this.prepare(aside, steps, revision);
    aside.world.trim(steps.map((one) => aside.history.state(one)));
    return aside;
  }

  /**
   * Waits until the files of all of `steps` are here together. Answers whether the sitter shows the scene
   * after `revision` edits, which one that a comment is being written on may not.
   */
  private async prepare(sitter: Sitter, steps: readonly number[], revision: number) {
    const { feed, world } = sitter;
    await document.fonts.load("500 13px Archivo");
    await feed.reach(Math.max(...steps), revision);
    while (!sitter.disposed) {
      // an edit can come during any wait
      if (feed.revision !== revision) {
        throw new Error("The scene has been edited since it was asked about.");
      }
      if (sitter.revision !== revision) {
        return false;
      }
      const states = steps.map((step) => sitter.history.state(step));
      // what one of them needs may go again while another one loads
      if (states.map((state) => world.load(state)).every(Boolean)) {
        return true;
      }
      await Promise.all(states.map((state) => world.ready(state)));
    }
    return false;
  }

  private dropAside() {
    this.aside?.dispose();
    this.aside = undefined;
  }
}

// a scene that is closed never finishes loading
async function closing(sitter: Sitter) {
  while (!sitter.disposed) {
    await new Promise((done) => setTimeout(done, 200));
  }
  return false;
}

/** A scene that is drawn without being on the screen. */
class Aside implements Sitter {
  readonly feed: SceneFeed;
  readonly world: World;
  history: History;
  revision = 0;
  disposed = false;

  constructor(id: string, version: VersionInfo, send: (message: ClientMessage) => void) {
    const up = version.up ?? "y";
    this.history = new History(up);
    this.world = new World(version, up);
    this.feed = new SceneFeed(id, version.version, send, true);
    this.feed.onsteps = () => {
      if (this.feed.revision !== this.revision) {
        this.revision = this.feed.revision;
        this.history = new History(up);
      }
      for (const step of this.feed.steps.slice(this.history.count)) {
        this.history.add(step);
      }
    };
  }

  restore() {}

  dispose() {
    this.disposed = true;
    this.world.dispose();
  }
}
