import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { ViewerClient } from "../../src/client/client";
import { Store } from "../../src/server/store";
import { latest, thumbUrl } from "../../src/shared/protocol";
import { MAX_LOG } from "../../src/shared/scene";
import type { NewComment } from "../../src/shared/scene_comment";
import { RawClient, testServer } from "./helpers";

// steps that an agent replaces or removes: on disk, for pages, for comments and for pictures

let t: Awaited<ReturnType<typeof testServer>>;
let agent: ViewerClient;
beforeEach(async () => {
  t = await testServer({ askPatience: { next: 300, all: 1500 } });
  agent = await ViewerClient.connect(`ws://127.0.0.1:${t.server.port}/ws`, {
    project: "Demo",
    session: { label: "S" },
  });
  await agent.newScene({ name: "gears" });
  for (const title of ["One", "Two", "Three", "Four"]) {
    await agent.addStep(scene, { title });
  }
});
afterEach(async () => {
  agent.close();
  await t.stop();
});

const ID = "demo/s/gears";
const scene = { name: "gears", version: 1 };
const stored = (store = t.server.store) => store.scene(ID, 1)!;
const titles = (steps: { title?: string }[]) => steps.map(({ title }) => title);
const now = async (store?: Store) => titles((await stored(store).read()).steps);

async function restarted() {
  const store = new Store(t.root);
  await store.load();
  return store;
}

async function page(open = true) {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "viewer", shell: "desktop", visible: true });
  await client.next("snapshot");
  if (open) {
    client.say({ type: "scene-open", id: ID, version: 1, from: 1 });
    await client.next("comments");
    client.messages.length = 0;
  }
  return client;
}

test("a step can be replaced or removed, and is after a restart", async () => {
  expect(await agent.editStep(scene, 2, { title: "Better" })).toEqual({ steps: 4, title: "Two" });
  expect(await agent.editStep(scene, 1)).toEqual({ steps: 3, title: "One" });
  expect(await agent.addStep(scene, { title: "Five" }, 4)).toBe(4);
  // it is there already under its new number
  expect(await agent.addStep(scene, { title: "Four" }, 3)).toBe(3);
  await expect(agent.addStep(scene, { title: "Three" }, 3)).rejects.toThrow("number 5, not 3");
  await agent.editStep(scene, 4, { title: "Fifth" });
  expect(await now()).toEqual(["Better", "Three", "Four", "Fifth"]);
  const { time, steps } = latest(t.server.store.get(ID)!);
  expect(steps).toBe(4);

  const again = await restarted();
  expect(await now(again)).toEqual(["Better", "Three", "Four", "Fifth"]);
  expect(stored(again).revision).toBe(3);
  expect(latest(again.get(ID)!)).toMatchObject({ time, steps: 4 });

  // what came first is still on the disk
  const dir = again.versionDir(ID, 1)!;
  expect((await readFile(join(dir, "steps.jsonl"), "utf8")).split("\n")).toHaveLength(6);
});

test("an edit sent again does nothing more, and a wrong one is refused", async () => {
  await agent.editStep(scene, 2, { title: "Better" }, 4);
  await agent.editStep(scene, 2, { title: "Better" }, 4);
  expect(stored().revision).toBe(1);
  await agent.editStep(scene, 2, undefined, 4);
  await expect(agent.editStep(scene, 2, undefined, 4)).rejects.toThrow("3 steps now, not 4");
  await expect(agent.editStep(scene, 4)).rejects.toThrow("There is no step 4. The scene has 3.");
  await expect(agent.editStep(scene, 1, { ms: 5 })).rejects.toThrow("ms must be a number");
  await expect(
    agent.editStep(scene, 1, { models: { m: { asset: `${"0".repeat(32)}/x.glb` } } })
  ).rejects.toThrow("has no file");
  const raw = await page(false);
  for (const more of [{}, { remove: false }, { remove: true, step: {} }]) {
    raw.say({
      type: "scene-edit",
      ref : "e",
      ...scene,
      project: "Demo",
      session: { label: "S" },
      at     : 1,
      ...more,
    } as never);
    expect(await raw.next("error")).toMatchObject({ ref: "e", code: "bad-message" });
  }
  expect(await now()).toEqual(["One", "Three", "Four"]);
  await agent.editStep(scene, 3);
  await agent.editStep(scene, 2);
  await expect(agent.editStep(scene, 1)).rejects.toThrow("the scene's only step");
  await agent.editStep(scene, 1, { title: "Only" });
  expect(await now()).toEqual(["Only"]);
});

