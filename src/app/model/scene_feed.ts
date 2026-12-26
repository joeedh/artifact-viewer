import type { ClientMessage, ServerMessage } from "../../shared/protocol";
import type { SceneStep } from "../../shared/scene";
import type { EditMark } from "../../shared/scene_edits";

type FeedMessage = Extract<ServerMessage, { type: "scene-log" | "scene-step" }>;

/** The steps of a scene as they are after some number of edits. */
interface Telling {
  readonly revision: number;
  /** What each of those edits did. */
  readonly edits: readonly EditMark[];
  readonly steps: SceneStep[];
}

/** The steps of one version of a scene, as the server sends them. */
export class SceneFeed {
  /** Whether every step that was there on opening has come. */
  loaded = false;
  onsteps: () => void = () => {};
  private told: Telling = { revision: 0, edits: [], steps: [] };
  /** The scene after an edit, until all of it has come. */
  private next: Telling | undefined;
  private waiting: { count: number; revision: number; done(): void }[] = [];

  constructor(
    readonly id: string,
    readonly version: number,
    private readonly send: (message: ClientMessage) => void,
    /** Whether it gets later steps only by asking again, which leaves another scene open. */
    private readonly once = false
  ) {}

  /** The steps, in a new list after each edit. */
  get steps(): readonly SceneStep[] {
    return this.told.steps;
  }

  /** How many edits the steps have had. */
  get revision() {
    return this.told.revision;
  }

  get edits(): readonly EditMark[] {
    return this.told.edits;
  }

  /** Asks for the steps it does not have. A new connection needs asking again. */
  ask() {
    this.next = undefined;
    const { id, version, once, revision } = this;
    this.send({
      type: "scene-open",
      id,
      version,
      from: this.steps.length + 1,
      ...(revision > 0 ? { revision } : {}),
      ...(once ? { once } : {}),
    });
  }

  /** Waits until there are `count` steps that have had `revision` edits, or until there are more edits. */
  reach(count: number, revision = 0): Promise<void> {
    return new Promise((done) => {
      this.waiting.push({ count, revision, done });
      this.release();
    });
  }

  receive(message: FeedMessage) {
    if (message.id !== this.id || message.version !== this.version) {
      return;
    }
    const isLog = message.type === "scene-log";
    const [from, steps] = isLog ? [message.from, message.steps] : [message.index, [message.step]];
    const { revision = 0 } = message;
    if (isLog && from === 1 && revision !== this.revision) {
      this.next = { revision, edits: message.edits ?? [], steps: [] };
    }
    const [target] = [this.told, this.next].filter((one) => one?.revision === revision);
    if (!target || from > target.steps.length + 1) {
      this.ask();
      return;
    }
    // a step added while the log was on its way comes twice
    target.steps.push(...steps.slice(target.steps.length + 1 - from));
    const isWhole = isLog && target.steps.length >= message.total;
    if (target === this.next) {
      if (!isWhole) {
        return;
      }
      this.told = target;
      this.next = undefined;
    }
    this.loaded ||= isWhole;
    this.onsteps();
    this.release();
  }

  private release() {
    const isDue = ({ count, revision }: { count: number; revision: number }) =>
      this.revision > revision || (this.revision === revision && this.steps.length >= count);
    this.waiting.filter(isDue).forEach(({ done }) => done());
    this.waiting = this.waiting.filter((one) => !isDue(one));
  }
}
