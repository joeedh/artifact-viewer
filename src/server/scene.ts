import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FileInfo, VersionInfo } from "../shared/protocol";
import { MAX_ASSETS, MAX_LOG, MAX_STEP, MAX_STEPS, refsIn, type SceneStep } from "../shared/scene";
import { BadStep, checkStep } from "../shared/scene_check";
import { movedBy, withEdits, type Edit, type EditMark } from "../shared/scene_edits";
import { moveInto } from "./disk";
import type { Incoming, Upload } from "./incoming";
import { LineLog } from "./line_log";
import { Refused } from "./refused";

const DIGEST_LENGTH = 32;
const THUMB = /^thumb-(\d+)(?:-(\d+))?\.webp$/;

type StepLine = { time: number; step: SceneStep };
type EditLine = { time: number } & Edit<SceneStep>;
type AssetLine = { digest: string; files: FileInfo[] };

/** What to do to a step that is there. */
export type Change = { step: unknown } | { remove: true };

/** The step a thumbnail shows, and how many edits the scene had then. */
type ThumbMark = { step: number; revision: number };

const isNewer = (a: ThumbMark, b: ThumbMark) =>
  a.revision > b.revision || (a.revision === b.revision && a.step > b.step);

/**
 * One version of a scene on disk: its steps, what was changed in them later, and the files they use. All
 * three only grow.
 */
