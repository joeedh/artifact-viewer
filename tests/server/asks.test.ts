import { afterEach, beforeEach, expect, test } from "vitest";

import { ViewerClient } from "../../src/client/client";
import type { Shell } from "../../src/shared/protocol";
import type { ShotReport } from "../../src/shared/scene_report";
import { RawClient, testServer } from "./helpers";

// an agent's question about a scene goes to a page, and the page's answer comes back

let t: Awaited<ReturnType<typeof testServer>>;
let agent: ViewerClient;
beforeEach(async () => {
  t = await testServer({ askPatience: { next: 300, all: 1200 } });
  agent = await ViewerClient.connect(`ws://127.0.0.1:${t.server.port}/ws`, {
    project: "Demo",
    session: { label: "S" },
  });
  await agent.newScene({ name: "gears" });
});
afterEach(async () => {
  agent.close();
  await t.stop();
});

const scene = { name: "gears", version: 1 };

async function page(shell?: Shell, visible = true) {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "viewer", shell, visible });
  await client.next("snapshot");
  return client;
}

const report = (step: number): ShotReport => ({
  step,
  width   : 1280,
  height  : 800,
  notes   : [],
  problems: [],
});

test("a picture larger than one message comes back whole", async () => {
  await agent.addStep(scene, { title: "One" });
  await agent.addStep(scene, { title: "Two" });
  const p = await page("desktop");
  const shot = agent.shot(scene, { notes: false });
  const { ref, ...asked } = await p.next("ask");
  expect(asked).toEqual({
    type   : "ask",
    id     : "demo/s/gears",
    version: 1,
    what   : "shot",
    step   : 2,
    width  : 1280,
    height : 800,
    notes  : false,
  });
  // larger than one message may be
  const picture = Buffer.alloc(17 * 1024 * 1024, 7);
  picture[picture.length - 1] = 9;
  p.say({ type: "answer", ref, report: report(2), bytes: picture.length });
  for (let at = 0; at < picture.length; at += 1 << 20) {
    p.bytes(picture.subarray(at, at + (1 << 20)));
  }
  const { png, report: got } = await shot;
  expect(got).toEqual(report(2));
  expect(png.equals(picture)).toBe(true);
  // and the connection is good for more
  expect(await agent.addStep(scene, { title: "Three" })).toBe(3);
});

test("a shot of a comment has its step and its view, and names no other version's", async () => {
  await agent.addStep(scene, { title: "One" });
  await agent.addStep(scene, { title: "Two" });
  const p = await page("desktop");
  const view = {
    target  : [0, 0, 0],
    yaw     : 0,
    pitch   : 0,
    distance: 4,
    fov     : 32,
    size    : [6000, 3000.4],
    zoom    : 1,
    pan     : [0, 0],
  };
  const comment = { version: 1, step: 1, text: "Here", view };
  p.say({ type: "comment", ref: "c", id: "demo/s/gears", key: "comment-one", comment });
  await p.next("commented");

  const shot = agent.shot(scene, { comment: 1 });
  const asked = await p.next("ask");
  // no side is larger than a picture may have
  expect(asked).toMatchObject({ step: 1, width: 4096, height: 2048, comment: { number: 1, view } });
  p.say({ type: "answer", ref: asked.ref, report: { ...report(1), comment: 1 }, bytes: 1 });
  p.bytes(Buffer.alloc(1));
  expect((await shot).report.comment).toBe(1);

  // an older page draws the scene as if there were no comment
  const old = agent.shot(scene, { comment: 1, width: 300, height: 200 });
  const { ref, width } = await p.next("ask");
  expect(width).toBe(300);
  p.say({ type: "answer", ref, report: report(1), bytes: 1 });
  p.bytes(Buffer.alloc(1));
  await expect(old).rejects.toThrow("too old");

  await expect(agent.shot(scene, { comment: 2 })).rejects.toThrow("no comment 2");
  await expect(agent.shot(scene, { comment: 0 })).rejects.toThrow("no comment 0");
  await expect(agent.shot(scene, { comment: 1, step: 2 })).rejects.toThrow('not with "step"');
  await agent.newScene({ name: "gears" });
  const next = { name: "gears", version: 2 };
  await agent.addStep(next, { title: "Anew" });
  await expect(agent.shot(next, { comment: 1 })).rejects.toThrow("about version 1");
});

