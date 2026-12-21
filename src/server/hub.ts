import type { RawData, WebSocket } from "ws";

import {
  MAX_THUMB,
  PROTOCOL_VERSION,
  type ArtifactInfo,
  type ClientMessage,
  type HelloMessage,
  type Reach,
  type ServerMessage,
  type ThumbMessage,
} from "../shared/protocol";
import type { Incoming } from "./incoming";
import { readPush, Refused } from "./push_request";
import type { Store } from "./store";

const PING_EVERY = 15_000;
const UPLOAD_SILENCE = 30_000;

export interface HubOptions {
  store: Store;
  /** How long an upload may go without a byte, in milliseconds. */
  uploadSilence?: number;
  /** How other devices can reach the viewer, asked again for each viewer that says hello. */
  reach?: () => Reach;
}

/** The open sockets. A push on one is announced to every viewer. */
export class Hub {
  private readonly connections = new Set<Connection>();
  private readonly pings: NodeJS.Timeout;

  constructor(readonly options: HubOptions) {
    this.pings = setInterval(() => this.connections.forEach((c) => c.ping()), PING_EVERY);
    this.pings.unref();
  }

  add(socket: WebSocket) {
    const connection = new Connection(this, socket);
    this.connections.add(connection);
    socket.on("close", () => this.connections.delete(connection));
  }

  announce(artifact: ArtifactInfo) {
    for (const connection of this.connections) {
      if (connection.isViewer) {
        connection.send({ type: "artifact", artifact });
      }
    }
  }

  async close() {
    clearInterval(this.pings);
    await Promise.all([...this.connections].map((c) => c.end()));
  }
}

class Connection {
  private hello: HelloMessage | undefined;
  private upload: { ref: string; incoming: Incoming } | undefined;
  private silence: NodeJS.Timeout | undefined;
  private alive = true;
  // messages are handled one at a time, in order, though each waits on the disk
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly hub: Hub,
    private readonly socket: WebSocket
  ) {
    socket.on("message", (data, isBinary) => {
      // the socket is not read while this message waits, so a fast sender cannot fill memory
      socket.pause();
      this.queue = this.queue
        .then(() => this.handle(data, isBinary))
        .catch((error: unknown) => this.fail(error))
        .finally(() => socket.resume());
    });
    socket.on("pong", () => (this.alive = true));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      this.queue = this.queue.then(() => this.dropUpload());
    });
  }

  get isViewer() {
    return this.hello?.role === "viewer";
  }

  send(message: ServerMessage) {
    if (this.socket.readyState === this.socket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  ping() {
    if (!this.alive) {
      this.socket.terminate();
      return;
    }
    this.alive = false;
    this.socket.ping();
  }

  /** Drops the connection, and waits until its unfinished upload is deleted. */
  async end() {
    this.socket.terminate();
    await this.queue;
    await this.dropUpload();
  }

  private async handle(data: RawData, isBinary: boolean) {
    const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
    if (isBinary) {
      await this.receive(bytes);
      return;
    }
    let message: ClientMessage;
    try {
      message = JSON.parse(bytes.toString("utf8")) as ClientMessage;
    } catch {
      throw new Refused("bad-message", "That message is not JSON.");
    }
    switch (message?.type) {
      case "hello":
        this.hello = message;
        this.send({ type: "welcome", protocol: PROTOCOL_VERSION });
        if (this.isViewer) {
          this.send({ type: "reach", ...(this.hub.options.reach?.() ?? { lan: false }) });
          this.send({ type: "snapshot", artifacts: this.hub.options.store.list() });
        }
        break;
      case "push":
        await this.push(message);
        break;
      case "thumb":
        await this.thumb(message);
        break;
      default:
        throw new Refused("bad-message", "That message has no type this server knows.");
    }
  }

  private async push(message: Extract<ClientMessage, { type: "push" }>) {
    const ref = typeof message.ref === "string" ? message.ref : "";
    try {
      if (this.upload) {
        throw new Refused("busy", "Finish the push already under way first.");
      }
      const { meta, content } = readPush(message, this.hello);
      this.upload = { ref, incoming: await this.hub.options.store.begin(meta) };
      if (content !== undefined) {
        await this.upload.incoming.write(content);
      }
      this.watchSilence();
      await this.finishIfComplete();
    } catch (error) {
      await this.fail(error, ref);
    }
  }

  private async receive(bytes: Buffer) {
    if (!this.upload) {
      // the rest of a push that was refused; the sender has been told why
      return;
    }
    await this.upload.incoming.write(bytes);
    this.watchSilence();
    await this.finishIfComplete();
  }

  private async finishIfComplete() {
    const upload = this.upload;
    if (!upload?.incoming.complete) {
      return;
    }
    const { artifact, version, unchanged } = await this.hub.options.store.commit(upload.incoming);
    this.upload = undefined;
    clearTimeout(this.silence);
    this.send({ type: "pushed", ref: upload.ref, id: artifact.id, version, unchanged });
    if (!unchanged) {
      this.hub.announce(artifact);
    }
  }

  private async thumb(message: ThumbMessage) {
    if (!this.isViewer) {
      throw new Refused("not-allowed", "Only a viewer makes thumbnails.");
    }
    const { id, version } = message;
    const data = Buffer.from(String(message.data), "base64");
    const isWebp =
      data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP";
    if (!isWebp || data.length > MAX_THUMB) {
      throw new Refused("bad-message", "A thumbnail must be a WebP image of at most 256 KB.");
    }
    const artifact = await this.hub.options.store.saveThumb(String(id), Number(version), data);
    if (artifact) {
      this.hub.announce(artifact);
    }
  }

  private async fail(error: unknown, ref = this.upload?.ref) {
    await this.dropUpload();
    if (error instanceof Refused) {
      this.send({ type: "error", ref, code: error.code, message: error.message });
      return;
    }
    console.error(error);
    const reason = error instanceof Error ? error.message : String(error);
    this.send({
      type: "error",
      ref,
      code   : "failed",
      message: `The push was not stored: ${reason}`,
    });
  }

  private watchSilence() {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      this.queue = this.queue.then(async () => {
        if (this.upload) {
          await this.fail(new Refused("timeout", "The push stopped sending, so it was dropped."));
        }
      });
    }, this.hub.options.uploadSilence ?? UPLOAD_SILENCE);
  }

  private async dropUpload() {
    clearTimeout(this.silence);
    const upload = this.upload;
    this.upload = undefined;
    await upload?.incoming.discard();
  }
}
