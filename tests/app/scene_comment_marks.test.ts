import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { expect, test } from "vitest";

import type { Vec3 } from "../../src/shared/scene";
import {
  button,
  clickOn,
  comment,
  errorsOf,
  form,
  fromTop,
  listen,
  sceneCli,
  useCli,
} from "./comment_bench";
import {
  client,
  name,
  open,
  picture,
  rest,
  run,
  seek,
  stage,
  tell,
  useBench,
  view,
  withScene,
  work,
} from "./scene_bench";

// what becomes of a comment once it is sent: its mark, its place in the details, and the picture
// that an agent gets of what the person saw

useBench();
useCli();

const mark = (page: Page, number: number) =>
  page.locator(`artifact-viewer-x [data-mark="${number}"]`);
const card = (page: Page) => page.locator("artifact-viewer-x .said");
const listed = (page: Page, number: number) =>
  page.locator(`artifact-details-x [data-comment="${number}"]`);
const whereIs = (page: Page, node: string, point: Vec3) =>
  withScene(page, (scene, at) => scene.whereIs(at), { node, point }) as Promise<{
    x: number;
    y: number;
  }>;

/** Sends what is written in the form that a click has opened. */
async function send(page: Page, words: string) {
  await page.keyboard.type(words);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => comment(page, "on")).toBe(false);
}

/** Where the tip of a mark's tail is on the stage. */
async function tipOf(page: Page, number: number) {
  const [box, room] = [(await mark(page, number).boundingBox())!, await stage(page).boundingBox()];
  return { x: box.x - room!.x + 6, y: box.y - room!.y + 26 };
}

async function drag(page: Page, by: number) {
  const box = (await stage(page).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 60 + by, box.y + 60, { steps: 4 });
  await page.mouse.up();
}

test("a comment has a mark at its place on its step, which shows its text", async () => {
  await tell(fromTop, { nodes: { "m/Box": { position: [1, 1, 0] } } });
  const { page, errors } = await open();
  await rest(page, 2);
  await seek(page, 1);
  await rest(page, 1);
  await button(page).click();
  const at = await clickOn(page, "m/Decal", [-0.3, 0, 0.25]);
  await send(page, "Is this meant\nto be here?".replace("\n", " "));
  await expect.poll(() => mark(page, 1).count()).toBe(1);
  const tip = await tipOf(page, 1);
  expect(Math.hypot(tip.x - at.x, tip.y - at.y)).toBeLessThan(2);

  // a second one on the same spot stands beside the first
  await button(page).click();
  await clickOn(page, "m/Decal", [-0.3, 0, 0.25]);
  await send(page, "And this?");
  await expect.poll(() => mark(page, 2).count()).toBe(1);
  expect((await tipOf(page, 2)).x - tip.x).toBeGreaterThan(27);

  await mark(page, 1).click();
  await expect.poll(() => card(page).isVisible()).toBe(true);
  expect(await card(page).textContent()).toContain("Is this meant to be here?");
  expect(await card(page).textContent()).toContain("Waiting for the agent");
  // the wheel zooms as if the mark were not there, and the mark stays on its place
  await mark(page, 1).hover();
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await view(page, "zoom")) as number).toBeGreaterThan(1.1);
  const now = await whereIs(page, "m/Decal", [-0.3, 0, 0.25]);
  const moved = await tipOf(page, 1);
  expect(Math.hypot(moved.x - now.x, moved.y - now.y)).toBeLessThan(2);

  await page.keyboard.press("Escape");
  await expect.poll(() => card(page).isVisible()).toBe(false);
  await mark(page, 2).click();
  await expect.poll(() => card(page).textContent()).toContain("And this?");
  await stage(page).click({ position: { x: 20, y: 20 } });
  await expect.poll(() => card(page).isVisible()).toBe(false);

  await seek(page, 2);
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(0);
  await errorsOf(page, errors);
});

