import type { RawData, WebSocket } from "ws";

import {
  MAX_SHOT,
  MAX_THUMB,
  PROTOCOL_VERSION,
  type AnswerMessage,
  type ArtifactInfo,
  type AskMessage,
  type ClientMessage,
  type CommentMessage,
  type HelloMessage,
  type PushMessage,
  type Reach,
  type SceneAssetMessage,
  type SceneDeliveredMessage,
  type SceneEditMessage,
  type SceneListenMessage,
  type SceneNewMessage,
  type SceneOpenMessage,
  type SceneStepMessage,
  type ServerMessage,
  type ThumbMessage,
} from "../shared/protocol";
import type { SceneStep } from "../shared/scene";
import { Asks, readQuestion, type Page, type Patience } from "./asks";
import type { Comments } from "./comments";
import type { Incoming, Upload } from "./incoming";
import { readFiles, readHeading, readPush, readUp } from "./push_request";
import { Refused } from "./refused";
import type { Scene } from "./scene";
import { idOf, type Store } from "./store";

const PING_EVERY = 15_000;
const UPLOAD_SILENCE = 30_000;
/** How long the news that a scene has grown may wait, so that many steps make one message. */
const NEWS_WAIT = 1000;
/** About how many characters of steps one message carries. */
const LOG_PART = 1024 * 1024;
/** How many bytes of a picture one message carries. */
const PICTURE_PART = 1024 * 1024;

export interface HubOptions {
  store: Store;
  /** How long an upload may go without a byte, in milliseconds. */
  uploadSilence?: number;
  /** How long pages may take to answer an agent's question. */
  askPatience?: Patience;
  /** How other devices can reach the viewer, asked again for each viewer that says hello. */
  reach?: () => Reach;
}

/** The open sockets. A push on one is announced to every viewer. */
export class Hub {
  private readonly connections = new Set<Connection>();
  private readonly pings: NodeJS.Timeout;
  private readonly news = new Map<string, NodeJS.Timeout>();
  readonly asks: Asks;

  constructor(readonly options: HubOptions) {
    this.asks = new Asks(options.askPatience);
    this.pings = setInterval(() => this.connections.forEach((c) => c.ping()), PING_EVERY);
    this.pings.unref();
  }

  /** Takes a new socket. `local` says whether it comes from this machine. */
  add(socket: WebSocket, local: boolean) {
    const connection = new Connection(this, socket, local);
    this.connections.add(connection);
    socket.on("close", () => {
      this.connections.delete(connection);
      this.asks.drop(connection);
    });
  }

  get pages(): Iterable<Page> {
    return this.connections;
  }

  announce(artifact: ArtifactInfo) {
    for (const connection of this.connections) {
      if (connection.isViewer) {
        connection.send({ type: "artifact", artifact });
      }
    }
  }

  /** Announces, before long, that a scene has grown. */
  announceSoon(id: string) {
    if (!this.news.has(id)) {
      const timer = setTimeout(() => {
        this.news.delete(id);
        const artifact = this.options.store.get(id);
        if (artifact) {
          this.announce(artifact);
        }
      }, NEWS_WAIT);
      this.news.set(id, timer);
    }
  }

  /** Sends a new step to the pages that have its scene open. */
  sendStep(id: string, version: number, index: number, step: SceneStep, revision: number) {
    const message = { type: "scene-step", id, version, index, step, ...edited(revision) } as const;
    this.watchers(id, version).forEach((connection) => connection.send(message));
  }

  /** Sends a scene that has been edited again to the pages that have it open. */
  sendAgain(id: string, version: number) {
    this.watchers(id, version).forEach((connection) => connection.sendAgain());
  }

  private watchers(id: string, version: number) {
    return [...this.connections].filter(
      ({ watching }) => watching?.id === id && watching.version === version
    );
  }

