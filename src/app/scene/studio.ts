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
    const { ref, what, step, width, height, notes, comment } = question;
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
        ({ canvas, report } = takeShot(world, state, step, { width, height }, notes, comment));
      }
    } finally {
      sitter.restore();
    }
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
  private async sitterFor({ id, version, step }: AskPageMessage): Promise<Sitter> {
    const shown = this.host.onStage();
    if (shown?.feed.id === id && shown.feed.version === version) {
      await Promise.race([this.prepare(shown, step), closing(shown)]);
      if (!shown.disposed) {
        return shown;
      }
      // the person opened something else meanwhile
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
    if (aside.feed.steps.length < step) {
      aside.feed.ask();
    }
    await this.prepare(aside, step);
    aside.world.trim([aside.history.state(step)]);
    return aside;
  }

  private async prepare({ feed, world, history }: Sitter, step: number) {
    await feed.reach(step);
    await world.ready(history.state(step));
    await document.fonts.load("500 13px Archivo");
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
}

/** A scene that is drawn without being on the screen. */
class Aside implements Sitter {
  readonly feed: SceneFeed;
  readonly world: World;
  readonly history: History;
  disposed = false;

  constructor(id: string, version: VersionInfo, send: (message: ClientMessage) => void) {
    const up = version.up ?? "y";
    this.history = new History(up);
    this.world = new World(version, up);
    this.feed = new SceneFeed(id, version.version, send, true);
    this.feed.onsteps = () => {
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
