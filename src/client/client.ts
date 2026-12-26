import { createReadStream } from "node:fs";
import { WebSocket } from "ws";

import type {
  ClientMessage,
  HelloMessage,
  AskMessage,
  ServerMessage,
  SessionRef,
  UpAxis,
} from "../shared/protocol";
import type { SceneStep } from "../shared/scene";
import type { HeardComment } from "../shared/scene_comment";
import type { SceneReport, ShotReport } from "../shared/scene_report";
import type { Bundle } from "./bundle";

const CHUNK = 1024 * 1024;
const PATIENCE = 60_000;
/** The server pings every 15 seconds, so after this long without one it has gone. */
const SILENCE = 45_000;

export interface PushOptions {
  name: string;
  title?: string;
  note?: string;
  up?: UpAxis;
}

/** One telling of a scene. */
export interface SceneRef {
  name: string;
  version: number;
}

type Answer<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;

export type Pushed = Omit<Answer<"pushed">, "type" | "ref">;

/** A message, with the picture that came after it where one did. */
type Received = ServerMessage & { data?: Buffer };
type Waiting = { done(message: Received): void; failed(error: Error): void };

/** Why the viewer refused a request. Any other error means that it could not be asked. */
export class RefusedByViewer extends Error {}

/** What to draw, where it is not the newest step at 1280 by 800 with its notes. */
export type ShotOptions = Pick<
  AskMessage,
  "step" | "at" | "width" | "height" | "notes" | "comment"
>;

// a message that expects an answer, still without its ref
type Unsent<M> = M extends { ref: string } ? Omit<M, "ref"> : never;
type Request = Unsent<ClientMessage>;

/** A connection that pushes artifacts to a running viewer. */
export class ViewerClient {
  private readonly waiting = new Map<string, Waiting>();
  private refs = 0;
  /** A picture whose bytes are still coming. */
  private picture: { message: Received; left: number; parts: Buffer[] } | undefined;