  /** The comments on a scene. Whatever changes in them is sent to the pages that have it open. */
  async commentsOn(id: string): Promise<Comments> {
    const comments = await this.options.store.commentsOn(id);
    if (!comments) {
      throw new Refused("not-found", `There is no scene ${id}.`);
    }
    const send = (message: ServerMessage) => {
      for (const connection of this.connections) {
        if (connection.watching?.id === id) {
          connection.send(message);
        }
      }
    };
    comments.watcher ??= {
      added  : (comment) => send({ type: "comment-added", id, comment }),
      changed: (state) => send({ type: "comment-state", id, ...state }),
    };
    return comments;
  }

  async close() {
    clearInterval(this.pings);
    this.news.forEach((timer) => clearTimeout(timer));
    this.asks.close();
    await Promise.all([...this.connections].map((c) => c.end()));
  }
}

/** Files on their way in, and what to do once all their bytes are here. */
interface Receiving {
  ref: string;
  incoming: Incoming<Upload>;
  finish(): Promise<void>;
}

/** A picture on its way from a page. */
interface Picture {
  ref: string;
  report: AnswerMessage["report"];
  left: number;
  /** Undefined when nobody wants it, and its bytes are only read past. */
  parts: Buffer[] | undefined;
}

class Connection implements Page {
  /** The scene this page has open, once it has been sent the steps so far. */
  watching: { id: string; version: number } | undefined;
  private hello: HelloMessage | undefined;
  private upload: Receiving | undefined;
  private silence: NodeJS.Timeout | undefined;
  private picture: Picture | undefined;
  private visible = false;
  private alive = true;
  // messages are handled one at a time, in order, though each waits on the disk
  private queue: Promise<void> = Promise.resolve();
  private readonly gone = new AbortController();

