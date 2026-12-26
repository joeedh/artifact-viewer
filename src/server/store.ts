import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { kindOf, type Kind } from "../shared/kinds";
import { slug } from "../shared/names";
import {
  latest,
  type ArtifactInfo,
  type FileInfo,
  type Labelled,
  type UpAxis,
  type VersionInfo,
} from "../shared/protocol";
import { Comments } from "./comments";
import { exists, folders, inBatches, moveInto } from "./disk";
import { imageSize } from "./image_size";
import { Incoming, type Heading, type PushMeta } from "./incoming";
import { Refused } from "./refused";
import { Scene } from "./scene";

const RECORD = "artifact.json";
const THUMB = "thumb.webp";
const COMMENTS = "comments.jsonl";

/** The three names that file an artifact. */
interface Names {
  project: Labelled;
  session: Labelled;
  name: string;
}

/** What `artifact.json` holds: one version, with the names that file it. */
type VersionRecord = Omit<VersionInfo, "thumb"> & { thumb?: undefined } & Names;

export interface Committed {
  artifact: ArtifactInfo;
  version: number;
  /** True when the bytes matched the latest version, so nothing was added. */
  unchanged: boolean;
}

interface Entry {
  info: ArtifactInfo;
  dir: string;
}

/** The artifacts on disk, and an index of them in memory. */
export class Store {
  private readonly entries = new Map<string, Entry>();
  private readonly byToken = new Map<string, { entry: Entry; version: VersionInfo }>();
  // by their versions' tokens
  private readonly scenes = new Map<string, Scene>();
  // by their scenes' ids, read when they are first asked for
  private readonly comments = new Map<string, Promise<Comments>>();
  // each session keeps the folder it was first given, whatever it is called later
  private readonly sessionDirs = new Map<string, string>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private lastTime = 0;

  constructor(readonly root: string) {}

  private get artifactsDir() {
    return join(this.root, "artifacts");
  }

  private get incomingDir() {
    return join(this.root, "incoming");
  }

  /** Empties `incoming` and reads every version. Call it once, while holding the lock. */
  async load(warn: (message: string) => void = console.warn): Promise<void> {
    await rm(this.incomingDir, { recursive: true, force: true, maxRetries: 3 });
    await mkdir(this.incomingDir, { recursive: true });
    await mkdir(this.artifactsDir, { recursive: true });

    const artifactDirs: string[] = [];
    for (const project of await folders(this.artifactsDir)) {
      for (const session of await folders(join(this.artifactsDir, project))) {
        const dir = join(this.artifactsDir, project, session);
        artifactDirs.push(...(await folders(dir)).map((name) => join(dir, name)));
      }
    }

    const found: { dir: string; record: VersionInfo & Names }[] = [];
    await inBatches(artifactDirs, 64, async (dir) => {
      const versions = await folders(dir);
      const read = await Promise.all(versions.map((v) => readVersion(join(dir, v), warn)));
      found.push(...read.flatMap((record) => (record ? [{ dir, record }] : [])));
    });
    // oldest first, so the newest label of a project or session is the one that stays
    found.sort((a, b) => a.record.time - b.record.time);
    const scenes: { dir: string; version: VersionInfo }[] = [];
    for (const { dir, record } of found) {
      const { project, session, name, ...version } = record;
      this.index(dir, { project, session, name }, version);
      if (version.kind === "scene") {
        scenes.push({ dir: join(dir, String(version.version)), version });
      }
    }
    // after the sort, since a scene takes the time of its last step
    await inBatches(scenes, 16, async ({ dir, version }) => {
      try {
        await this.openScene(dir, version);
      } catch (error) {
        warn(`The steps of ${dir} cannot be read: ${(error as Error).message}`);
      }
    });
  }

  /** Every artifact, the most recently pushed first. */
  list(): ArtifactInfo[] {
    return [...this.entries.values()]
      .map((entry) => entry.info)
      .sort((a, b) => latest(b).time - latest(a).time);
  }

  get(id: string): ArtifactInfo | undefined {
    return this.entries.get(id)?.info;
  }

  async begin(meta: PushMeta): Promise<Incoming> {
    this.keepsKind(idOf(meta), false);
    return Incoming.begin(join(this.incomingDir, randomUUID()), meta);
  }

  /** A scene's version, or undefined when there is none, or it is not a scene. */
  scene(id: string, version: number): Scene | undefined {
    const info = this.get(id)?.versions.find((v) => v.version === version);
    return info && this.scenes.get(info.token);
  }