test("the details list the comments, and a click goes to where one was written", async () => {
  const { scene } = await tell(
    { ...fromTop, notes: { gap: { at: { node: "m/Box#2" }, text: "This box floats" } } },
    { notes: { gap: null } }
  );
  const { page, errors } = await open();
  await rest(page, 2);
  await seek(page, 1);
  await rest(page, 1);
  const hide = (hidden: boolean) =>
    page.locator("[data-mark], .hint").evaluateAll((all, off) => {
      all.forEach((one) => ((one as HTMLElement).style.visibility = off ? "hidden" : ""));
    }, hidden);
  await drag(page, 90);
  await page.mouse.wheel(0, -120);
  await rest(page, 1);
  await button(page).click();
  await clickOn(page, "m/Decal", [0, 0, 0]);
  await send(page, "Look at this");
  await rest(page, 1);
  const seen = await withScene(page, (scene) => scene.seen, 0);
  await hide(true);
  const before = await picture(page);
  await hide(false);
  // a reply stands at its note, and a comment on the view in the corner
  await button(page).click();
  const note = await withScene(page, (scene) => scene.noteAt("gap"), 0);
  await stage(page).click({ position: { x: note.x + note.width / 2, y: note.y + 8 } });
  await send(page, "It should");
  await expect.poll(() => mark(page, 2).count()).toBe(1);
  expect((await tipOf(page, 2)).x).toBeCloseTo(note.x + note.width - 6, 0);

  await expect.poll(() => listed(page, 1).textContent()).toContain("Waiting for the agent");
  const { then } = await listen("--wait", "0");
  await expect.poll(() => listed(page, 1).textContent()).toContain("Delivered");
  expect(then).toContain("--after 2");
  await listen("--wait", "0", "--after", "1");
  await expect.poll(() => listed(page, 1).textContent()).toContain("Read");
  expect(await listed(page, 2).textContent()).toContain("Delivered");

  // a second version opens by itself, and the list goes on being the whole scene's
  await client.newScene({ name, title: name });
  await client.addStep({ name: scene.name, version: 2 }, { title: "Anew" });
  await expect.poll(() => view(page, "version"), { timeout: 8000 }).toBe(2);
  await rest(page, 1);
  await expect.poll(() => listed(page, 1).textContent()).toContain("Step 1 of version 1");
  await listed(page, 1).click();
  await expect.poll(() => view(page, "version")).toBe(1);
  await rest(page, 1);
  expect(await withScene(page, (scene) => scene.seen, 0)).toEqual(seen);
  expect(await card(page).textContent()).toContain("Look at this");
  await page.keyboard.press("Escape");
  await run(page, "scene.read_comment(comment=0)");
  await expect.poll(() => card(page).isVisible()).toBe(false);
  // the marks aside, it is the same picture
  await hide(true);
  const plain = await picture(page);
  await hide(false);
  expect(plain.equals(before)).toBe(true);

  // from another step and camera of the same version, too
  await run(page, "scene.agent_camera()");
  await seek(page, 2);
  await rest(page, 2);
  await listed(page, 1).click();
  await rest(page, 1);
  await run(page, "scene.read_comment(comment=0)");
  await expect.poll(() => card(page).isVisible()).toBe(false);
  await hide(true);
  expect((await picture(page)).equals(plain)).toBe(true);
  await errorsOf(page, errors);
});

test("an agent gets a picture of what the person saw, with the place marked", async () => {
  const { scene } = await tell(fromTop, { nodes: { "m/Decal": null } });
  const { page, errors } = await open();
  await rest(page, 2);
  await seek(page, 1);
  await rest(page, 1);
  await drag(page, 120);
  await page.mouse.wheel(0, -240);
  await rest(page, 1);
  await button(page).click();
  const at = await clickOn(page, "m/Decal", [0.2, 0, 0.1]);
  await send(page, "Here");
  const size = await stage(page).evaluate((e) => [e.clientWidth, e.clientHeight]);
  await seek(page, 2);
  await rest(page, 2);
  const before = await picture(page);

  const file = join(work.dir, "seen.png");
  const report = await sceneCli("shot", `${name}@1`, "--comment", "1", "-o", file);
  expect(report).toMatchObject({
    step    : 1,
    comment : 1,
    width   : size[0],
    height  : size[1],
    problems: [],
  });
  // the ring is where the click was
  const ringAt = async (png: Buffer) =>
    page.evaluate(async (data) => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob()
      );
      const g = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      g.drawImage(image, 0, 0);
      const { data: pixels } = g.getImageData(0, 0, image.width, image.height);
      let [x, y, count] = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        // the light theme's mark, #0b5c70
        if (pixels[i] === 0x0b && pixels[i + 1] === 0x5c && pixels[i + 2] === 0x70) {
          [x, y, count] = [
            x + ((i / 4) % image.width),
            y + Math.floor(i / 4 / image.width),
            count + 1,
          ];
        }
      }
      return { x: x / count, y: y / count, count };
    }, png.toString("base64"));
  const ring = await ringAt(await readFile(file));
  expect(ring.count).toBeGreaterThan(40);
  expect(Math.hypot(ring.x - at.x, ring.y - at.y)).toBeLessThan(2);

  // in half the size the ring is in the same place, and the person's own view has not moved
  const [width, height] = size.map((side) => Math.round(side / 2));
  const small = await client.shot(scene, { comment: 1, width, height });
  const smallRing = await ringAt(small.png);
  expect(Math.hypot(smallRing.x - at.x / 2, smallRing.y - at.y / 2)).toBeLessThan(2);
  expect((await picture(page)).equals(before)).toBe(true);
  await errorsOf(page, errors);
});

test("on a phone a comment in the details puts them away and shows its text at the bottom", async () => {
  await tell(fromTop);
  const phone = { viewport: { width: 375, height: 700 }, hasTouch: true };
  const { page, errors } = await open("?mobile=1", phone);
  await rest(page, 1);
  await button(page).tap();
  await stage(page).tap({ position: await whereIs(page, "m/Decal", [0, 0, 0]) });
  await send(page, "Too small?");
  await expect.poll(() => form(page).isVisible()).toBe(false);
  await run(page, "phone.details()");
  await expect.poll(() => listed(page, 1).isVisible()).toBe(true);
  await listed(page, 1).tap();
  await expect.poll(() => card(page).isVisible()).toBe(true);
  await expect.poll(() => listed(page, 1).isVisible()).toBe(false);
  const [box, room] = [(await card(page).boundingBox())!, (await stage(page).boundingBox())!];
  expect([box.x, box.width]).toEqual([room.x, room.width]);
  expect(box.y + box.height).toBeCloseTo(room.y + room.height, 0);
  await mark(page, 1).tap();
  await expect.poll(() => card(page).isVisible()).toBe(false);
  await errorsOf(page, errors);
});