test("pages that have the scene open get all of it again, and one that was away does too", async () => {
  const p = await page();
  await agent.editStep(scene, 2);
  expect(await p.next("scene-log")).toEqual({
    type    : "scene-log",
    id      : ID,
    version : 1,
    from    : 1,
    steps   : [{ title: "One" }, { title: "Three" }, { title: "Four" }],
    total   : 3,
    revision: 1,
    edits   : [{ at: 2, removed: true }],
  });
  await p.next("comments");
  await agent.addStep(scene, { title: "Five" });
  expect(await p.next("scene-step")).toMatchObject({ index: 4, revision: 1 });
  await agent.editStep(scene, 1, { title: "First" });
  expect(await p.next("scene-log")).toMatchObject({ from: 1, revision: 2, total: 4 });
  await p.next("comments");
  // the same step again is no edit
  await agent.editStep(scene, 1, { title: "First" });
  expect(p.messages.filter(({ type }) => type === "scene-log")).toEqual([]);

  const away = await page(false);
  away.say({ type: "scene-open", id: ID, version: 1, from: 5 });
  expect(await away.next("scene-log")).toMatchObject({
    from    : 1,
    revision: 2,
    edits   : [{ at: 2, removed: true }, { at: 1 }],
  });
  away.say({ type: "scene-open", id: ID, version: 1, from: 5, revision: 2 });
  const rest = await away.next("scene-log");
  expect(rest).toMatchObject({ from: 5, steps: [], total: 4, revision: 2 });
  expect(rest).not.toHaveProperty("edits");
});

test("edits and steps while a long log goes out leave a page with the right steps", async () => {
  const text = "x".repeat(200);
  const nodes = Object.fromEntries(
    Array.from({ length: 900 }, (_, i) => [`gears/${text}${i}`, { visible: true }])
  );
  for (let i = 0; i < 8; i++) {
    await agent.addStep(scene, { title: `long ${i}`, nodes });
  }
  const p = await page(false);
  p.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  const work = Array.from({ length: 24 }, (_, i) =>
    i % 4 === 3
      ? agent.editStep(scene, (i % 5) + 1)
      : i % 4 === 1
        ? agent.editStep(scene, (i % 7) + 1, { title: `new ${i}` })
        : agent.addStep(scene, { title: `late ${i}` })
  );
  await Promise.all(work);
  const { steps, revision } = await stored().read();
  // as a page does it: a first part begins anew, and the rest goes on from there
  let got: { title?: string }[] = [];
  let [has, asked] = [-1, 0];
  await expect
    .poll(
      () => {
        for (const m of p.messages.splice(0)) {
          if (m.type === "scene-log") {
            if (m.from === 1) {
              got = [];
              has = m.revision ?? 0;
            }
            expect(m.revision ?? 0).toBe(has);
            got.splice(m.from - 1, m.steps.length, ...m.steps);
          } else if (m.type === "scene-step") {
            asked += (m.revision ?? 0) === has && m.index <= got.length + 1 ? 0 : 1;
            got[m.index - 1] = m.step;
          }
        }
        return [has, got.length];
      },
      { timeout: 20_000 }
    )
    .toEqual([revision, steps.length]);
  expect(titles(got)).toEqual(titles(steps));
  expect(asked).toBe(0);
});

test("an edit that counts steps which were lost is cut off", async () => {
  await agent.editStep(scene, 1, { title: "First" });
  const dir = t.server.store.versionDir(ID, 1)!;
  await appendFile(join(dir, "edits.jsonl"), `{"time":9,"after":7,"at":6,"removed":true}\n`);
  await writeFile(join(dir, "thumb-3-2.webp"), "of the edit that was lost");
  const again = await restarted();
  expect(await now(again)).toEqual(["First", "Two", "Three", "Four"]);
  expect((await readFile(join(dir, "edits.jsonl"), "utf8")).split("\n")).toHaveLength(2);
  expect(latest(again.get(ID)!).thumb).toBe(false);
  expect(await readdir(dir)).not.toContain("thumb-3-2.webp");
  await stored(again).edit(4, { remove: true });
  expect(await now(await restarted())).toEqual(["First", "Two", "Three"]);
});

test("a scene that is full can still lose a step", async () => {
  const dir = t.server.store.versionDir(ID, 1)!;
  const line = JSON.stringify({ time: 1, step: { title: "x".repeat(200), ms: 700 } });
  const steps = await readFile(join(dir, "steps.jsonl"), "utf8");
  // JSON may hold spaces, which stand here for steps with more in them
  const long = line.replace(",", "," + " ".repeat(250_000)) + "\n";
  const room = MAX_LOG - steps.length - 100;
  await appendFile(join(dir, "steps.jsonl"), long.repeat(Math.floor(room / long.length)));
  const full = stored(await restarted());
  const big = Object.fromEntries(
    Array.from({ length: 1200 }, (_, i) => [`gears/${"n".repeat(180)}${i}`, { visible: true }])
  );
  const { count } = full;
  for (let i = 0; i < 2; i++) {
    await full.append({ nodes: big }).catch(() => undefined);
  }
  const last = full.count;
  await expect(full.edit(1, { step: { nodes: big } })).rejects.toThrow("This scene is full");
  await full.edit(1, { remove: true });
  expect([last >= count, full.count]).toEqual([true, last - 1]);
});

const view = {
  target  : [0, 0, 0],
  yaw     : 0,
  pitch   : 0,
  distance: 4,
  fov     : 32,
  size    : [800, 600],
  zoom    : 1,
  pan     : [0, 0],
} satisfies NewComment["view"];

