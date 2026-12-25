import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";

import { startServer, type ServerOptions } from "../../src/server/server";
import type { ClientMessage, ServerMessage } from "../../src/shared/protocol";

export async function tempDir(prefix = "artifact-viewer-") {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  return { dir, remove: () => rm(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

export async function testServer(options: Partial<ServerOptions> = {}) {
  const temp = await tempDir();
  const server = await startServer({ root: temp.dir, webDir: temp.dir, port: 0, ...options });
  // a test that restarts the server puts the new one in place of `server`
  const running = {
    server,
    root: temp.dir,
    stop: async () => {
      await running.server.close();
      await temp.remove();
    },
  };
  return running;
}

/** A raw socket that keeps every message, for speaking the protocol by hand. */
export class RawClient {
  readonly messages: ServerMessage[] = [];
  /** The bytes of every binary message, one after another. */
  bytesIn = Buffer.alloc(0);
  private wake: (() => void)[] = [];

  private constructor(readonly socket: WebSocket) {
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        this.bytesIn = Buffer.concat([this.bytesIn, data as Buffer]);
      } else {
        this.messages.push(JSON.parse(String(data)) as ServerMessage);
      }
      this.wake.splice(0).forEach((wake) => wake());
    });
  }

  static async open(port: number, headers: Record<string, string> = {}, path = "/ws") {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const client = new RawClient(socket);
    await new Promise<void>((done, failed) => {
      socket.once("open", done);
      socket.once("error", failed);
    });
    return client;
  }

  say(message: ClientMessage | Record<string, unknown>) {
    this.socket.send(JSON.stringify(message));
  }

  bytes(data: Buffer) {
    this.socket.send(data);
  }

  /** Waits for a message of `type`, and takes it and everything before it off the list. */
  async next<T extends ServerMessage["type"]>(
    type: T,
    timeout = 5000
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const giveUp = Date.now() + timeout;
    for (;;) {
      const at = this.messages.findIndex((m) => m.type === type);
      if (at >= 0) {
        return this.messages.splice(0, at + 1)[at] as Extract<ServerMessage, { type: T }>;
      }
      if (Date.now() > giveUp) {
        throw new Error(`No "${type}" arrived. Got: ${JSON.stringify(this.messages)}`);
      }
      await new Promise<void>((done) => {
        this.wake.push(done);
        setTimeout(done, 100);
      });
    }
  }

  close() {
    this.socket.close();
  }
}
