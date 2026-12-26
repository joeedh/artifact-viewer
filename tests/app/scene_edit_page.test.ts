import type { Page } from "playwright-core";
import { expect, test } from "vitest";

import { latest, type VersionInfo } from "../../src/shared/protocol";
import type { SceneStep } from "../../src/shared/scene";
import { about, clickOn, errorsOf, form, fromTop, text } from "./comment_bench";
import {
  client,
  name,
  open,
  picture,
  redIn,
  rest,
  run,
  seek,
  t,
  tell,
  useBench,
  view,
  withScene,
} from "./scene_bench";

// steps that an agent changes while a person looks at them

useBench();

const paint = (color: string, more: SceneStep = {}): SceneStep => ({
  title: color,
  nodes: { "m/Box": { material: { color, unlit: true } } },
  ...more,
});
const RED = "#ff0000";
const BLUE = "#0000ff";

/** Whether the box is red. The yellow of the sample counts as a little red too. */
const isRed = async (page: Page, png?: Buffer) =>
  (await redIn(page, png ?? (await picture(page)))) > 3000;
/** The most that two pictures differ in any pixel, of 255. Chromium draws the form's corners a little differently each time. */
const apart = (page: Page, ...pngs: [Buffer, Buffer]) =>
  page.evaluate(
    async (all) => {
      const [a, b] = await Promise.all(
        all.map(async (data) => {
          const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
          const image = await createImageBitmap(blob);
          const { width, height } = image;
          const context = new OffscreenCanvas(width, height).getContext("2d")!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, width, height).data;
        })
      );
      return a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);
    },
    pngs.map((png) => png.toString("base64"))
  );
const title = (page: Page) => withScene(page, (scene) => scene.title, 0);
const steps = (page: Page) => view(page, "steps");
const mark = (page: Page, n: number) => page.locator(`artifact-viewer-x .mark[data-mark="${n}"]`);

test("a step that is replaced or removed changes on the screen, and in pictures", async () => {
  const { scene } = await tell({ ...fromTop, title: "All" }, paint(BLUE), {
    title: "Moved",
    nodes: { "m/Box": { position: [-1, 0.4, 0] } },
  });
  const { page, errors } = await open();
  await rest(page, 3);
  expect(await isRed(page)).toBe(false);
  await client.editStep(scene, 2, paint(RED));
  await expect.poll(() => isRed(page), { timeout: 10_000 }).toBe(true);
  await rest(page, 3);
  expect(await view(page, "live")).toBe(true);
  expect((await client.shot(scene)).report.step).toBe(3);

  // someone who looks at a step before the change is left alone
  await seek(page, 1);
  await rest(page, 1);
  const first = await picture(page);
  await client.editStep(scene, 2);
  await expect.poll(() => steps(page)).toBe(2);
  await page.waitForTimeout(300);
  expect((await picture(page)).equals(first)).toBe(true);
  expect(await view(page, "live")).toBe(false);

  await withScene(page, (s) => s.goLive(), 0);
  await rest(page, 2);
  expect(await isRed(page)).toBe(false);
  await client.addStep(scene, paint(RED));
  await rest(page, 3);
  expect(await isRed(page)).toBe(true);

  // a page that opens now sees the same
  const second = await open();
  await rest(second.page, 3);
  expect((await picture(second.page)).equals(await picture(page))).toBe(true);
  await errorsOf(second.page, second.errors);
  await errorsOf(page, errors);
});

test("a scene that plays goes on playing through an edit", async () => {
  const { scene } = await tell(
    { ...fromTop, title: "All" },
    paint(BLUE, { hold: 4000 }),
    paint(RED)
  );
  const { page, errors } = await open();
  await rest(page, 3);
  await run(page, "scene.play()");
  await expect.poll(() => view(page, "step"), { timeout: 8000 }).toBe(2);
  await client.editStep(scene, 2, paint("#00ff00", { hold: 500 }));
  await expect.poll(() => title(page)).toBe("#00ff00");
  expect(await view(page, "playing")).toBe(true);
  await rest(page, 3);
  await expect.poll(() => view(page, "live")).toBe(true);
  await errorsOf(page, errors);
});

