import type { CommentState } from "../shared/protocol";
import { BadStep } from "../shared/scene_check";
import {
  checkComment,
  MAX_COMMENT,
  MAX_COMMENTS,
  type HeardComment,
  type NewComment,
  type SceneComment,
} from "../shared/scene_comment";
import { LineLog } from "./line_log";
import { Refused } from "./refused";

/** The longest a `scene-listen` may wait, in seconds. A timer cannot count much further. */
const LONGEST_WAIT = 2_000_000;

/** A comment as it came, with the number its step had then. */
type Stored = SceneComment & Pick<NewComment, "revision">;
type Line = { key: string; comment: Stored } | { delivered: number } | { read: number };

/** What is told of each change. */
export interface CommentWatcher {
  added(comment: SceneComment): void;
  changed(state: CommentState): void;
}

/** What a scene knows of its own steps. */
export interface StepNumbers {
  /** How many steps a version had while it had `revision` edits, or undefined if it never did. */
  stepsAt(version: number, revision: number): number | undefined;
  /** Where a step is now that had its number at `revision`, and whether what it shows changed. */
  placeOf(version: number, step: number, revision: number): { step: number; changed: boolean };
}

/** What the person has said about a scene, in a file that only grows, and who waits to hear it. */
export class Comments {
  watcher: CommentWatcher | undefined;
  private readonly list: Stored[] = [];
  private readonly numbers = new Map<string, number>();
  private delivered = 0;
  private read = 0;
  /** Ends the wait of the agent that is listening. */
  private listener: ((how: Refused | "news" | "nothing") => void) | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly log: LineLog,
    private readonly scene: StepNumbers
  ) {}

  static async open(path: string, scene: StepNumbers): Promise<Comments> {
    const log = await LineLog.open(path);
    const comments = new Comments(log, scene);
    for (const text of await log.read()) {
      const line = JSON.parse(text) as Line;
      if ("comment" in line) {
        comments.list.push(line.comment);
        comments.numbers.set(line.key, line.comment.number);
      } else if ("read" in line) {
        comments.read = line.read;
        comments.delivered = Math.max(comments.delivered, line.read);
      } else {
        comments.delivered = line.delivered;
      }
    }
    return comments;
  }

  get all(): SceneComment[] {
    return this.list.map((comment) => this.placed(comment));
  }

  get state(): CommentState {
    return {
      delivered: this.delivered,
      read     : this.read,
      listening: this.listener !== undefined,
    };
  }

  /** The comment with a number. It refuses a number that no comment has. */
  numbered(number: unknown): SceneComment {
    return this.placed(this.list[this.checkNumber(number, 1) - 1]);
  }

  /**
   * Adds a comment and answers its number. One whose `key` is here already is not added again.
   */
  add(key: unknown, comment: unknown, from: SceneComment["from"]): Promise<number> {
    return this.queued(async () => {
      if (typeof key !== "string" || !/^[\w-]{8,64}$/.test(key)) {
        throw new Refused("bad-message", '"key" must have 8 to 64 characters from A-Z, 0-9 and -.');
      }
      const known = this.numbers.get(key);
      if (known !== undefined) {
        return known;
      }
      check(comment);
      const steps = this.scene.stepsAt(comment.version, comment.revision ?? 0);
      if (steps === undefined || comment.step < 1 || comment.step > steps) {
        const where = `version ${comment.version} with a step ${comment.step}`;
        throw new Refused("not-found", `The scene has no ${where}.`);
      }
      if (this.list.length >= MAX_COMMENTS) {
        throw new Refused("too-large", `A scene may have at most ${MAX_COMMENTS} comments.`);
      }
      const number = this.list.length + 1;
      const added: Stored = { ...comment, number, from, time: Date.now() };
      await this.append({ key, comment: added });
      this.list.push(added);
      this.numbers.set(key, number);
      this.watcher?.added(this.placed(added));
      this.listener?.("news");
      return number;
    });
  }

  /**
   * Answers the comments after number `after`, which says that those up to it have been read.
   * Without `after` it goes by the highest number it has been told. When there are none it waits
   * for the next one, for at most `wait` seconds. One wait ends the one before it. `signal` ends it
   * when the agent has gone.
   */
  async listen(after: unknown, wait: unknown, signal: AbortSignal): Promise<HeardComment[]> {
    if (after !== undefined && !(Number.isSafeInteger(after) && (after as number) >= 0)) {
      throw new Refused("bad-message", '"after" must be the number of a comment, or 0.');
    }
    if (wait !== undefined && !(typeof wait === "number" && wait >= 0 && wait <= LONGEST_WAIT)) {
      const range = `from 0 to ${LONGEST_WAIT}`;
      throw new Refused("bad-message", `"wait" must be a number of seconds ${range}.`);
    }
    const known = after as number | undefined;
    const news = await this.queued(async () => {
      if (known !== undefined) {
        await this.markRead(known);
      }
      const from = known ?? this.read;
      const found = this.after(from);
      if (found.length > 0 || wait === 0 || signal.aborted) {
        return found;
      }
      // held in an object, since a promise of a promise would keep the queue waiting too
      return { later: this.wait(from, wait, signal) };
    });
    return "later" in news ? news.later : news;
  }

  /** Records that the comments up to number `to` have reached the agent. */
  markDelivered(to: unknown): Promise<void> {
    return this.queued(async () => {
      const number = this.checkNumber(to);
      if (number > this.delivered) {
        await this.append({ delivered: number });
        this.delivered = number;
        this.watcher?.changed(this.state);
      }
    });
  }

  private async markRead(to: number) {
    const number = this.checkNumber(to);
    if (number > this.read) {
      await this.append({ read: number });
      this.read = number;
      this.delivered = Math.max(this.delivered, number);
      this.watcher?.changed(this.state);
    }
  }

  private wait(from: number, seconds: number | undefined, signal: AbortSignal) {
    this.listener?.(new Refused("conflict", "Another command is listening to this scene now."));
    return new Promise<HeardComment[]>((done, failed) => {
      const gone = () => end("nothing");
      const end = (how: Refused | "news" | "nothing") => {
        clearTimeout(timer);
        signal.removeEventListener("abort", gone);
        this.listener = undefined;
        this.watcher?.changed(this.state);
        if (how instanceof Refused) {
          failed(how);
        } else {
          done(how === "news" ? this.after(from) : []);
        }
      };
      const timer = seconds === undefined ? undefined : setTimeout(gone, seconds * 1000);
      signal.addEventListener("abort", gone);
      this.listener = end;
      this.watcher?.changed(this.state);
    });
  }

  private after(number: number): HeardComment[] {
    return this.list.slice(number).map((comment) => {
      const heard: HeardComment & { view?: unknown } = this.placed(comment);
      delete heard.view;
      return comment.number <= this.delivered ? { ...heard, again: true } : heard;
    });
  }

  /** The comment with the number that its step has now. */
  private placed({ revision = 0, ...comment }: Stored): SceneComment {
    const { step, changed } = this.scene.placeOf(comment.version, comment.step, revision);
    return { ...comment, step, ...(changed ? { changed } : {}) };
  }

  private checkNumber(value: unknown, least = 0): number {
    const last = this.list.length;
    if (!Number.isSafeInteger(value) || (value as number) < least || (value as number) > last) {
      const those = last === 0 ? "There are none yet." : `The last one is number ${last}.`;
      throw new Refused("not-found", `The scene has no comment ${String(value)}. ${those}`);
    }
    return value as number;
  }

  private append(line: Line) {
    return this.log.append(JSON.stringify(line));
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }
}

function check(comment: unknown): asserts comment is NewComment {
  try {
    checkComment(comment);
  } catch (error) {
    if (error instanceof BadStep) {
      throw new Refused("bad-message", error.message);
    }
    throw error;
  }
  if (Buffer.byteLength(JSON.stringify(comment)) > MAX_COMMENT) {
    throw new Refused("too-large", "A comment may take at most 16 KB.");
  }
}
