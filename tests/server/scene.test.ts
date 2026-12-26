import { appendFile, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { Store } from "../../src/server/store";
import { fileUrl, latest, thumbUrl } from "../../src/shared/protocol";
import { MAX_STEPS } from "../../src/shared/scene";
import { RawClient, testServer } from "./helpers";

let t: Awaited<ReturnType<typeof testServer>>;
beforeEach(async () => {
  t = await testServer({ uploadSilence: 400 });
});
afterEach(() => t.stop());

const ID = "demo/s/gears";
const at = (version = 1) => ({ name: "gears", version });

async function agent() {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "publisher", project: "Demo", session: { label: "S" } });
  await client.next("welcome");
  return client;
}

async function viewer() {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "viewer" });
  await client.next("snapshot");
  return client;
}

async function newScene(client: RawClient) {
  client.say({ type: "scene-new", ref: "n", name: "gears", title: "Gears" });
  return client.next("scene");
}

async function addAsset(client: RawClient, version = 1) {
  const files = [
    { path: "gears.gltf", size: 4 },
    { path: "gears.bin", size: 3 },
  ];
  client.say({ type: "scene-asset", ref: "a", ...at(version), files, entry: "gears.gltf" });
  client.bytes(Buffer.from("gltfbin"));
  return (await client.next("asset")).asset;
}

async function step(client: RawClient, step: unknown, more: Record<string, unknown> = {}) {
  client.say({ type: "scene-step", ref: "s", ...at(), step, ...more });
  return (await client.next("stepped")).index;
}

test("keeps a scene's steps and files, and has them after a restart", async () => {
  const a = await agent();
  expect(await newScene(a)).toEqual({ type: "scene", ref: "n", id: ID, version: 1 });
  const asset = await addAsset(a);
  expect(asset).toMatch(/^[0-9a-f]{32}\/gears\.gltf$/);
  // the same files again are stored once
  expect(await addAsset(a)).toBe(asset);
  const first = { title: "The gears", models: { gears: { asset } } };
  expect(await step(a, first)).toBe(1);
  expect(await step(a, { camera: { frame: "all" } })).toBe(2);

  const before = latest(t.server.store.get(ID)!);
  expect(before).toMatchObject({ kind: "scene", entry: "", steps: 2, bytes: 7 });
  const stored = await fetch(new URL(fileUrl(before, asset), t.server.url));
  expect(await stored.text()).toBe("gltf");

  const again = new Store(t.root);
  await again.load();
  expect(latest(again.get(ID)!)).toEqual(before);
  expect((await again.scene(ID, 1)!.read()).steps).toEqual([first, { camera: { frame: "all" } }]);
  const file = again.resolveFile(before.token, asset.replace("gears.gltf", "gears.bin"))!;
  expect(await readFile(file.path, "utf8")).toBe("bin");
});

test("a page gets the steps so far, then each new one", async () => {
  const [a, v] = [await agent(), await viewer()];
  await newScene(a);
  await step(a, { title: "One" });
  v.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  expect(await v.next("scene-log")).toEqual({
    type   : "scene-log",
    id     : ID,
    version: 1,
    from   : 1,
    steps  : [{ title: "One" }],
    total  : 1,
  });
  await step(a, { title: "Two" });
  expect(await v.next("scene-step")).toMatchObject({ index: 2, step: { title: "Two" } });

  // a page that lost its connection asks from where it was
  v.say({ type: "scene-open", id: ID, version: 1, from: 3 });
  expect(await v.next("scene-log")).toMatchObject({ from: 3, steps: [], total: 2 });
});

test("no step is missed when steps arrive while the log goes out", async () => {
  const [a, v] = [await agent(), await viewer()];
  await newScene(a);
  // enough for a log of several parts
  const text = "x".repeat(200);
  const nodes = Object.fromEntries(
    Array.from({ length: 900 }, (_, i) => [`gears/${text}${i}`, { visible: true }])
  );
  for (let i = 1; i <= 8; i++) {
    await step(a, { title: `${i}`, nodes });
  }
  v.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  for (let i = 9; i <= 40; i++) {
    a.say({ type: "scene-step", ref: `${i}`, ...at(), step: { title: `${i}` } });
  }
  const got = new Map<number, string | undefined>();
  await expect
    .poll(
      () => {
        for (const m of v.messages.splice(0)) {
          if (m.type === "scene-log") {
            m.steps.forEach((s, i) => got.set(m.from + i, s.title));
          } else if (m.type === "scene-step") {
            got.set(m.index, m.step.title);
          }
        }
        return got.size;
      },
      { timeout: 20_000 }
    )
    .toBe(40);
  expect([...got].every(([index, title]) => title === `${index}`)).toBe(true);
});

test("many steps make one announcement, and none is an arrival", async () => {
  const [a, v] = [await agent(), await viewer()];
  await newScene(a);
  expect(latest((await v.next("artifact")).artifact).steps).toBe(0);
  for (let i = 0; i < 5; i++) {
    await step(a, { title: "x" });
  }
  const { artifact } = await v.next("artifact");
  expect([artifact.versions.length, latest(artifact).steps]).toEqual([1, 5]);
  expect(v.messages).toEqual([]);
});

test("a step sent again is stored once, and one out of place is refused", async () => {
  const a = await agent();
  await newScene(a);
  expect(await step(a, { title: "One" }, { expect: 1 })).toBe(1);
  expect(await step(a, { title: "One" }, { expect: 1 })).toBe(1);
  expect(t.server.store.scene(ID, 1)!.count).toBe(1);
  for (const [title, expected] of [
    ["Other", 1],
    ["Three", 3],
  ] as const) {
    a.say({ type: "scene-step", ref: "s", ...at(), step: { title }, expect: expected });
    expect(await a.next("error")).toMatchObject({ ref: "s", code: "conflict" });
  }
});