test("an edit waits while a comment is written, and the comment goes with its step", async () => {
  const { scene } = await tell({ ...fromTop, title: "All" }, paint(BLUE), paint(RED));
  const { page, errors } = await open();
  await rest(page, 3);
  await run(page, "scene.comment()");
  await clickOn(page, "m/Decal", [-0.3, 0, 0.25]);
  await text(page).fill("First");
  await expect.poll(() => form(page).getByText("Send", { exact: true }).isEnabled()).toBe(true);
  const before = await picture(page);
  await client.editStep(scene, 2);
  await client.editStep(scene, 2, paint("#00ff00"));
  await page.waitForTimeout(1200);
  expect(await steps(page)).toBe(3);
  expect(await apart(page, before, await picture(page))).toBeLessThan(5);
  expect(await about(page)).toBe("m/Decal, step 3");

  // an agent gets the scene as it is now all the same
  const { png, report } = await client.shot(scene, { width: 500, height: 560 });
  expect(report.step).toBe(2);
  expect(await isRed(page, png)).toBe(false);
  expect(await apart(page, before, await picture(page))).toBeLessThan(5);

  await page.keyboard.press("Control+Enter");
  await form(page).waitFor({ state: "hidden" });
  await rest(page, 2);
  expect(await isRed(page)).toBe(false);
  const heard = await client.listen(name, { wait: 0 });
  expect(heard).toMatchObject([{ number: 1, step: 2, changed: true, text: "First" }]);
  await expect.poll(() => mark(page, 1).count()).toBe(1);
  const details = page.locator("artifact-details-x .comment .about");
  await expect.poll(() => details.textContent()).toContain("Step 2, changed since");
  await mark(page, 1).click();
  await expect
    .poll(() => page.locator("artifact-viewer-x .said .fate").textContent())
    .toContain("The scene has changed since");
  const shot = await client.shot(scene, { comment: 1 });
  expect(shot.report.problems).toEqual([
    "The scene has been changed since this comment was written, so the person saw something else.",
  ]);
  await errorsOf(page, errors);
});

test("a draft that is brought back after an edit says so", async () => {
  const { scene } = await tell({ ...fromTop, title: "All" }, paint(BLUE), paint(RED));
  const { page, errors } = await open();
  await rest(page, 3);
  await run(page, "scene.comment()");
  await clickOn(page, "m/Decal", [-0.3, 0, 0.25]);
  await text(page).fill("Kept");
  const ring = page.locator("artifact-viewer-x .spot");
  await expect.poll(() => ring.isVisible()).toBe(true);
  await page.keyboard.press("Escape");
  await client.editStep(scene, 2);
  await expect.poll(() => steps(page)).toBe(2);
  await rest(page, 2);
  await run(page, "scene.comment()");
  await form(page).waitFor();
  await expect.poll(() => text(page).inputValue()).toBe("Kept");
  expect(await form(page).textContent()).toContain("The agent has changed the scene since");
  expect(await ring.isVisible()).toBe(false);
  await page.keyboard.press("Control+Enter");
  await form(page).waitFor({ state: "hidden" });
  expect(await client.listen(name, { wait: 0 })).toMatchObject([{ step: 2, changed: true }]);
  await errorsOf(page, errors);
});

test("the library gets a new thumbnail after an edit", async () => {
  const { scene } = await tell({ ...fromTop, title: "All" }, paint(BLUE));
  const { page, errors } = await open();
  await rest(page, 2);
  const version = (): VersionInfo => latest(t.server.store.get(`demo/s1/${name}`)!);
  await expect.poll(() => version().thumbStep, { timeout: 12_000 }).toBe(2);
  const img = page.locator(`artifact-library-x [aria-selected="true"] img`);
  const src = () => img.getAttribute("src");
  await expect.poll(src).toContain("step=2");
  await client.editStep(scene, 2, paint(RED));
  await expect.poll(() => version().thumbRevision, { timeout: 12_000 }).toBe(1);
  await expect.poll(src).toContain("step=2&revision=1");
  await errorsOf(page, errors);
});
