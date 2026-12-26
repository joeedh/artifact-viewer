import { createReadStream } from "node:fs";
import { appendFile, open, readFile, stat, truncate } from "node:fs/promises";

const NEWLINE = 10;

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return 0;
    }
    throw error;
  }
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A file of JSON, one value a line, that only grows. A crash or a full disk can leave part of a line
 * at its end, which the next line would join. It is cut off here at opening and before each append.
 */
export class LineLog {
  private constructor(
    readonly path: string,
    /** How many lines the file has. */
    public count: number,
    /** How many bytes those lines take. The file may hold more, left by a failed append. */
    public bytes: number,
    /** The last line, as it was at opening. */
    readonly last: string | undefined
  ) {}

  static async open(path: string): Promise<LineLog> {
    const size = await sizeOf(path);
    let count = 0;
    let at = 0;
    let end = 0;
    let start = 0;
    if (size > 0) {
      for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
        for (let i = chunk.indexOf(NEWLINE); i >= 0; i = chunk.indexOf(NEWLINE, i + 1)) {
          start = end;
          end = at + i + 1;
          count++;
        }
        at += chunk.length;
      }
    }
    const last = count > 0 ? await readSpan(path, start, end - 1) : undefined;
    if (last !== undefined && !isJson(last)) {
      // a crash can also leave a whole line of zeros, or of what was on the disk before
      await truncate(path, start);
      return LineLog.open(path);
    }
    const log = new LineLog(path, count, end, last);
    await log.trim();
    return log;
  }

  /** Adds `text`, which must hold no newline. Call it again only once the last call has ended. */
  async append(text: string): Promise<void> {
    const line = Buffer.from(text + "\n");
    await this.trim();
    await appendFile(this.path, line);
    this.bytes += line.length;
    this.count++;
  }

  /** Waits until every line is on the disk itself, and would outlast a loss of power. */
  async sync(): Promise<void> {
    const handle = await open(this.path, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** Cuts off the lines after the first `count`. Call it only while nothing else uses the file. */
  async keep(count: number): Promise<void> {
    const lines = (await this.read()).slice(0, count);
    this.count = lines.length;
    this.bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
    await this.trim();
  }

  /** Every line. */
  async read(): Promise<string[]> {
    const { bytes, count } = this;
    if (bytes === 0) {
      return [];
    }
    // an append under way may have added more
    const data = await readFile(this.path);
    return data.toString("utf8", 0, bytes).split("\n").slice(0, count);
  }

  private async trim() {
    const size = await sizeOf(this.path);
    if (size < this.bytes) {
      throw new Error(`${this.path} has lost some of its end.`);
    }
    if (size > this.bytes) {
      await truncate(this.path, this.bytes);
    }
  }
}

async function readSpan(path: string, start: number, end: number): Promise<string> {
  const handle = await open(path, "r");
  try {
    const data = Buffer.alloc(end - start);
    await handle.read(data, 0, data.length, start);
    return data.toString("utf8");
  } finally {
    await handle.close();
  }
}