test("two agents under one name each keep their own version", async () => {
  const [a, b] = [await agent(), await agent()];
  await newScene(a);
  expect((await newScene(b)).version).toBe(2);
  await step(a, { title: "From a" });
  await step(b, { title: "From b" }, { version: 2 });
  const { store } = t.server;
  expect((await store.scene(ID, 1)!.read()).steps).toEqual([{ title: "From a" }]);
  expect((await store.scene(ID, 2)!.read()).steps).toEqual([{ title: "From b" }]);

  // a late step to the first does not make it the latest after a restart
  await step(a, { title: "Late" });
  const again = new Store(t.root);
  await again.load();
  expect(again.get(ID)!.versions.map((v) => v.version)).toEqual([1, 2]);
});

test("a name holds scenes or pushed files, not both", async () => {
  const a = await agent();
  await newScene(a);
  a.say({ type: "push", ref: "p", name: "gears", text: "x", filename: "a.txt" });
  expect(await a.next("error")).toMatchObject({ ref: "p", code: "not-allowed" });
  a.say({ type: "push", ref: "p", name: "notes.md", text: "x" });
  await a.next("pushed");
  a.say({ type: "scene-new", ref: "n", name: "notes.md" });
  expect(await a.next("error")).toMatchObject({ ref: "n", code: "not-allowed" });
});

test.each([
  ["with a field out of range", { step: { ms: 1 } }, "bad-message"],
  ["for a version that is not there", { step: { title: "x" }, version: 9 }, "not-found"],
  ["for a scene that is not there", { step: { title: "x" }, name: "none" }, "not-found"],
  ["with a bad expect", { step: { title: "x" }, expect: 0 }, "bad-message"],
  [
    "with a file it was not given",
    { step: { models: { a: { asset: `${"0".repeat(32)}/a.glb` } } } },
    "not-found",
  ],
  ["that is too large", { step: { title: "x", nodes: big() } }, "too-large"],
])("refuses a step %s", async (_, message, code) => {
  const a = await agent();
  await newScene(a);
  a.say({ type: "scene-step", ref: "s", ...at(), ...message });
  expect(await a.next("error")).toMatchObject({ ref: "s", code });
  expect(t.server.store.scene(ID, 1)!.count).toBe(0);
});

function big() {
  const name = "x".repeat(400);
  return Object.fromEntries(
    Array.from({ length: 700 }, (_, i) => [`a/${name}${i}`, { visible: true }])
  );
}

test("refuses a step past the last a scene may hold", async () => {
  const a = await agent();
  await newScene(a);
  const line = JSON.stringify({ time: 1, step: { title: "x" } });
  const dir = join(t.root, "artifacts/demo/s/gears/1");
  await appendFile(join(dir, "steps.jsonl"), `${line}\n`.repeat(MAX_STEPS));
  const again = new Store(t.root);
  await again.load();
  const scene = again.scene(ID, 1)!;
  expect(scene.count).toBe(MAX_STEPS);
  await expect(scene.append({ title: "One more" })).rejects.toMatchObject({ code: "too-large" });
});

test("a step goes through while an upload is under way, and a bad one leaves the upload be", async () => {
  const a = await agent();
  await newScene(a);
  const files = [{ path: "a.bin", size: 4 }];
  a.say({ type: "scene-asset", ref: "a", ...at(), files, entry: "a.bin" });
  a.bytes(Buffer.from("ab"));
  a.say({ type: "scene-step", ref: "bad", ...at(), step: {} });
  expect((await a.next("error")).ref).toBe("bad");
  a.bytes(Buffer.from("cd"));
  expect((await a.next("asset")).asset).toMatch(/a\.bin$/);
});

test("only a viewer opens a scene, and an unknown message is refused by its ref", async () => {
  const a = await agent();
  await newScene(a);
  a.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  expect((await a.next("error")).code).toBe("not-allowed");
  a.say({ type: "from-the-future", ref: "f" });
  expect(await a.next("error")).toMatchObject({ ref: "f", code: "bad-message" });
});

test("a scene keeps the picture of its latest step, and has it after a restart", async () => {
  const a = await agent();
  await newScene(a);
  for (const title of ["One", "Two", "Three"]) {
    await step(a, { title });
  }
  const v = await viewer();
  const picture = (n: number) =>
    Buffer.concat([Buffer.from("RIFF0000WEBP"), Buffer.from([n])]).toString("base64");
  const offer = (n: number) =>
    v.say({ type: "thumb", id: ID, version: 1, step: n, data: picture(n) });
  const kept = async (step: number) => {
    for (;;) {
      const { artifact } = await v.next("artifact");
      if (latest(artifact).thumbStep === step) {
        return latest(artifact);
      }
    }
  };
  offer(2);
  const second = await kept(2);
  expect(second.thumb).toBe(true);
  // an earlier step, the same one, and one that is not there are all left out
  offer(1);
  offer(2);
  offer(9);
  offer(3);
  const third = await kept(3);
  expect(thumbUrl(third)).not.toBe(thumbUrl(second));
  const got = await fetch(t.server.url.replace(/\/$/, "") + thumbUrl(third));
  expect([...new Uint8Array(await got.arrayBuffer())].at(-1)).toBe(3);

  const again = new Store(t.root);
  await again.load();
  const found = again.list().find((artifact) => artifact.id === ID)!;
  expect(latest(found)).toMatchObject({ thumb: true, thumbStep: 3 });
  const names = await readdir(dirname(again.resolveThumb(latest(found).token)!));
  expect(names.filter((name) => name.startsWith("thumb"))).toEqual(["thumb-3.webp"]);
});