test("a comment goes where its step goes, and says when that has changed", async () => {
  const p = await page();
  const write = (step: number, revision?: number) => {
    const comment = { version: 1, step, text: `on ${step}`, view, revision };
    p.say({ type: "comment", ref: "c", id: ID, key: `key-of-${step}-${revision}`, comment });
  };
  const list = async () =>
    (await agent.listen("gears", { wait: 0 })).map(({ number, step, changed }) => [
      number,
      step,
      changed,
    ]);
  for (const step of [1, 2, 4]) {
    write(step);
    await p.next("commented");
  }
  await agent.editStep(scene, 2);
  expect(await list()).toEqual([
    [1, 1, undefined],
    [2, 1, true],
    [3, 3, true],
  ]);
  const { comments } = await p.next("comments");
  expect(comments.map(({ step }) => step)).toEqual([1, 1, 3]);
  expect(comments[0]).not.toHaveProperty("revision");

  // a draft from before the edit names a step that is gone, and is taken all the same
  write(4, 0);
  expect(await p.next("commented")).toMatchObject({ number: 4 });
  await agent.editStep(scene, 3, { title: "Fourth" });
  write(3, 1);
  expect(await p.next("commented")).toMatchObject({ number: 5 });
  write(3, 2);
  expect(await p.next("commented")).toMatchObject({ number: 6 });
  expect((await list()).slice(3)).toEqual([
    [4, 3, true],
    [5, 3, true],
    [6, 3, undefined],
  ]);
  for (const [step, revision] of [
    [4, 1],
    [1, 3],
  ]) {
    write(step, revision);
    expect(await p.next("error")).toMatchObject({ code: "not-found" });
  }
  // the file keeps each comment as it came
  const file = join(dirname(t.server.store.versionDir(ID, 1)!), "comments.jsonl");
  expect(await readFile(file, "utf8")).toContain('"step":4');

  // a picture of one is of the step as it is now
  const shot = agent.shot(scene, { comment: 3 });
  const asked = await p.next("ask");
  expect(asked).toMatchObject({ step: 3, revision: 2, comment: { number: 3, changed: true } });
  const report = { step: 3, revision: 2, width: 9, height: 9, notes: [], problems: [], comment: 3 };
  p.say({ type: "answer", ref: asked.ref, report, bytes: 1 });
  p.bytes(Buffer.from("x"));
  expect((await shot).report).not.toHaveProperty("revision");
});

test("a thumbnail from before an edit stays until there is one from after", async () => {
  const p = await page();
  const webp = (last: string) => Buffer.from(`RIFF0000WEBP${last}`).toString("base64");
  const offer = async (step: number, last: string, revision?: number) => {
    p.say({ type: "thumb", id: ID, version: 1, step, data: webp(last), revision });
    p.say({ type: "scene-open", id: ID, version: 1, from: 9, revision: stored().revision });
    // the page is answered in turn, after the logs that the edits brought
    while ((await p.next("scene-log")).from !== 9);
    const { thumbStep, thumbRevision } = latest(t.server.store.get(ID)!);
    return [thumbStep, thumbRevision];
  };
  expect(await offer(4, "a")).toEqual([4, undefined]);
  const before = thumbUrl(latest(t.server.store.get(ID)!));
  await agent.editStep(scene, 4);
  await agent.editStep(scene, 1, { title: "First" });
  expect(await offer(3, "b", 1)).toEqual([4, undefined]);
  expect(await offer(3, "b", 2)).toEqual([3, 2]);
  const version = latest(t.server.store.get(ID)!);
  expect(thumbUrl(version)).not.toBe(before);
  const shown = await fetch(new URL(thumbUrl(version), t.server.url));
  expect((await shown.text()).slice(-1)).toBe("b");
  expect(latest((await restarted()).get(ID)!)).toMatchObject({ thumbStep: 3, thumbRevision: 2 });
  expect(await offer(3, "c", 2)).toEqual([3, 2]);
});

test("a question is of the scene after its edits, and is put again when one comes", async () => {
  const p = await page();
  const answer = (ref: string, more: object) => {
    const report = { step: 4, width: 9, height: 9, notes: [], problems: [], ...more };
    p.say({ type: "answer", ref, report, bytes: 1 });
    p.bytes(Buffer.from("x"));
  };
  let shot = agent.shot(scene);
  const first = await p.next("ask");
  expect(first).not.toHaveProperty("revision");
  await agent.editStep(scene, 1);
  p.say({ type: "answer", ref: first.ref, error: "The scene has been edited." });
  const second = await p.next("ask");
  expect(second).toMatchObject({ step: 3, revision: 1 });
  answer(second.ref, { revision: 1, step: 3 });
  expect((await shot).report.step).toBe(3);

  // a page that does not know of edits, or of times in a step, draws something else
  for (const options of [{}, { at: 0.5 }]) {
    shot = agent.shot(scene, options);
    answer((await p.next("ask")).ref, "at" in options ? { revision: 1 } : {});
    await expect(shot).rejects.toThrow("older than the viewer");
  }
});