export class Scene {
  private readonly paths = new Set<string>();
  private readonly digests = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    /** The version as viewers see it, which this keeps up to date. */
    readonly info: VersionInfo,
    private readonly steps: LineLog,
    private readonly editLog: LineLog,
    /** Every edit without the step it puts in. */
    private readonly marks: Omit<Edit<never>, "step">[],
    private readonly assets: LineLog,
    private readonly nextTime: () => number
  ) {}

  static async open(dir: string, info: VersionInfo, nextTime: () => number): Promise<Scene> {
    const [steps, editLog, assets] = await Promise.all([
      LineLog.open(join(dir, "steps.jsonl")),
      LineLog.open(join(dir, "edits.jsonl")),
      LineLog.open(join(dir, "assets.jsonl")),
    ]);
    let edits = (await editLog.read()).map((line) => JSON.parse(line) as EditLine);
    // should steps be lost all the same, an edit made after them would hit another step
    const lost = edits.findIndex(({ after }) => after > steps.count);
    if (lost >= 0) {
      await editLog.keep(lost);
      edits = edits.slice(0, lost);
    }
    const scene = new Scene(dir, info, steps, editLog, edits.map(markOf), assets, nextTime);
    info.files = [];
    info.bytes = 0;
    for (const line of await assets.read()) {
      scene.list(JSON.parse(line) as AssetLine);
    }
    info.steps = scene.count;
    let best: ThumbMark | undefined;
    for (const name of await readdir(dir)) {
      const [, step, revision = 0] = THUMB.exec(name) ?? [];
      const mark = { step: Number(step), revision: Number(revision) };
      if (step === undefined) {
        continue;
      }
      if (mark.revision > scene.revision) {
        // of an edit that was lost, whose number the next one takes
        await rm(join(dir, name), { force: true });
      } else if (!best || isNewer(mark, best)) {
        best = mark;
      }
    }
    scene.markThumb(best);
    if (steps.last !== undefined) {
      const { time } = JSON.parse(steps.last) as StepLine;
      info.time = Math.max(time, edits.at(-1)?.time ?? 0);
    }
    return scene;
  }

  /** How many steps there are. The first is number 1. */
  get count() {
    return this.countAt(this.steps.count, this.revision);
  }

  /** How many edits have been made. */
  get revision() {
    return this.marks.length;
  }

  /** What the edits did, the oldest first. */
  get edits(): EditMark[] {
    return this.marks.map(({ at, removed }) => (removed ? { at, removed } : { at }));
  }

  /** How many steps there were at most while the scene had `revision` edits, if it ever had. */
  stepsAt(revision: number): number | undefined {
    const added = revision === this.revision ? this.steps.count : this.marks[revision]?.after;
    return added === undefined ? undefined : this.countAt(added, revision);
  }

  /** Where the step that had a number at `revision` is now, and whether what it shows has changed. */
  placeOf(step: number, revision: number) {
    return movedBy(step, this.marks.slice(revision));
  }

  /** Every step as it is at one moment, and how many edits had been made then. */
  async read(): Promise<{ steps: SceneStep[]; revision: number }> {
    // both take the length of their file before they wait
    const [lines, editLines] = await Promise.all([this.steps.read(), this.editLog.read()]);
    const added = lines.map((line) => (JSON.parse(line) as StepLine).step);
    const edits = editLines.map((line) => JSON.parse(line) as EditLine);
    return { steps: withEdits(added, edits), revision: edits.length };
  }

  /**
   * Adds a step and answers its number. With `expect`, a step that is there already under that
   * number is left as it is, and any other is refused.
   */
  append(step: unknown, expect?: number): Promise<{ index: number; added: boolean }> {
    return this.queued(async () => {
      this.check(step);
      const index = this.count + 1;
      if (expect !== undefined && expect !== index) {
        const stored = expect < index ? (await this.read()).steps[expect - 1] : undefined;
        if (stored && JSON.stringify(stored) === JSON.stringify(step)) {
          return { index: expect, added: false };
        }
        throw new Refused("conflict", `The next step is number ${index}, not ${expect}.`);
      }
      const time = this.nextTime();
      const line = JSON.stringify({ time, step } satisfies StepLine);
      if (index > MAX_STEPS || !this.hasRoom(line)) {
        throw new Refused("too-large", "This scene is full. Start a new version of it.");
      }
      await this.steps.append(line);
      this.info.steps = index;
      this.info.time = time;
      return { index, added: true };
    });
  }

  /**
   * Replaces or removes the step with number `at`. With `expect` it is refused unless the scene has that
   * many steps, so that a removal sent twice does not take two. Answers the step that was there, and
   * whether anything has changed.
   */
  edit(
    at: number,
    change: Change,
    expect?: number
  ): Promise<{ before: SceneStep; changed: boolean }> {
    return this.queued(async () => {
      const { count } = this;
      if (expect !== undefined && expect !== count) {
        throw new Refused("conflict", `The scene has ${count} steps now, not ${expect}.`);
      }
      if (!Number.isSafeInteger(at) || at < 1 || at > count) {
        throw new Refused("not-found", `There is no step ${at}. The scene has ${count}.`);
      }
      const before = (await this.read()).steps[at - 1];
      const edit: Edit<SceneStep> = { after: this.steps.count, at };
      if ("remove" in change) {
        if (count === 1) {
          throw new Refused("conflict", "This is the scene's only step. Replace it instead.");
        }
        edit.removed = true;
      } else {
        this.check(change.step);
        if (JSON.stringify(before) === JSON.stringify(change.step)) {
          return { before, changed: false };
        }
        edit.step = change.step;
      }
      const time = this.nextTime();
      const line = JSON.stringify({ time, ...edit } satisfies EditLine);
      if (!edit.removed && !this.hasRoom(line)) {
        throw new Refused("too-large", "This scene is full. Start a new version of it.");
      }
      // or a loss of power could keep the edit and lose the steps it counts
      await this.steps.sync();
      await this.editLog.append(line);
      this.marks.push(markOf(edit));
      this.info.steps = this.count;
      this.info.time = time;
      return { before, changed: true };
    });
  }

  get thumbPath(): string | undefined {
    const { thumbStep: step, thumbRevision: revision = 0 } = this.info;
    return step === undefined ? undefined : this.thumbOf({ step, revision });
  }

  /**
   * Keeps a thumbnail of a step in place of one of an earlier step, or from before an edit. Answers
   * whether it did.
   */
  saveThumb(step: number, data: Buffer, revision = 0): Promise<boolean> {
    return this.queued(async () => {
      const { thumbStep = 0, thumbRevision = 0 } = this.info;
      const [mark, before] = [
        { step, revision },
        { step: thumbStep, revision: thumbRevision },
      ];
      const isReal = Number.isSafeInteger(step) && step > 0 && step <= this.count;
      if (!isReal || revision !== this.revision || !isNewer(mark, before)) {
        return false;
      }
      // under another name until it is whole, since the next start trusts what it finds
      const partial = join(this.dir, "thumb.part");
      await writeFile(partial, data);
      await rename(partial, this.thumbOf(mark));
      this.markThumb(mark);
      if (before.step > 0) {
        await rm(this.thumbOf(before), { force: true });
      }
      return true;
    });
  }

  /** Why files of this many bytes do not fit, or undefined when they do. */
  tooLarge(bytes: number): string | undefined {
    return this.info.bytes + bytes > MAX_ASSETS
      ? "A scene may hold at most 4 GB of files."
      : undefined;
  }

  /** Files a finished upload in the scene, and answers the name that steps use for it. */
  addAsset(incoming: Incoming<Upload>): Promise<string> {
    return this.queued(async () => {
      const digest = incoming.digest().slice(0, DIGEST_LENGTH);
      const { entry, files } = incoming.meta;
      if (!this.digests.has(digest)) {
        const bad = this.tooLarge(files.reduce((sum, file) => sum + file.size, 0));
        if (bad !== undefined) {
          throw new Refused("too-large", bad);
        }
        // a folder already there was moved before a crash, whole, and only has to be listed
        await moveInto(join(incoming.dir, "files"), join(this.dir, "files", digest));
        await this.assets.append(JSON.stringify({ digest, files } satisfies AssetLine));
        this.list({ digest, files });
      }
      await incoming.discard();
      return `${digest}/${entry}`;
    });
  }

  private countAt(added: number, revision: number) {
    return added - this.marks.slice(0, revision).filter(({ removed }) => removed).length;
  }

  private hasRoom(line: string) {
    return this.steps.bytes + this.editLog.bytes + Buffer.byteLength(line) < MAX_LOG;
  }

  private markThumb(mark: ThumbMark | undefined) {
    this.info.thumbStep = mark?.step;
    this.info.thumbRevision = mark?.revision || undefined;
    this.info.thumb = mark !== undefined;
  }

  private thumbOf({ step, revision }: ThumbMark) {
    return join(this.dir, `thumb-${step}${revision > 0 ? `-${revision}` : ""}.webp`);
  }

  private check(step: unknown): asserts step is SceneStep {
    try {
      checkStep(step);
    } catch (error) {
      if (error instanceof BadStep) {
        throw new Refused("bad-message", error.message);
      }
      throw error;
    }
    if (Buffer.byteLength(JSON.stringify(step)) > MAX_STEP) {
      throw new Refused("too-large", "A step may take at most 256 KB. Send arrays as files.");
    }
    const missing = refsIn(step, "asset").find((ref) => !this.paths.has(ref.asset));
    if (missing) {
      throw new Refused("not-found", `The scene has no file ${missing.asset}. Upload it first.`);
    }
  }

  private list({ digest, files }: AssetLine) {
    this.digests.add(digest);
    for (const file of files) {
      const path = `${digest}/${file.path}`;
      this.paths.add(path);
      this.info.files.push({ path, size: file.size });
      this.info.bytes += file.size;
    }
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }
}

function markOf({ after, at, removed }: Edit<SceneStep>) {
  return removed ? { after, at, removed } : { after, at };
}
