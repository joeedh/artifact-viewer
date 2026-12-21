import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import type { PushMeta } from "../../src/server/incoming";
import { sizeFromHeader } from "../../src/server/image_size";
import { Store } from "../../src/server/store";
import { tempDir } from "./helpers";

let temp: Awaited<ReturnType<typeof tempDir>>;
let store: Store;

beforeEach(async () => {
  temp = await tempDir();
  store = new Store(temp.dir);
  await store.load();
});
afterEach(() => temp.remove());

const project = { key: "proj", label: "Proj" };
const session = { key: "abcd1234", label: "Fix Lighting" };

async function put(name: string, text: string, more: Partial<PushMeta> = {}, into = store) {
  const bytes = Buffer.from(text);
  const files = [{ path: name, size: bytes.length }];
  const meta = { project, session, name, title: name, files, entry: name, ...more };
  const incoming = await into.begin(meta);
  await incoming.write(bytes);
  return into.commit(incoming);
}

async function reload() {
  const warnings: string[] = [];
  const fresh = new Store(temp.dir);
  await fresh.load((w) => warnings.push(w));
  return { fresh, warnings };
}

test("files a push by project, session and name, and reads it back", async () => {
  const { artifact } = await put("a.txt", "hello", { note: "First" });
  expect(artifact.id).toBe("proj/abcd1234/a.txt");
  const dir = join(temp.dir, "artifacts/proj/fix-lighting-abcd1234/a.txt/1");
  expect(await readFile(join(dir, "files/a.txt"), "utf8")).toBe("hello");
  const { fresh, warnings } = await reload();
  expect(warnings).toEqual([]);
  expect(fresh.list()).toEqual(store.list());
});

test("adds versions, and nothing when the bytes are the same", async () => {
  await put("a.txt", "one");
  expect(await put("a.txt", "one")).toMatchObject({ version: 1, unchanged: true });
  expect(await put("a.txt", "two")).toMatchObject({ version: 2, unchanged: false });
  expect(await readdir(join(temp.dir, "incoming"))).toEqual([]);
});

test("a session keeps its folder when it is renamed, and shows its new name", async () => {
  await put("a.txt", "one");
  const renamed = { session: { ...session, label: "Shadows" } };
  await put("b.txt", "two", renamed);
  expect(await readdir(join(temp.dir, "artifacts/proj"))).toEqual(["fix-lighting-abcd1234"]);
  const { fresh } = await reload();
  await put("c.txt", "three", renamed, fresh);
  expect(await readdir(join(temp.dir, "artifacts/proj"))).toEqual(["fix-lighting-abcd1234"]);
});

test("lists the most recent first, even within one millisecond", async () => {
  await Promise.all(["a", "b", "c"].map((n) => put(n, n)));
  await put("a", "again");
  const { fresh } = await reload();
  expect(fresh.list()[0].name).toBe("a");
  const times = fresh.list().map((a) => a.versions.at(-1)!.time);
  expect(times).toEqual([...times].sort((a, b) => b - a));
});

test("pushes racing for one artifact each get a version", async () => {
  const done = await Promise.all(Array.from({ length: 12 }, (_, i) => put("a.txt", `text ${i}`)));
  expect(done.map((d) => d.version).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 12 }, (_, i) => i + 1)
  );
});

test("steps over a version folder it does not know", async () => {
  await mkdir(join(temp.dir, "artifacts/proj/fix-lighting-abcd1234/a.txt/1"), { recursive: true });
  expect((await put("a.txt", "one")).version).toBe(2);
});

test("skips a damaged version and loads the rest", async () => {
  await put("a.txt", "one");
  await put("b.txt", "two");
  const bad = join(temp.dir, "artifacts/proj/fix-lighting-abcd1234/a.txt/1/artifact.json");
  await writeFile(bad, "{");
  const { fresh, warnings } = await reload();
  expect(fresh.list().map((a) => a.name)).toEqual(["b.txt"]);
  expect(warnings).toHaveLength(1);
});

test("splits bytes across files, empty ones included", async () => {
  const files = [
    { path: "a", size: 3 },
    { path: "empty", size: 0 },
    { path: "d/b", size: 2 },
    { path: "last", size: 0 },
  ];
  const incoming = await store.begin({
    project,
    session,
    name : "many",
    title: "",
    files,
    entry: "a",
  });
  await incoming.write(Buffer.from("aa"));
  expect(incoming.complete).toBe(false);
  await incoming.write(Buffer.from("abb"));
  expect(incoming.complete).toBe(true);
  const { artifact } = await store.commit(incoming);
  const at = store.resolveFile(artifact.versions[0].token, "d/b");
  expect(await readFile(at!.path, "utf8")).toBe("bb");
  expect(store.resolveFile(artifact.versions[0].token, "../artifact.json")).toBeUndefined();
});

test("reads an image's size, and nothing from a header cut short", () => {
  const png = Buffer.alloc(24);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  expect(sizeFromHeader(png)).toEqual({ width: 640, height: 480 });
  const jpeg = Buffer.from("ffd8ffc0001108012c01900301", "hex");
  expect(sizeFromHeader(jpeg)).toEqual({ width: 400, height: 300 });
  expect(sizeFromHeader(Buffer.from("GIF8"))).toBeUndefined();
});
