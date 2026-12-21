import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

import { lockPath } from "./paths";

/** What `server.json` says about the server that holds a store. The port is 0 until it listens. */
export interface LockInfo {
  pid: number;
  port: number;
}

/** Thrown when another server already holds the store. */
export class AlreadyRunningError extends Error {
  constructor(readonly info: LockInfo) {
    super(`A viewer is already running on port ${info.port}.`);
  }
}

export async function readLock(root: string): Promise<LockInfo | undefined> {
  try {
    const info = JSON.parse(await readFile(lockPath(root), "utf8")) as LockInfo;
    return Number.isInteger(info.pid) && Number.isInteger(info.port) ? info : undefined;
  } catch {
    return undefined;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether a viewer answers on `port` of this machine. */
export async function answers(port: number, timeout = 1500): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(timeout),
    });
    const body = (await res.json()) as { app?: string };
    return body.app === "artifact-viewer";
  } catch {
    return false;
  }
}

// a process id can be reused, so a live one counts only if a viewer answers soon
async function holderOf(root: string): Promise<LockInfo | undefined> {
  for (let tries = 0; tries < 12; tries++) {
    const info = await readLock(root);
    if (info === undefined || !isAlive(info.pid)) {
      return undefined;
    }
    if (info.pid === process.pid || (info.port > 0 && (await answers(info.port)))) {
      return info;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  return undefined;
}

/**
 * Takes the store at `root` for this process, or throws `AlreadyRunningError`. A lock left by a
 * server that died is replaced.
 */
export async function takeLock(root: string) {
  await mkdir(root, { recursive: true });
  const path = lockPath(root);
  const write = (port: number, flag: "w" | "wx") =>
    writeFile(path, JSON.stringify({ pid: process.pid, port } satisfies LockInfo), { flag });

  for (let tries = 0; ; tries++) {
    try {
      await write(0, "wx");
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || tries > 3) {
        throw error;
      }
      const holder = await holderOf(root);
      if (holder) {
        throw new AlreadyRunningError(holder);
      }
      await rm(path, { force: true });
    }
  }
  return {
    setPort: (port: number) => write(port, "w"),
    release: async () => {
      if ((await readLock(root))?.pid === process.pid) {
        await rm(path, { force: true });
      }
    },
  };
}
