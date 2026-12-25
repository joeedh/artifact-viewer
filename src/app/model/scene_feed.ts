import type { ClientMessage, ServerMessage } from "../../shared/protocol";
import type { SceneStep } from "../../shared/scene";

type FeedMessage = Extract<ServerMessage, { type: "scene-log" | "scene-step" }>;

/** The steps of one version of a scene, as the server sends them. */
export class SceneFeed {
  readonly steps: SceneStep[] = [];
  /** Whether every step that was there on opening has come. */
  loaded = false;
  onsteps: () => void = () => {};
  private waiting: { count: number; done(): void }[] = [];

  constructor(
    readonly id: string,
    readonly version: number,
    private readonly send: (message: ClientMessage) => void,
    /** Whether it gets later steps only by asking again, which leaves another scene open. */
    private readonly once = false
  ) {}

  /** Asks for the steps it does not have. A new connection needs asking again. */
  ask() {
    const from = this.steps.length + 1;
    const { id, version, once } = this;
    this.send({ type: "scene-open", id, version, from, ...(once ? { once } : {}) });
  }

  /** Waits until there are `count` steps. */
  reach(count: number): Promise<void> {
    if (this.steps.length >= count) {
      return Promise.resolve();
    }
    return new Promise((done) => this.waiting.push({ count, done }));
  }

  receive(message: FeedMessage) {
    if (message.id !== this.id || message.version !== this.version) {
      return;
    }
    const isLog = message.type === "scene-log";
    const [from, steps] = isLog ? [message.from, message.steps] : [message.index, [message.step]];
    const next = this.steps.length + 1;
    if (from > next) {
      this.ask();
      return;
    }
    // a step added while the log was on its way comes twice
    this.steps.push(...steps.slice(next - from));
    this.loaded ||= isLog && this.steps.length >= message.total;
    this.onsteps();
    const { length } = this.steps;
    this.waiting.filter(({ count }) => count <= length).forEach(({ done }) => done());
    this.waiting = this.waiting.filter(({ count }) => count > length);
  }
}