test("says at once why there is no answer", async () => {
  await expect(agent.shot(scene)).rejects.toThrow("no steps yet");
  await agent.addStep(scene, { title: "One" });
  await expect(agent.shot(scene, { step: 2 })).rejects.toThrow("There is no step 2");
  await expect(agent.shot(scene, { width: 5000 })).rejects.toThrow("from 16 to 4096");
  await expect(agent.inspect({ name: "none", version: 1 })).rejects.toThrow("There is no scene");
  await expect(agent.shot(scene)).rejects.toThrow("Ask the user to open one");
  // an older page has no way to answer
  await page();
  await expect(agent.shot(scene)).rejects.toThrow("Ask the user to open one");
  const p = await page("desktop");
  const shot = agent.shot(scene);
  p.say({ type: "answer", ref: (await p.next("ask")).ref, error: "No WebGL here." });
  await expect(shot).rejects.toThrow("No WebGL here.");
});

test("asks what is in view first, then the next page, and takes the first answer", async () => {
  await agent.addStep(scene, { title: "One" });
  const [phone, hidden, shown] = [
    await page("phone"),
    await page("desktop", false),
    await page("electron", false),
  ];
  shown.say({ type: "visible", visible: true });
  const answer = agent.inspect(scene);
  const first = await shown.next("ask");
  expect(hidden.messages.concat(phone.messages)).toEqual([]);
  // the first says nothing, so the second is asked too, and then the first answers after all
  const second = await hidden.next("ask");
  shown.say({ type: "answer", ref: first.ref, report: { step: 1 } });
  expect(await answer).toEqual({ step: 1 });
  hidden.say({ type: "answer", ref: second.ref, report: { step: 9 } });

  // a page that closes is passed over without waiting
  const again = agent.inspect(scene);
  await shown.next("ask");
  shown.close();
  const { ref } = await hidden.next("ask", 250);
  // another page's answer to it does not count
  phone.say({ type: "answer", ref, report: { step: 7 } });
  await new Promise((done) => setTimeout(done, 50));
  hidden.say({ type: "answer", ref, report: { step: 2 } });
  expect(await again).toEqual({ step: 2 });
});

test("gives up in the end, while the agent goes on working", async () => {
  await agent.addStep(scene, { title: "One" });
  const p = await page("desktop");
  const refused = expect(agent.shot(scene)).rejects.toThrow("answered in time");
  const { ref } = await p.next("ask");
  expect(await agent.addStep(scene, { title: "Two" })).toBe(2);
  await refused;
  // the picture comes too late, and must not be taken for an upload
  p.say({ type: "answer", ref, report: report(1), bytes: 3 });
  p.bytes(Buffer.from("png"));
  const next = agent.inspect(scene);
  p.say({ type: "answer", ref: (await p.next("ask")).ref, report: { step: 2 } });
  expect(await next).toEqual({ step: 2 });
});

test("a scene read once does not take the place of the one that is open", async () => {
  await agent.addStep(scene, { title: "One" });
  await agent.newScene({ name: "other" });
  const p = await page("desktop");
  p.say({ type: "scene-open", id: "demo/s/gears", version: 1, from: 1 });
  await p.next("scene-log");
  p.say({ type: "scene-open", id: "demo/s/other", version: 1, from: 1, once: true });
  expect(await p.next("scene-log")).toMatchObject({ id: "demo/s/other", total: 0 });
  await agent.addStep({ name: "other", version: 1 }, { title: "Not sent" });
  await agent.addStep(scene, { title: "Two" });
  expect(await p.next("scene-step")).toMatchObject({ id: "demo/s/gears", index: 2 });
});
