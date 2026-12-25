import type { ClientMessage, ServerMessage } from "../../shared/protocol";
import type { SceneStep } from "../../shared/scene";

type FeedMessage = Extract<ServerMessage, { type: "scene-log" | "scene-step" }>;

/** The steps of one version of a scene, as the server sends them. */
export class SceneFeed {
  readonly steps: SceneStep[] = [];
  /** Whether every step that was there on opening has come. */
  loaded = false;
  onsteps: () => void = () => {};

  constructor(
    private readonly id: string,
    private readonly version: number,
    private readonly send: (message: ClientMessage) => void
  ) {}

  /** Asks for the steps it does not have. A new connection needs asking again. */
  ask() {
    const from = this.steps.length + 1;
    this.send({ type: "scene-open", id: this.id, version: this.version, from });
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
  }
}
