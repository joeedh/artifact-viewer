import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { startServer } from "../../src/server/server";
import type { NewComment } from "../../src/shared/scene_comment";
import { RawClient, testServer } from "./helpers";

// what the person says about a scene goes to the server, and from there to the agent that listens

let t: Awaited<ReturnType<typeof testServer>>;
let a: RawClient;
let page: RawClient;
beforeEach(async () => {
  t = await testServer();
  a = await agent();
  a.say({ type: "scene-new", ref: "n", name: "gears" });
  await a.next("scene");
  a.say({ type: "scene-step", ref: "s", name: "gears", version: 1, step: { title: "One" } });
  await a.next("stepped");
  page = await viewer();
});
afterEach(() => t.stop());

const ID = "demo/s/gears";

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

const view = {
  target  : [0, 0, 0],
  yaw     : 0.5,
  pitch   : 0.2,
  distance: 4,
  fov     : 32,
  size    : [800, 600],
  zoom    : 1,
  pan     : [0, 0],
} satisfies NewComment["view"];

const comment = (text: string, more: Partial<NewComment> = {}): NewComment => ({
  version: 1,
  step   : 1,
  text,
  view,
  ...more,
});

let keys = 0;
async function write(what: unknown, key = `key-${++keys}-000000`, client = page) {
  client.say({ type: "comment", ref: key, id: ID, key, comment: what });
  return client.next("commented");
}

function listen(client: RawClient, more: Record<string, unknown> = {}) {
  client.say({ type: "scene-listen", ref: "l", name: "gears", ...more });
}

const texts = (heard: { comments: { text: string; again?: true }[] }) =>
  heard.comments.map((c) => (c.again ? `${c.text} (again)` : c.text));

/** Has the server do everything it was sent before this. */
async function settled(client: RawClient) {
  client.say({ type: "nothing" });
  await client.next("error");
}

test("an agent hears what was said before, during and after it listens", async () => {
  const at = { node: "bracket/Plate", point: [1, 2, 3] as [number, number, number] };
  const first = comment("Why?", { at, hit: { face: 8, values: { stress: 2.5 } } });
  expect(await write(first)).toMatchObject({ number: 1 });
  listen(a);
  const { comments } = await a.next("heard");
  expect(comments).toEqual([
    {
      number : 1,
      version: 1,
      step   : 1,
      text   : "Why?",
      at,
      hit : first.hit,
      from: "this-computer",
      time: expect.any(Number) as number,
    },
  ]);

  listen(a, { after: 1 });
  await settled(a);
  expect(a.messages).toEqual([]);
  await write(comment("And here?"));
  expect(texts(await a.next("heard"))).toEqual(["And here?"]);

  // nobody listens now, so these wait
  await write(comment("Three", { note: "gap" }));
  await write(comment("Four"));
  listen(a, { after: 2 });
  expect(texts(await a.next("heard"))).toEqual(["Three", "Four"]);
});

test("a comment comes again until the agent says it has read it", async () => {
  await write(comment("One"));
  listen(a);
  expect(texts(await a.next("heard"))).toEqual(["One"]);
  // it went before it could say that this was printed, so it is still new
  const b = await agent();
  listen(b);
  expect(texts(await b.next("heard"))).toEqual(["One"]);
  b.say({ type: "scene-delivered", name: "gears", to: 1 });
  await write(comment("Two"));
  listen(b);
  expect(texts(await b.next("heard"))).toEqual(["One (again)", "Two"]);
  listen(b, { after: 1 });
  expect(texts(await b.next("heard"))).toEqual(["Two"]);
  // and without a number it goes by the highest it was told
  listen(b);
  expect(texts(await b.next("heard"))).toEqual(["Two"]);
});

test("the same key again adds nothing", async () => {
  const [one, two] = [
    await write(comment("One"), "same-key"),
    await write(comment("One"), "same-key"),
  ];
  expect([one.number, two.number]).toEqual([1, 1]);
  listen(a);
  expect(texts(await a.next("heard"))).toEqual(["One"]);
});

test("a wait ends with its time, and with 0 at once", async () => {
  listen(a, { wait: 0 });
  expect(texts(await a.next("heard"))).toEqual([]);
  const start = Date.now();
  listen(a, { wait: 0.3 });
  expect(texts(await a.next("heard"))).toEqual([]);
  expect(Date.now() - start).toBeGreaterThan(250);
});

test("a second listener ends the first, but one that only looks does not", async () => {
  const b = await agent();
  listen(a);
  await settled(a);
  listen(b, { wait: 0 });
  await b.next("heard");
  await settled(a);
  expect(a.messages).toEqual([]);
  listen(b);
  expect(await a.next("error")).toMatchObject({ ref: "l", code: "conflict" });
  await write(comment("For the second"));
  expect(texts(await b.next("heard"))).toEqual(["For the second"]);
  expect(a.messages).toEqual([]);
});

test("a comment on version 1 is heard after version 2 has begun", async () => {
  a.say({ type: "scene-new", ref: "n", name: "gears" });
  await a.next("scene");
  listen(a);
  await write(comment("About the first"));
  expect((await a.next("heard")).comments).toMatchObject([{ version: 1, number: 1 }]);
  a.say({ type: "scene-step", ref: "s", name: "gears", version: 2, step: { title: "One" } });
  await a.next("stepped");
  await write(comment("About the second", { version: 2 }));
  listen(a, { after: 1 });
  expect((await a.next("heard")).comments).toMatchObject([{ version: 2, number: 2 }]);
});

