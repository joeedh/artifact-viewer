import { appendFile, readFile, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { LineLog } from "../../src/server/line_log";
import { tempDir } from "./helpers";

let temp: Awaited<ReturnType<typeof tempDir>>;
let path: string;
beforeEach(async () => {
  temp = await tempDir();
  path = join(temp.dir, "log.jsonl");
});
afterEach(() => temp.remove());

test("starts with no file, and reads back what was added", async () => {
  const log = await LineLog.open(path);
  expect([log.count, log.bytes, log.last]).toEqual([0, 0, undefined]);
  expect(await log.read()).toEqual([]);
  await log.append('"é"');
  await log.append("2");
  expect(await log.read()).toEqual(['"é"', "2"]);
  const again = await LineLog.open(path);
  expect([again.count, again.bytes, again.last]).toEqual([2, log.bytes, "2"]);
});

test("finds lines across the parts a large file is read in", async () => {
  const line = JSON.stringify("x".repeat(50_000));
  await writeFile(path, `${line}\n`.repeat(20) + '"last"\n');
  const log = await LineLog.open(path);
  expect([log.count, log.last]).toEqual([21, '"last"']);
});

test.each([
  ["part of a line", '{"b":'],
  ["a whole line of zeros", "\0".repeat(20) + "\n"],
  ["two broken lines", 'xx\nyy\n{"c'],
])("cuts off %s that a crash left", async (_, broken) => {
  await writeFile(path, '{"a":1}\n' + broken);
  const log = await LineLog.open(path);
  expect([log.count, log.last]).toEqual([1, '{"a":1}']);
  await log.append('{"b":2}');
  expect(await readFile(path, "utf8")).toBe('{"a":1}\n{"b":2}\n');
});

test("cuts off what a failed append left while it runs", async () => {
  const log = await LineLog.open(path);
  await log.append("1");
  await appendFile(path, '{"half');
  expect(await log.read()).toEqual(["1"]);
  await log.append("2");
  expect(await readFile(path, "utf8")).toBe("1\n2\n");
});

test("will not go on with a file that has lost lines", async () => {
  const log = await LineLog.open(path);
  await log.append("1");
  await truncate(path, 0);
  await expect(log.append("2")).rejects.toThrow("lost some of its end");
});

test("keeps the first lines and cuts off the rest", async () => {
  const log = await LineLog.open(path);
  for (const line of ['"é"', "2", "3"]) {
    await log.append(line);
  }
  await log.sync();
  await log.keep(1);
  expect(await readFile(path, "utf8")).toBe('"é"\n');
  await log.append("4");
  expect(await log.read()).toEqual(['"é"', "4"]);
  await log.keep(0);
  expect([log.count, log.bytes, await log.read()]).toEqual([0, 0, []]);
});