  /** Says that there is no such scene, and where the agent may have meant to look. */
  noScene(id: string, version?: number): Refused {
    const isScene = (info: ArtifactInfo | undefined) =>
      info !== undefined && latest(info).kind === "scene";
    const [project, session, name] = id.split("/");
    const here = this.get(id);
    if (version !== undefined && here && isScene(here)) {
      const text = `The scene "${name}" has no version ${version}. Its newest is ${latest(here).version}.`;
      return new Refused("not-found", text);
    }
    // the command line takes the project from the folder it runs in, which an agent may have left
    const others = this.list()
      .filter((info) => isScene(info) && info.id.endsWith(`/${session}/${name}`))
      .map((info) => info.id.split("/")[0]);
    const hint =
      others.length > 0
        ? `This session has one in another project. Add --project ${others.join(" or --project ")}.`
        : "The project is that of the current folder, unless --project names another.";
    return new Refused(
      "not-found",
      `There is no scene "${name}" in the project "${project}". ${hint}`
    );
  }

  /** What the person has said about any version of a scene, or undefined when it is no scene. */
  commentsOn(id: string): Promise<Comments> | undefined {
    const entry = this.entries.get(id);
    if (!entry || latest(entry.info).kind !== "scene") {
      return undefined;
    }
    let comments = this.comments.get(id);
    if (!comments) {
      comments = Comments.open(join(entry.dir, COMMENTS), {
        stepsAt: (version, revision) => this.scene(id, version)?.stepsAt(revision),
        // a version whose steps cannot be read keeps the numbers it had
        placeOf: (version, step, revision) =>
          this.scene(id, version)?.placeOf(step, revision) ?? { step, changed: false },
      });
      this.comments.set(id, comments);
      // a file that could not be read this time is tried again the next
      comments.catch(() => this.comments.delete(id));
    }
    return comments;
  }

  /** Starts an empty scene, as the next version of its artifact. */
  createScene(heading: Heading, up: UpAxis = "y"): Promise<Committed> {
    const id = idOf(heading);
    return this.queued(id, async () => {
      this.keepsKind(id, true);
      const dir = join(this.incomingDir, randomUUID());
      await mkdir(join(dir, "files"), { recursive: true });
      const version = this.nextVersion(id, heading, "scene");
      const { artifact, home } = await this.fileAway(dir, heading, { ...version, up });
      const filed = latest(artifact);
      await this.openScene(join(home, String(filed.version)), filed);
      return { artifact, version: filed.version, unchanged: false };
    });
  }

  /** Starts the upload of files for a scene. */
  beginAsset(files: FileInfo[], entry: string) {
    return Incoming.begin(join(this.incomingDir, randomUUID()), { files, entry });
  }

  /** Files a finished upload as the next version of its artifact. */
  async commit(incoming: Incoming): Promise<Committed> {
    if (!incoming.complete) {
      throw new Error("The upload is not finished.");
    }
    const id = idOf(incoming.meta);
    return this.queued(id, () => this.commitNow(id, incoming));
  }

  /** The folder of one version, for "Show in folder". */
  versionDir(id: string, version: number): string | undefined {
    const entry = this.entries.get(id);
    return entry?.info.versions.some((v) => v.version === version)
      ? join(entry.dir, String(version))
      : undefined;
  }

  /** The stored file an address names, matched against the version's own list of files. */
  resolveFile(token: string, path: string): { path: string; size: number } | undefined {
    const found = this.byToken.get(token);
    const file = found?.version.files.find((f) => f.path === path);
    return found && file
      ? {
          path: join(found.entry.dir, String(found.version.version), "files", ...path.split("/")),
          size: file.size,
        }
      : undefined;
  }

  resolveThumb(token: string): string | undefined {
    const scene = this.scenes.get(token);
    if (scene) {
      return scene.thumbPath;
    }
    const found = this.byToken.get(token);
    return found?.version.thumb
      ? join(found.entry.dir, String(found.version.version), THUMB)
      : undefined;
  }

  /**
   * Keeps the first thumbnail offered for a version, or for a scene the one of the latest `step` since
   * its last edit.
   * Answers the artifact when it was kept.
   */
  async saveThumb(
    id: string,
    version: number,
    data: Buffer,
    step = 0,
    revision = 0
  ): Promise<ArtifactInfo | undefined> {
    const entry = this.entries.get(id);
    const info = entry?.info.versions.find((v) => v.version === version);
    const scene = info && this.scenes.get(info.token);
    if (scene) {
      return (await scene.saveThumb(step, data, revision)) ? entry!.info : undefined;
    }
    if (!entry || !info || info.thumb) {
      return undefined;
    }
    info.thumb = true;
    try {
      await writeFile(join(entry.dir, String(version), THUMB), data, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        info.thumb = false;
        throw error;
      }
    }
    return entry.info;
  }

  // commits to one artifact run one at a time
  private async queued<T>(id: string, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(id) ?? Promise.resolve();
    const run = before.then(work);
    const settled = run.catch(() => {});
    this.queues.set(id, settled);
    try {
      return await run;
    } finally {
      if (this.queues.get(id) === settled) {
        this.queues.delete(id);
      }
    }
  }

