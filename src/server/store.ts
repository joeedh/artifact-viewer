import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { kindOf } from "../shared/kinds";
import { slug } from "../shared/names";
import { latest, type ArtifactInfo, type Labelled, type VersionInfo } from "../shared/protocol";
import { imageSize } from "./image_size";
import { Incoming, type PushMeta } from "./incoming";

const RECORD = "artifact.json";
const THUMB = "thumb.webp";
const RENAME_PATIENCE = 2000;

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
    for (const { dir, record } of found) {
      const { project, session, name, ...version } = record;
      this.index(dir, { project, session, name }, version);
    }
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

  begin(meta: PushMeta): Promise<Incoming> {
    return Incoming.begin(join(this.incomingDir, randomUUID()), meta);
  }

  /** Files a finished upload as the next version of its artifact. */
  async commit(incoming: Incoming): Promise<Committed> {
    if (!incoming.complete) {
      throw new Error("The upload is not finished.");
    }
    const id = idOf(incoming.meta);
    const before = this.queues.get(id) ?? Promise.resolve();
    const run = before.then(() => this.commitNow(id, incoming));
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
    const found = this.byToken.get(token);
    return found?.version.thumb
      ? join(found.entry.dir, String(found.version.version), THUMB)
      : undefined;
  }

  /** Keeps the first thumbnail offered for a version. Answers the artifact when it was kept. */
  async saveThumb(id: string, version: number, data: Buffer): Promise<ArtifactInfo | undefined> {
    const entry = this.entries.get(id);
    const info = entry?.info.versions.find((v) => v.version === version);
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

  private async commitNow(id: string, incoming: Incoming): Promise<Committed> {
    const { meta, dir } = incoming;
    const { project, session, name } = meta;
    const sha256 = incoming.digest();
    const existing = this.entries.get(id);

    if (existing && latest(existing.info).sha256 === sha256) {
      await incoming.discard();
      return { artifact: existing.info, version: latest(existing.info).version, unchanged: true };
    }

    const kind = kindOf(meta.entry);
    const entryPath = join(dir, "files", ...meta.entry.split("/"));
    const version: VersionInfo = {
      version: (existing ? latest(existing.info).version : 0) + 1,
      token  : randomBytes(16).toString("hex"),
      time   : this.nextTime(),
      title  : meta.title,
      kind,
      entry: meta.entry,
      files: meta.files,
      bytes: meta.files.reduce((sum, f) => sum + f.size, 0),
      sha256,
      thumb: false,
      ...(meta.note === undefined ? {} : { note: meta.note }),
      ...(meta.up === undefined ? {} : { up: meta.up }),
      ...(kind === "image" ? await imageSize(entryPath) : {}),
    };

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
    return { artifact: entry.info, version: version.version, unchanged: false };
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

function idOf(names: Names) {
  return `${names.project.key}/${names.session.key}/${names.name}`;
}

async function folders(dir: string): Promise<string[]> {
  const found = await readdir(dir, { withFileTypes: true });
  return found.filter((f) => f.isDirectory()).map((f) => f.name);
}

function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  );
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

/**
 * Renames `from` to `to`. Answers false when something is already there. A virus scanner can hold
 * a new file open for a moment, which Windows reports as it does a taken name, so it waits.
 */
async function moveInto(from: string, to: string): Promise<boolean> {
  const giveUp = Date.now() + RENAME_PATIENCE;
  for (;;) {
    if (await exists(to)) {
      return false;
    }
    try {
      await rename(from, to);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!["EPERM", "EACCES", "EBUSY"].includes(code) || Date.now() > giveUp) {
        throw error;
      }
      await new Promise((done) => setTimeout(done, 50));
    }
  }
}

async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(run));
  }
}