  constructor(
    private readonly hub: Hub,
    private readonly socket: WebSocket,
    private readonly local: boolean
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
      this.gone.abort();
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

  // what is in view draws soonest, and a phone may be asleep
  rank(id: string, version: number) {
    const shell = this.isViewer ? this.hello?.shell : undefined;
    if (shell === undefined) {
      return undefined;
    }
    const isOpen = this.watching?.id === id && this.watching.version === version;
    return (shell === "phone" ? 4 : 0) + (this.visible ? 0 : 2) + (isOpen ? 0 : 1);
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
    const ref = refOf(message);
    switch (message?.type) {
      case "hello":
        this.hello = message;
        this.visible = message.visible === true;
        this.send({ type: "welcome", protocol: PROTOCOL_VERSION });
        if (this.isViewer) {
          this.send({ type: "reach", ...(this.hub.options.reach?.() ?? { lan: false }) });
          this.send({ type: "snapshot", artifacts: this.store.list() });
        }
        break;
      case "push":
        await this.push(message, ref);
        break;
      case "thumb":
        await this.thumb(message);
        break;
      case "scene-new":
        await this.answer(ref, () => this.newScene(message, ref));
        break;
      case "scene-asset":
        await this.sceneAsset(message, ref);
        break;
      case "scene-step":
        await this.answer(ref, () => this.sceneStep(message, ref));
        break;
      case "scene-edit":
        await this.answer(ref, () => this.sceneEdit(message, ref));
        break;
      case "ask":
        await this.answer(ref, () => this.ask(message, ref));
        break;
      case "answer":
        this.takeAnswer(message);
        break;
      case "visible":
        this.visible = message.visible === true;
        break;
      case "scene-open":
        await this.answer(undefined, () => this.openScene(message));
        break;
      case "comment":
        await this.answer(ref, () => this.comment(message, ref));
        break;
      case "scene-listen":
        await this.answer(ref, async () => this.listen(message, ref));
        break;
      case "scene-delivered":
        await this.answer(undefined, () => this.delivered(message));
        break;
      default: {
        const text = "That message has no type this server knows.";
        await this.fail(new Refused("bad-message", text), ref);
      }
    }
  }

  private get store() {
    return this.hub.options.store;
  }

  private async push(message: PushMessage, ref: string) {
    await this.receiveFiles(ref, async () => {
      const { meta, content } = readPush(message, this.hello);
      const incoming = await this.store.begin(meta);
      const finish = async () => {
        const { artifact, version, unchanged } = await this.store.commit(incoming);
        this.send({ type: "pushed", ref, id: artifact.id, version, unchanged });
        if (!unchanged) {
          this.hub.announce(artifact);
        }
      };
      return { upload: { ref, incoming, finish }, content };
    });
  }

  private async newScene(message: SceneNewMessage, ref: string) {
    const heading = readHeading(message, this.hello);
    const { artifact, version } = await this.store.createScene(heading, readUp(message.up));
    this.send({ type: "scene", ref, id: artifact.id, version });
    this.hub.announce(artifact);
  }

  private async sceneAsset(message: SceneAssetMessage, ref: string) {
    await this.receiveFiles(ref, async () => {
      const { id, scene } = this.findScene(idOf(readHeading(message, this.hello)), message.version);
      const { files, entry } = readFiles(message.files, message.entry);
      const bad = scene.tooLarge(files.reduce((sum, file) => sum + file.size, 0));
      if (bad !== undefined) {
        throw new Refused("too-large", bad);
      }
      const incoming = await this.store.beginAsset(files, entry);
      const finish = async () => {
        this.send({ type: "asset", ref, asset: await scene.addAsset(incoming) });
        this.hub.announceSoon(id);
      };
      return { upload: { ref, incoming, finish } };
    });
  }

  private async sceneStep(message: SceneStepMessage, ref: string) {
    const { id, scene } = this.findScene(idOf(readHeading(message, this.hello)), message.version);
    const { step, expect } = message;
    if (expect !== undefined && !(Number.isSafeInteger(expect) && expect > 0)) {
      throw new Refused("bad-message", '"expect" must be the number of a step.');
    }
    const { index, added } = await scene.append(step, expect);
    if (added) {
      this.hub.sendStep(id, message.version, index, step, scene.revision);
      this.hub.announceSoon(id);
    }
    this.send({ type: "stepped", ref, index });
  }

  private async sceneEdit(message: SceneEditMessage, ref: string) {
    const { id, scene } = this.findScene(idOf(readHeading(message, this.hello)), message.version);
    const { at, step, remove, expect } = message;
    if ((step === undefined) === (remove === undefined) || (remove ?? true) !== true) {
      throw new Refused("bad-message", 'An edit needs either "step" or "remove": true.');
    }
    if (expect !== undefined && !(Number.isSafeInteger(expect) && expect > 0)) {
      throw new Refused("bad-message", '"expect" must be how many steps the scene has.');
    }
    const { before, changed } = await scene.edit(at, remove ? { remove } : { step }, expect);
    if (changed) {
      this.hub.sendAgain(id, message.version);
      this.hub.announceSoon(id);
    }
    const title = before.title === undefined ? {} : { title: before.title };
    this.send({ type: "edited", ref, steps: scene.count, ...title });
  }

  /** Sends the scene that is open again, in its turn. */
  sendAgain() {
    const open = this.watching!;
    // no step may come before the log that has its number
    this.watching = undefined;
    this.queue = this.queue.then(() =>
      // unless the page has asked for something meanwhile
      this.watching
        ? undefined
        : this.answer(undefined, () => this.openScene({ type: "scene-open", ...open, from: 1 }))
    );
  }

  // steps may be added while the log goes out, so it goes on until it has caught up, and starts
  // watching in that same turn. A step can then arrive twice, but none is missed. An edit meanwhile
  // makes it begin again
  private async openScene(message: SceneOpenMessage) {
    if (!this.isViewer) {
      throw new Refused("not-allowed", "Only a viewer opens a scene.");
    }
    if (!message.once) {
      this.watching = undefined;
    }
    const { version } = message;
    const { id, scene } = this.findScene(String(message.id), version);
    const comments = message.once ? undefined : await this.commentsToShow(id);
    let from = Number.isSafeInteger(message.from) ? Math.max(1, message.from) : 1;
    let { revision = 0 } = message;
    do {
      const log = await scene.read();
      if (log.revision !== revision) {
        from = 1;
        revision = log.revision;
      }
      const total = log.steps.length;
      const edits = from === 1 && revision > 0 ? { edits: scene.edits.slice(0, revision) } : {};
      for (const [i, steps] of inParts(log.steps.slice(from - 1)).entries()) {
        const first = i === 0 ? edits : {};
        const part = { type: "scene-log", id, version, from, steps, total } as const;
        this.send({ ...part, ...edited(revision), ...first });
        from += steps.length;
      }
    } while (from <= scene.count || revision !== scene.revision);
    if (!message.once) {
      this.watching = { id, version };
    }
    if (comments) {
      this.send({ type: "comments", id, comments: comments.all, ...comments.state });
    }
  }

  // a scene can be seen though its comments cannot be read
  private commentsToShow(id: string): Promise<Comments | undefined> {
    return this.hub.commentsOn(id).catch((error: unknown) => {
      console.error(`The comments on ${id} cannot be read:`, error);
      return undefined;
    });
  }

  private async comment({ id, key, comment }: CommentMessage, ref: string) {
    if (!this.isViewer) {
      throw new Refused("not-allowed", "Only a viewer comments on a scene.");
    }
    const comments = await this.hub.commentsOn(String(id));
    const from = this.local ? "this-computer" : "another-device";
    this.send({ type: "commented", ref, number: await comments.add(key, comment, from) });
  }

  // answers later, for the reason that `ask` does
  private listen(message: SceneListenMessage, ref: string) {
    const id = idOf(readHeading(message, this.hello));
    this.hub
      .commentsOn(id)
      .then((comments) => comments.listen(message.after, message.wait, this.gone.signal))
      .then(
        (comments) => this.send({ type: "heard", ref, comments }),
        (error: unknown) => this.refuse(error, ref)
      );
  }

  private async delivered(message: SceneDeliveredMessage) {
    const comments = await this.hub.commentsOn(idOf(readHeading(message, this.hello)));
    await comments.markDelivered(message.to);
  }

  // answers later, and not in this message's turn. The socket is not read during a turn, so its
  // pongs would be missed, and the ping check would drop an agent that waits for a slow page
  private async ask(message: AskMessage, ref: string) {
    const { version } = message;
    const { id, scene } = this.findScene(idOf(readHeading(message, this.hello)), version);
    const comments = message.comment === undefined ? undefined : await this.hub.commentsOn(id);
    const put = () => {
      const { revision, count } = scene;
      const asked = readQuestion(message, count, comments?.numbered(message.comment));
      const question = { type: "ask", id, version, ...asked, ...edited(revision) } as const;
      const answer = this.hub.asks.ask(question, () => this.hub.pages);
      return { answer, revision };
    };
    const { answer, revision } = put();
    answer
      // the scene that was asked about is gone once it is edited, so the question is put once more
      .catch((error: unknown) => {
        if (scene.revision === revision) {
          throw error;
        }
        return put().answer;
      })
      .then(
        ({ report: given, data }) => {
          const report = { ...given };
          delete report.revision;
          this.send({ type: "answer", ref, report, bytes: data?.length ?? 0 });
          for (let at = 0; at < (data?.length ?? 0); at += PICTURE_PART) {
            this.socket.send(data!.subarray(at, at + PICTURE_PART));
          }
        },
        (error: unknown) => this.refuse(error, ref)
      );
  }

  private takeAnswer({ ref, report, bytes = 0, error }: AnswerMessage) {
    const { asks } = this.hub;
    if (error !== undefined || typeof report !== "object" || report === null) {
      asks.answer(this, ref, new Refused("failed", String(error ?? "The page gave no answer.")));
    } else if (bytes === 0) {
      asks.answer(this, ref, { report });
    } else if (!(Number.isSafeInteger(bytes) && bytes > 0)) {
      throw new Refused("bad-message", '"bytes" must be a whole number.');
    } else {
      if (bytes > MAX_SHOT) {
        const why = "The picture is larger than 64 MB. Ask for a smaller one.";
        asks.answer(this, ref, new Refused("too-large", why));
      }
      const parts = asks.awaits(this, ref) ? [] : undefined;
      this.picture = { ref, report, left: bytes, parts };
    }
  }

  private takePicture(picture: Picture, bytes: Buffer) {
    picture.parts?.push(bytes);
    picture.left -= bytes.length;
    if (picture.left <= 0) {
      this.picture = undefined;
      if (picture.parts) {
        const data = Buffer.concat(picture.parts);
        this.hub.asks.answer(this, picture.ref, { report: picture.report!, data });
      }
    }
  }

  private findScene(id: string, version: number): { id: string; scene: Scene } {
    const scene = this.store.scene(id, version);
    if (!scene) {
      throw new Refused("not-found", `There is no scene ${id} with a version ${version}.`);
    }
    return { id, scene };
  }

  // starts an upload, with the bytes that came in the message itself if there were any
  private async receiveFiles(
    ref: string,
    begin: () => Promise<{ upload: Receiving; content?: Buffer }>
  ) {
    try {
      if (this.upload) {
        throw new Refused("busy", "Finish the push already under way first.");
      }
      const { upload, content } = await begin();
      this.upload = upload;
      if (content !== undefined) {
        await upload.incoming.write(content);
      }
      this.watchSilence();
      await this.finishIfComplete();
    } catch (error) {
      await this.fail(error, ref);
    }
  }

  private async receive(bytes: Buffer) {
    if (this.picture) {
      this.takePicture(this.picture, bytes);
      return;
    }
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
    if (upload?.incoming.complete) {
      await upload.finish();
      this.upload = undefined;
      clearTimeout(this.silence);
    }
  }

  private async thumb(message: ThumbMessage) {
    if (!this.isViewer) {
      throw new Refused("not-allowed", "Only a viewer makes thumbnails.");
    }
    const { id, version, step, revision } = message;
    const data = Buffer.from(String(message.data), "base64");
    const isWebp =
      data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP";
    if (!isWebp || data.length > MAX_THUMB) {
      throw new Refused("bad-message", "A thumbnail must be a WebP image of at most 256 KB.");
    }
    const artifact = await this.store.saveThumb(
      String(id),
      Number(version),
      data,
      Number(step ?? 0),
      Number(revision ?? 0)
    );
    if (artifact) {
      this.hub.announce(artifact);
    }
  }

  // runs a request that has nothing to do with an upload under way, which goes on if it fails
  private async answer(ref: string | undefined, run: () => Promise<void>) {
    try {
      await run();
    } catch (error) {
      this.refuse(error, ref);
    }
  }

  private async fail(error: unknown, ref = this.upload?.ref) {
    await this.dropUpload();
    this.refuse(error, ref);
  }

  private refuse(error: unknown, ref: string | undefined) {
    if (error instanceof Refused) {
      this.send({ type: "error", ref, code: error.code, message: error.message });
      return;
    }
    console.error(error);
    const reason = error instanceof Error ? error.message : String(error);
    this.send({ type: "error", ref, code: "failed", message: `That failed: ${reason}` });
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

function refOf(message: unknown): string {
  const ref = (message as { ref?: unknown } | null)?.ref;
  return typeof ref === "string" ? ref : "";
}

/** The field that says how many edits a scene has had, where it has had any. */
function edited(revision: number) {
  return revision > 0 ? { revision } : {};
}

/** Splits steps into runs of about `LOG_PART` characters. No steps make one empty run. */
function inParts(steps: SceneStep[]): SceneStep[][] {
  const parts: SceneStep[][] = [[]];
  let room = LOG_PART;
  for (const step of steps) {
    const size = JSON.stringify(step).length;
    if (size > room && parts.at(-1)!.length > 0) {
      parts.push([]);
      room = LOG_PART;
    }
    parts.at(-1)!.push(step);
    room -= size;
  }
  return parts;
}