  private async commitNow(id: string, incoming: Incoming): Promise<Committed> {
    const { meta, dir } = incoming;
    this.keepsKind(id, false);
    const sha256 = incoming.digest();
    const existing = this.entries.get(id);

    if (existing && latest(existing.info).sha256 === sha256) {
      await incoming.discard();
      return { artifact: existing.info, version: latest(existing.info).version, unchanged: true };
    }

    const kind = kindOf(meta.entry);
    const entryPath = join(dir, "files", ...meta.entry.split("/"));
    const { artifact } = await this.fileAway(dir, meta, {
      ...this.nextVersion(id, meta, kind),
      entry: meta.entry,
      files: meta.files,
      bytes: meta.files.reduce((sum, f) => sum + f.size, 0),
      sha256,
      ...(meta.up === undefined ? {} : { up: meta.up }),
      ...(kind === "image" ? await imageSize(entryPath) : {}),
    });
    return { artifact, version: latest(artifact).version, unchanged: false };
  }

  // a name holds either scenes or pushed files, so a version number always means one kind of thing
  private keepsKind(id: string, scene: boolean) {
    const existing = this.entries.get(id);
    if (existing && (latest(existing.info).kind === "scene") !== scene) {
      const holds = scene ? "pushed files" : "a scene";
      throw new Refused("not-allowed", `The name ${id} already holds ${holds}. Use another name.`);
    }
  }

  private nextVersion(id: string, { title, note }: Heading, kind: Kind): VersionInfo {
    const existing = this.entries.get(id);
    return {
      version: (existing ? latest(existing.info).version : 0) + 1,
      token  : randomBytes(16).toString("hex"),
      time   : this.nextTime(),
      title,
      kind,
      entry : "",
      files : [],
      bytes : 0,
      sha256: "",
      thumb : false,
      ...(note === undefined ? {} : { note }),
    };
  }

  // moves a finished folder to its place in the store, and lists it
  private async fileAway(dir: string, names: Names, version: VersionInfo) {
    const { project, session, name } = names;
    const existing = this.entries.get(idOf(names));
    const home = existing?.dir ?? join(this.sessionDir(project, session), name);
    await mkdir(home, { recursive: true });
    for (;;) {
      // whether there is a thumbnail is read from the folder, so it is not recorded
      const record: VersionRecord = { ...version, thumb: undefined, project, session, name };
      await writeFile(join(dir, RECORD), JSON.stringify(record, null, 2));
      if (await moveInto(dir, join(home, String(version.version)))) {
        break;
      }
      // a folder the index does not know of holds that number
      version.version++;
    }
    const entry = this.index(home, { project, session, name }, version);
    return { artifact: entry.info, home };
  }

  private async openScene(dir: string, version: VersionInfo) {
    const scene = await Scene.open(dir, version, () => this.nextTime());
    this.lastTime = Math.max(this.lastTime, version.time);
    this.scenes.set(version.token, scene);
  }

  // two pushes in one millisecond still sort in the order they were filed
  private nextTime() {
    this.lastTime = Math.max(Date.now(), this.lastTime + 1);
    return this.lastTime;
  }

  private sessionDir(project: Labelled, session: Labelled): string {
    const key = `${project.key}/${session.key}`;
    let dir = this.sessionDirs.get(key);
    if (dir === undefined) {
      const label = slug(session.label);
      const folder = label === session.key ? label : `${label}-${session.key}`;
      dir = join(this.artifactsDir, project.key, folder);
      this.sessionDirs.set(key, dir);
    }
    return dir;
  }

  private index(dir: string, names: Names, version: VersionInfo): Entry {
    const { project, session, name } = names;
    const id = idOf(names);
    let entry = this.entries.get(id);
    if (entry === undefined) {
      entry = { dir, info: { id, project, session, name, versions: [] } };
      this.entries.set(id, entry);
    }
    this.lastTime = Math.max(this.lastTime, version.time);
    this.sessionDirs.set(`${project.key}/${session.key}`, dirname(dir));
    entry.info.project = project;
    entry.info.session = session;
    entry.info.versions.push(version);
    this.byToken.set(version.token, { entry, version });
    return entry;
  }
}

export function idOf(names: Names) {
  return `${names.project.key}/${names.session.key}/${names.name}`;
}

async function readVersion(
  dir: string,
  warn: (message: string) => void
): Promise<(VersionInfo & Names) | undefined> {
  try {
    const record = JSON.parse(await readFile(join(dir, RECORD), "utf8")) as VersionRecord;
    const complete =
      typeof record.version === "number" &&
      typeof record.token === "string" &&
      typeof record.time === "number" &&
      typeof record.name === "string" &&
      typeof record.project?.key === "string" &&
      typeof record.session?.key === "string" &&
      Array.isArray(record.files);
    if (!complete) {
      throw new Error("a field is missing");
    }
    return { ...record, thumb: await exists(join(dir, THUMB)) };
  } catch (error) {
    warn(`Skipped ${dir}: ${(error as Error).message}`);
    return undefined;
  }
}
