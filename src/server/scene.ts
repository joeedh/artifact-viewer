import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FileInfo, VersionInfo } from "../shared/protocol";
import { MAX_ASSETS, MAX_LOG, MAX_STEP, MAX_STEPS, refsIn, type SceneStep } from "../shared/scene";
import { BadStep, checkStep } from "../shared/scene_check";
import { moveInto } from "./disk";
import type { Incoming, Upload } from "./incoming";
import { LineLog } from "./line_log";
import { Refused } from "./refused";

const DIGEST_LENGTH = 32;
const THUMB = /^thumb-(\d+)\.webp$/;

type StepLine = { time: number; step: SceneStep };
type AssetLine = { digest: string; files: FileInfo[] };

/** One version of a scene on disk: its steps, and the files they use. Both only grow. */
export class Scene {
  private readonly paths = new Set<string>();
  private readonly digests = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    /** The version as viewers see it, which this keeps up to date. */
    readonly info: VersionInfo,
    private readonly steps: LineLog,
    private readonly assets: LineLog,
    private readonly nextTime: () => number
  ) {}

  static async open(dir: string, info: VersionInfo, nextTime: () => number): Promise<Scene> {
    const [steps, assets] = await Promise.all([
      LineLog.open(join(dir, "steps.jsonl")),
      LineLog.open(join(dir, "assets.jsonl")),
    ]);
    const scene = new Scene(dir, info, steps, assets, nextTime);
    info.files = [];
    info.bytes = 0;
    for (const line of await assets.read()) {
      scene.list(JSON.parse(line) as AssetLine);
    }
    info.steps = steps.count;
    const thumbs = (await readdir(dir)).map((name) => Number(THUMB.exec(name)?.[1] ?? 0));
    info.thumbStep = Math.max(...thumbs) || undefined;
    info.thumb = info.thumbStep !== undefined;
    if (steps.last !== undefined) {
      info.time = (JSON.parse(steps.last) as StepLine).time;
    }
    return scene;
  }

  /** How many steps there are. The first is number 1. */
  get count() {
    return this.steps.count;
  }

  /** The steps from number `from` to the last. */
  async read(from: number): Promise<SceneStep[]> {
    const lines = await this.steps.read();
    return lines.slice(from - 1).map((line) => (JSON.parse(line) as StepLine).step);
  }

  /**
   * Adds a step and answers its number. With `expect`, a step that is there already under that
   * number is left as it is, and any other is refused.
   */
  append(step: unknown, expect?: number): Promise<{ index: number; added: boolean }> {
    return this.queued(async () => {
      this.check(step);
      const index = this.steps.count + 1;
      if (expect !== undefined && expect !== index) {
        const [stored] = expect < index ? await this.read(expect) : [];
        if (stored && JSON.stringify(stored) === JSON.stringify(step)) {
          return { index: expect, added: false };
        }
        throw new Refused("conflict", `The next step is number ${index}, not ${expect}.`);
      }
      const time = this.nextTime();
      const line = JSON.stringify({ time, step } satisfies StepLine);
      if (index > MAX_STEPS || this.steps.bytes + Buffer.byteLength(line) >= MAX_LOG) {
        throw new Refused("too-large", "This scene is full. Start a new version of it.");
      }
      await this.steps.append(line);
      this.info.steps = index;
      this.info.time = time;
      return { index, added: true };
    });
  }

  get thumbPath(): string | undefined {
    const { thumbStep } = this.info;
    return thumbStep === undefined ? undefined : this.thumbOf(thumbStep);
  }

  /** Keeps a thumbnail of a step in place of one of an earlier step. Answers whether it did. */
  saveThumb(step: number, data: Buffer): Promise<boolean> {
    return this.queued(async () => {
      const before = this.info.thumbStep ?? 0;
      if (!Number.isSafeInteger(step) || step <= before || step > this.steps.count) {
        return false;
      }
      // under another name until it is whole, since the next start trusts what it finds
      const partial = join(this.dir, "thumb.part");
      await writeFile(partial, data);
      await rename(partial, this.thumbOf(step));
      this.info.thumbStep = step;
      this.info.thumb = true;
      if (before > 0) {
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

  private thumbOf(step: number) {
    return join(this.dir, `thumb-${step}.webp`);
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
