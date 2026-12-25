import { readdir, rename, stat } from "node:fs/promises";

const RENAME_PATIENCE = 2000;

export async function folders(dir: string): Promise<string[]> {
  const found = await readdir(dir, { withFileTypes: true });
  return found.filter((f) => f.isDirectory()).map((f) => f.name);
}

export function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  );
}

/**
 * Renames `from` to `to`. Answers false when something is already there. A virus scanner can hold
 * a new file open for a moment, which Windows reports as it does a taken name, so it waits.
 */
export async function moveInto(from: string, to: string): Promise<boolean> {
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

export async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(run));
  }
}