  private constructor(
    private readonly socket: WebSocket,
    private readonly patience: number
  ) {
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        this.receivePart(data as Buffer);
      } else {
        this.receive(JSON.parse(String(data)) as ServerMessage);
      }
    });
    socket.on("close", () => this.failAll(new Error("The viewer closed the connection.")));
    socket.on("error", (error) => this.failAll(error));
  }

  /**
   * Connects to the viewer at `url`, such as `ws://127.0.0.1:7787/ws`. `patience` is how long to
   * wait for each answer, in milliseconds, once everything it answers has been sent.
   */
  static async connect(
    url: string,
    who: { project?: string; session?: SessionRef } = {},
    patience = PATIENCE
  ): Promise<ViewerClient> {
    const socket = new WebSocket(url, { handshakeTimeout: 5000 });
    const client = new ViewerClient(socket, patience);
    await new Promise<void>((done, failed) => {
      socket.once("open", done);
      socket.once("error", failed);
    });
    const welcome = client.reply("hello");
    const hello: HelloMessage = { type: "hello", role: "publisher", ...who };
    await client.send(JSON.stringify(hello));
    await client.inTime(welcome);
    return client;
  }

  /** Pushes files from disk as one artifact. */
  async push(bundle: Bundle, options: PushOptions): Promise<Pushed> {
    return pushed(
      await this.ask("pushed", { type: "push", ...announced(bundle), ...options }, bundle)
    );
  }

  /** Pushes text as a one-file artifact. */
  async pushText(text: string, filename: string, options: PushOptions): Promise<Pushed> {
    return pushed(await this.ask("pushed", { type: "push", filename, text, ...options }));
  }

  /** Starts a scene. A name that has one already gets a new version. */
  async newScene(options: PushOptions): Promise<{ id: string; version: number }> {
    const { id, version } = await this.ask("scene", { type: "scene-new", ...options });
    return { id, version };
  }

  /** Gives a scene files, and answers the name its steps use for them. */
  async addAsset(scene: SceneRef, bundle: Bundle): Promise<string> {
    const request = { type: "scene-asset", ...scene, ...announced(bundle) } as const;
    return (await this.ask("asset", request, bundle)).asset;
  }

  /** Adds a step to a scene and answers its number. With `expect`, sending it twice is harmless. */
  async addStep(scene: SceneRef, step: SceneStep, expect?: number): Promise<number> {
    const request = { type: "scene-step", ...scene, step } as const;
    const answer = await this.ask(
      "stepped",
      expect === undefined ? request : { ...request, expect }
    );
    return answer.index;
  }

  /**
   * Puts `step` in the place of step number `at`, or takes that step away where there is none. With
   * `expect` it is refused unless the scene has that many steps. Answers how many it has after, and
   * the title of the step that went.
   */
  async editStep(
    scene: SceneRef,
    at: number,
    step?: SceneStep,
    expect?: number
  ): Promise<{ steps: number; title?: string }> {
    const { steps, title } = await this.ask("edited", {
      type: "scene-edit",
      ...scene,
      at,
      ...(step === undefined ? { remove: true } : { step }),
      ...(expect === undefined ? {} : { expect }),
    });
    return { steps, ...(title === undefined ? {} : { title }) };
  }

  /**
   * Has a page of the viewer draw a scene as a PNG, through the agent's camera. With `comment` it is
   * the view that the person wrote that comment in, with its place marked. With `at`, from 0 to 1, it is
   * that much of the way through the step's transition.
   */
  async shot(
    scene: SceneRef,
    options: ShotOptions = {}
  ): Promise<{ png: Buffer; report: ShotReport }> {
    const { data, report } = await this.ask("answer", {
      type: "ask",
      what: "shot",
      ...scene,
      ...options,
    });
    if (!data) {
      throw new Error("The viewer sent no picture.");
    }
    // an older viewer leaves the comment out of account, and draws the newest step
    if (options.comment !== undefined && (report as ShotReport).comment !== options.comment) {
      throw new Error(
        "This viewer is too old to show what a comment is about. Ask the user to close it and start it again."
      );
    }
    if (options.at !== undefined && (report as ShotReport).at !== options.at) {
      throw new Error(
        "This viewer is too old to show a step partway. Ask the user to close it and start it again."
      );
    }
    return { png: data, report: report as ShotReport };
  }

  /** Lists what is in a scene, with the addresses that steps use. */
  async inspect(scene: SceneRef, step?: number): Promise<SceneReport> {
    const request = { type: "ask", what: "inspect", ...scene } as const;
    const answer = await this.ask("answer", step === undefined ? request : { ...request, step });
    return answer.report as SceneReport;
  }

  /**
   * Waits for what the person says about a scene, in any of its versions, after comment number
   * `after`. Without `wait`, in seconds, it waits as long as the viewer is there. `silence` is how
   * long the viewer may send nothing at all, in milliseconds.
   */
  async listen(
    name: string,
    { after, wait }: { after?: number; wait?: number } = {},
    silence = SILENCE
  ): Promise<HeardComment[]> {
    const request = {
      type: "scene-listen",
      name,
      ...(after === undefined ? {} : { after }),
      ...(wait === undefined ? {} : { wait }),
    } as const;
    const heard = await this.ask("heard", request, undefined, (reply) =>
      this.whileAlive(reply, silence)
    );
    return heard.comments;
  }

  /** Says that the comments up to number `to` have reached the agent. */
  async delivered(name: string, to: number) {
    await this.send(JSON.stringify({ type: "scene-delivered", name, to } satisfies ClientMessage));
  }

  close() {
    this.socket.close();
  }

  private receivePart(bytes: Buffer) {
    const { picture } = this;
    if (picture) {
      picture.parts.push(bytes);
      picture.left -= bytes.length;
      if (picture.left <= 0) {
        this.picture = undefined;
        this.receive({ ...picture.message, data: Buffer.concat(picture.parts) });
      }
    }
  }

  private receive(message: Received) {
    if (message.type === "answer" && message.bytes > 0 && !message.data) {
      this.picture = { message, left: message.bytes, parts: [] };
      return;
    }
    let ref = message.type === "welcome" ? "hello" : "ref" in message ? message.ref : undefined;
    if (message.type === "error" && !ref) {
      // an older viewer refuses a message it does not know without saying which one
      ref = this.waiting.keys().next().value;
    }
    const waiting = ref === undefined ? undefined : this.waiting.get(ref);
    if (waiting && ref !== undefined) {
      this.waiting.delete(ref);
      waiting.done(message);
    }
  }

  // sends a request, then the bytes of the files it announces, and waits for its answer
  private async ask<T extends ServerMessage["type"]>(
    type: T,
    request: Request,
    bundle?: Bundle,
    limit = (reply: Promise<Received>) => this.inTime(reply)
  ): Promise<Answer<T> & { data?: Buffer }> {
    const ref = `${request.type}-${++this.refs}`;
    let answered = false;
    const reply = this.reply(ref).finally(() => (answered = true));
    // a refusal can arrive while the files are still going out, and is the better error
    reply.catch(() => {});
    await this.send(JSON.stringify({ ...request, ref }));
    try {
      await this.sendFiles(bundle, () => answered);
    } catch (error) {
      this.socket.terminate();
      throw error;
    }
    const answer = await limit(reply);
    if (answer.type === "error") {
      // a viewer that does not know a message has been running since before it was thought of
      const old = answer.message.includes("no type this server knows");
      const help = " The viewer that is running is older than this command. Restart it.";
      throw new RefusedByViewer(answer.message + (old ? help : ""));
    }
    if (answer.type !== type) {
      throw new Error(`The viewer answered with "${answer.type}" in place of "${type}".`);
    }
    return answer as Answer<T> & { data?: Buffer };
  }

  private async sendFiles(bundle: Bundle | undefined, stopped: () => boolean) {
    for (const file of bundle?.files ?? []) {
      if (file.size === 0) {
        continue;
      }
      // reads only the size that was declared, though the file may be growing
      const bytes = createReadStream(file.source, { end: file.size - 1, highWaterMark: CHUNK });
      let sent = 0;
      for await (const chunk of bytes) {
        if (stopped()) {
          return;
        }
        await this.send(chunk as Buffer);
        sent += (chunk as Buffer).length;
      }
      if (sent !== file.size) {
        throw new Error(`${file.path} changed while it was being sent.`);
      }
    }
  }

  private reply(ref: string): Promise<Received> {
    return new Promise((done, failed) => this.waiting.set(ref, { done, failed }));
  }

  private async inTime(reply: Promise<Received>): Promise<Received> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, failed) => {
      timer = setTimeout(() => failed(new Error("The viewer did not answer.")), this.patience);
    });
    try {
      return await Promise.race([reply, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async whileAlive(reply: Promise<Received>, silence: number): Promise<Received> {
    let timer: NodeJS.Timeout | undefined;
    const heard = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.socket.terminate(), silence);
    };
    heard();
    this.socket.on("ping", heard);
    try {
      return await reply;
    } finally {
      clearTimeout(timer);
      this.socket.off("ping", heard);
    }
  }

  // waits for the bytes to leave, so a large push does not pile up in memory
  private send(data: string | Buffer): Promise<void> {
    return new Promise((done, failed) =>
      this.socket.send(data, (error) => (error ? failed(error) : done()))
    );
  }

  private failAll(error: Error) {
    for (const waiting of this.waiting.values()) {
      waiting.failed(error);
    }
    this.waiting.clear();
  }
}

function announced({ entry, files }: Bundle) {
  return { entry, files: files.map(({ path, size }) => ({ path, size })) };
}

function pushed({ id, version, unchanged }: Answer<"pushed">): Pushed {
  return { id, version, unchanged };
}