test("a page with the scene open sees the comments and what becomes of them", async () => {
  await write(comment("Before"));
  const [open, other] = [await viewer(), await viewer()];
  open.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  expect(await open.next("comments")).toMatchObject({
    id       : ID,
    comments : [{ number: 1, text: "Before", view }],
    delivered: 0,
    read     : 0,
    listening: false,
  });
  // reading a scene once is no opening of it
  other.say({ type: "scene-open", id: ID, version: 1, from: 1, once: true });
  await other.next("scene-log");

  listen(a, { after: 1 });
  expect(await open.next("comment-state")).toMatchObject({ read: 1, delivered: 1 });
  expect(await open.next("comment-state")).toMatchObject({ listening: true });
  await write(comment("After"));
  expect((await open.next("comment-added")).comment).toMatchObject({ number: 2, view });
  expect(await open.next("comment-state")).toMatchObject({ listening: false, delivered: 1 });
  await a.next("heard");
  a.say({ type: "scene-delivered", name: "gears", to: 2 });
  expect(await open.next("comment-state")).toMatchObject({ delivered: 2, read: 1 });
  // an agent that goes is no longer listening
  listen(a, { after: 2 });
  await open.next("comment-state");
  expect(await open.next("comment-state")).toMatchObject({ listening: true });
  a.close();
  expect(await open.next("comment-state")).toMatchObject({ listening: false });
  await settled(other);
  expect(other.messages).toEqual([]);
});

test("everything is there after a restart, and the scene is no newer for it", async () => {
  const before = t.server.store.get(ID)!.versions[0].time;
  await write(comment("One"), "key-of-one");
  await write(comment("Two"));
  listen(a, { after: 1 });
  await a.next("heard");
  a.say({ type: "scene-delivered", name: "gears", to: 2 });
  await settled(a);
  await t.server.close();

  t.server = await startServer({ root: t.root, webDir: t.root, port: 0 });
  expect(t.server.store.get(ID)!.versions).toHaveLength(1);
  expect(t.server.store.get(ID)!.versions[0].time).toBe(before);
  a = await agent();
  listen(a);
  expect(texts(await a.next("heard"))).toEqual(["Two (again)"]);
  page = await viewer();
  expect(await write(comment("One"), "key-of-one")).toMatchObject({ number: 1 });
  expect(await write(comment("Three"))).toMatchObject({ number: 3 });
});

test("says why a comment or a wait is refused", async () => {
  const send = async (client: RawClient, message: Record<string, unknown>) => {
    client.say({ ref: "x", ...message });
    return client.next("error");
  };
  const say = (what: unknown, more = {}) =>
    send(page, { type: "comment", id: ID, key: "a-good-key", comment: what, ...more });
  for (const [answer, code, reason] of [
    [await say(comment(" ")), "bad-message", "text must be text of 1 to 2000"],
    [await say(comment("Hi", { step: 2 })), "not-found", "version 1 with a step 2"],
    [await say(comment("Hi", { version: 9 })), "not-found", "version 9"],
    [await say(comment("Hi"), { key: "short" }), "bad-message", '"key"'],
    [await say(comment("Hi"), { id: "demo/s/none" }), "not-found", "no scene demo/s/none"],
    [
      await send(a, { type: "comment", id: ID, key: "a-good-key", comment: comment("Hi") }),
      "not-allowed",
      "Only a viewer",
    ],
    [await send(a, { type: "scene-listen", name: "none" }), "not-found", "no scene"],
    [await send(a, { type: "scene-listen", name: "gears", after: 1 }), "not-found", "none yet"],
    [await send(a, { type: "scene-listen", name: "gears", after: -1 }), "bad-message", "after"],
    [await send(a, { type: "scene-listen", name: "gears", wait: 1e12 }), "bad-message", "wait"],
  ] as const) {
    expect(answer).toMatchObject({ ref: "x", code, message: expect.stringContaining(reason) });
  }
  // wide text and the longest there may be still fit
  expect(await write(comment("€".repeat(2000)))).toMatchObject({ number: 1 });
});

test("a scene opens though its comments cannot be read", async () => {
  await writeFile(join(t.root, "artifacts/demo/s/gears/comments.jsonl"), 'broken\n{"read":0}\n');
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  page.say({ type: "scene-open", id: ID, version: 1, from: 1 });
  expect((await page.next("scene-log")).steps).toHaveLength(1);
  a.say({ type: "scene-step", ref: "s", name: "gears", version: 1, step: { title: "Two" } });
  expect((await page.next("scene-step")).index).toBe(2);
  expect(errors).toHaveBeenCalled();
  errors.mockRestore();
});

test("a line that a crash cut short is dropped", async () => {
  await write(comment("One"));
  await t.server.close();
  const path = join(t.root, "artifacts/demo/s/gears/comments.jsonl");
  await appendFile(path, '{"key":"cut');
  t.server = await startServer({ root: t.root, webDir: t.root, port: 0 });
  page = await viewer();
  expect(await write(comment("Two"))).toMatchObject({ number: 2 });
  expect((await readFile(path, "utf8")).trim().split("\n")).toHaveLength(2);
});
