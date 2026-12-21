import { createReadStream } from "node:fs";
import { WebSocket } from "ws";

import type {
  HelloMessage,
  PushMessage,
  ServerMessage,
  SessionRef,
  UpAxis,
} from "../shared/protocol";
import type { Bundle } from "./bundle";

const CHUNK = 1024 * 1024;

export interface PushOptions {
  name: string;
  title?: string;
  note?: string;
  up?: UpAxis;
}

export type Pushed = Omit<Extract<ServerMessage, { type: "pushed" }>, "type" | "ref">;

type Waiting = { done(message: ServerMessage): void; failed(error: Error): void };

/** A connection that pushes artifacts to a running viewer. */
export class ViewerClient {
  private readonly waiting = new Map<string, Waiting>();
  private refs = 0;

  private constructor(private readonly socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as ServerMessage;
      const ref = message.type === "welcome" ? "hello" : "ref" in message ? message.ref : undefined;
      const waiting = ref === undefined ? undefined : this.waiting.get(ref);
      if (waiting && ref !== undefined) {
        this.waiting.delete(ref);
        waiting.done(message);
      }
    });
    socket.on("close", () => this.failAll(new Error("The viewer closed the connection.")));
    socket.on("error", (error) => this.failAll(error));
  }

  /** Connects to the viewer at `url`, such as `ws://127.0.0.1:7787/ws`. */
  static async connect(
    url: string,
    who: { project?: string; session?: SessionRef } = {}
  ): Promise<ViewerClient> {
    const socket = new WebSocket(url, { handshakeTimeout: 5000 });
    const client = new ViewerClient(socket);
    await new Promise<void>((done, failed) => {
      socket.once("open", done);
      socket.once("error", failed);
    });
    const welcome = client.reply("hello");
    const hello: HelloMessage = { type: "hello", role: "publisher", ...who };
    await client.send(JSON.stringify(hello));
    await welcome;
    return client;
  }

  /** Pushes files from disk as one artifact. */
  async push(bundle: Bundle, options: PushOptions): Promise<Pushed> {
    const message = {
      entry: bundle.entry,
      files: bundle.files.map(({ path, size }) => ({ path, size })),
      ...options,
    };
    return this.run(message, async (stopped) => {
      for (const file of bundle.files) {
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
    });
  }

  /** Pushes text as a one-file artifact. */
  pushText(text: string, filename: string, options: PushOptions): Promise<Pushed> {
    return this.run({ filename, text, ...options }, async () => {});
  }

  close() {
    this.socket.close();
  }

  private async run(
    message: Omit<PushMessage, "type" | "ref">,
    sendFiles: (stopped: () => boolean) => Promise<void>
  ): Promise<Pushed> {
    const ref = `push-${++this.refs}`;
    let answered = false;
    const reply = this.reply(ref).finally(() => (answered = true));
    // a refusal can arrive while the files are still going out, and is the better error
    reply.catch(() => {});
    await this.send(JSON.stringify({ ...message, type: "push", ref } satisfies PushMessage));
    try {
      await sendFiles(() => answered);
    } catch (error) {
      this.socket.terminate();
      throw error;
    }
    const answer = await reply;
    if (answer.type === "error") {
      throw new Error(answer.message);
    }
    const { id, version, unchanged } = answer as Extract<ServerMessage, { type: "pushed" }>;
    return { id, version, unchanged };
  }

  private reply(ref: string): Promise<ServerMessage> {
    return new Promise((done, failed) => this.waiting.set(ref, { done, failed }));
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
