import { createHash, type Hash } from "node:crypto";
import { mkdir, open, rm, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { FileInfo, Labelled, UpAxis } from "../shared/protocol";

/** Files to be sent, and which of them opens first. */
export interface Upload {
  files: FileInfo[];
  entry: string;
}

/** Where an artifact is filed and what it is called, its names already turned into keys. */
export interface Heading {
  project: Labelled;
  session: Labelled;
  name: string;
  title: string;
  note?: string;
}

/** What a push says about an artifact. */
export interface PushMeta extends Heading, Upload {
  up?: UpAxis;
}

/** An upload being written to its own folder, out of sight until it is committed. */
export class Incoming<Meta extends Upload = PushMeta> {
  private readonly hash: Hash = createHash("sha256");
  private index = -1;
  private left = 0;
  private file: FileHandle | undefined;

  private constructor(
    readonly dir: string,
    readonly meta: Meta
  ) {}

  static async begin<Meta extends Upload>(dir: string, meta: Meta): Promise<Incoming<Meta>> {
    await mkdir(join(dir, "files"), { recursive: true });
    const incoming = new Incoming(dir, meta);
    try {
      await incoming.next();
    } catch (error) {
      await incoming.discard();
      throw error;
    }
    return incoming;
  }

  /** Whether every file has all its bytes. */
  get complete(): boolean {
    return this.index >= this.meta.files.length;
  }

  /** Writes bytes that continue where the last call stopped, across files where they run over. */
  async write(bytes: Buffer): Promise<void> {
    let at = 0;
    while (at < bytes.length) {
      if (this.file === undefined) {
        throw new Error("More bytes arrived than the push declared.");
      }
      const part = bytes.subarray(at, at + this.left);
      await this.file.writeFile(part);
      this.hash.update(part);
      at += part.length;
      this.left -= part.length;
      if (this.left === 0) {
        await this.next();
      }
    }
  }

  /** The hash of every file's path, size and bytes. Call it once, when the upload is complete. */
  digest(): string {
    return this.hash.digest("hex");
  }

  /** Closes any open file and deletes the folder. */
  async discard(): Promise<void> {
    await this.file?.close();
    this.file = undefined;
    await rm(this.dir, { recursive: true, force: true, maxRetries: 3 });
  }

  // closes the finished file and opens the next that has bytes to come
  private async next(): Promise<void> {
    await this.file?.close();
    this.file = undefined;
    for (this.index++; this.index < this.meta.files.length; this.index++) {
      const info = this.meta.files[this.index];
      this.hash.update(`${info.path}\n${info.size}\n`);
      const path = join(this.dir, "files", ...info.path.split("/"));
      await mkdir(dirname(path), { recursive: true });
      const file = await open(path, "wx");
      if (info.size > 0) {
        this.file = file;
        this.left = info.size;
        return;
      }
      await file.close();
    }
  }
}
