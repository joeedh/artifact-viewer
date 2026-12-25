import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { makeBundle } from "../../src/client/bundle";
import { ViewerClient } from "../../src/client/client";
import type { SceneStep } from "../../src/shared/scene";
import { tempDir, testServer } from "../server/helpers";
import { sampleGltf } from "./scene_sample";

// scenes in a real browser: what is drawn, and who moves the camera and the timeline

let browser: Browser;
let t: Awaited<ReturnType<typeof testServer>>;
let work: Awaited<ReturnType<typeof tempDir>>;
let client: ViewerClient;
let scenes = 0;

beforeAll(async () => {
  await promisify(execFile)(process.execPath, ["buildtools/build.mjs", "--only=web"]);
  [browser, t, work] = await Promise.all([
    chromium.launch({ args: ["--enable-unsafe-swiftshader"] }),
    testServer({ webDir: join(process.cwd(), "dist/web") }),
    tempDir("artifact-scene-"),
  ]);
  await writeFile(join(work.dir, "plate.gltf"), sampleGltf());
  const socket = t.server.url.replace(/^http/, "ws").replace(/\/?$/, "/ws");
  client = await ViewerClient.connect(socket, {
    project: "Demo",
    session: { key: "s1", label: "First" },
  });
});

afterAll(async () => {
  client?.close();
  await browser?.close();
  await t?.stop();
  await work?.remove();
});

let name: string;
beforeEach(() => {
  name = `scene-${++scenes}`;
});

/** Makes a scene whose first step loads the sample as `m`, and adds `steps` after it. */
async function tell(first: SceneStep, ...steps: SceneStep[]) {
  const scene = { name, version: (await client.newScene({ name, title: name })).version };
  const asset = await client.addAsset(scene, await makeBundle(join(work.dir, "plate.gltf")));
  await client.addStep(scene, { ms: 300, ...first, models: { m: { asset } } });
  for (const step of steps) {
    await client.addStep(scene, { ms: 300, ...step });
  }
  return { scene, asset };
}

async function open(query = "", options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, ...options });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${t.server.url}${query}#demo/s1/${name}`);
  return { page, errors };
}

/** Waits until the scene shows `step` and nothing moves. */
async function rest(page: Page, step: number) {
  await page.waitForFunction(
    (n) => {
      const view = (window as any).C?.view;
      return view?.step === n && !view.playing;
    },
    step,
    { timeout: 15_000 }
  );
  await expect
    .poll(
      async () => {
        const before = await picture(page);
        await page.waitForTimeout(80);
        return before.equals(await picture(page)) && !(await facts(page)).includes("Loading");
      },
      { timeout: 15_000, interval: 50 }
    )
    .toBe(true);
}

const stage = (page: Page) => page.locator("artifact-stage-x");
const picture = (page: Page) => stage(page).screenshot();
const facts = async (page: Page) =>
  (await page.locator("artifact-viewer-x .status").textContent()) ?? "";
const view = (page: Page, key: string) =>
  page.evaluate((k) => (window as any).C.view[k], key) as Promise<unknown>;
const run = (page: Page, path: string) =>
  page.evaluate((p) => (window as any).C.api.execTool((window as any).C, p), path);

/** How much red there is in a picture, in whole pixels. The sample has none of its own. */
function redIn(page: Page, png: Buffer) {
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const image = await createImageBitmap(blob);
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let found = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      found += Math.max(0, pixels[i] - Math.max(pixels[i + 1], pixels[i + 2])) / 255;
    }
    return found;
  }, png.toString("base64"));
}

/** Puts the timeline where `step` has come to rest. */
function seek(page: Page, step: number) {
  return page.evaluate((s) => {
    const find = (root: any): any => {
      for (const child of [...(root.shadowRoot ?? root).children]) {
        const found = child.body?.scene ?? find(child);
        if (found) {
          return found;
        }
      }
    };
    const scene = find((window as any).C.state.screen);
    scene.seek(scene.stops[s - 1]);
  }, step);
}

test("a scene opens at its newest step, plays, and shows the same picture on going back", async () => {
  await tell(
    { title: "All of it" },
    { title: "The box", camera: { frame: "m/Box", from: "right" } },
    { title: "Red", nodes: { "m/Box": { material: { color: "#ff0000", unlit: true } } } }
  );
  const { page, errors } = await open();
  await rest(page, 3);
  expect(await redIn(page, await picture(page))).toBeGreaterThan(5000);
  expect(await view(page, "live")).toBe(true);

  await page.keyboard.press(",");
  await rest(page, 2);
  const second = await picture(page);
  expect(await redIn(page, second)).toBeLessThan(10);
  expect(await view(page, "live")).toBe(false);
  await page.keyboard.press(",");
  await rest(page, 1);
  await page.keyboard.press(".");
  await rest(page, 2);
  expect((await picture(page)).equals(second)).toBe(true);
  await expect.poll(() => page.locator("artifact-timeline-x .step").textContent()).toBe("The box");

  // playing from here reaches the end, which is live again
  await page.keyboard.press(" ");
  await rest(page, 3);
  await expect.poll(() => view(page, "live")).toBe(true);
  expect(await redIn(page, await picture(page))).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a turn by hand frees the camera, new steps leave it, and it can be given back", async () => {
  const { scene } = await tell({ camera: { frame: "m", from: "top" } });
  const { page, errors } = await open();
  await rest(page, 1);
  const agents = await picture(page);
  const button = page.locator("artifact-viewer-x button-x", { hasText: "Agent's camera" });
  expect(await button.isVisible()).toBe(false);

  const box = (await stage(page).boundingBox())!;
  const drag = async (dx: number, dy: number) => {
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 300 + dx, box.y + 200 + dy, { steps: 4 });
  };
  // Escape takes the drag back, and with it the freed camera
  await drag(60, -80);
  await expect.poll(() => view(page, "cameraFree")).toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => view(page, "cameraFree")).toBe(false);
  await rest(page, 1);
  expect((await picture(page)).equals(agents)).toBe(true);

  await drag(60, -80);
  await page.mouse.up();
  await page.mouse.wheel(0, -200);
  await rest(page, 1);
  const mine = await picture(page);
  expect(mine.equals(agents)).toBe(false);

  await client.addStep(scene, { ms: 300, camera: { frame: "m/Post", from: "left" } });
  await rest(page, 2);
  expect((await picture(page)).equals(mine)).toBe(true);

  await button.click();
  await expect.poll(() => view(page, "cameraFree")).toBe(false);
  await rest(page, 2);
  const posts = await picture(page);
  expect(posts.equals(mine)).toBe(false);
  expect(await view(page, "zoom")).toBe(1);
  // the same as a page that never moved it
  const { page: other } = await open();
  await rest(other, 2);
  expect((await picture(other)).equals(posts)).toBe(true);
  expect(errors).toEqual([]);
  await other.context().close();
  await page.context().close();
});

test("the timeline can be dragged along, and Escape goes back", async () => {
  await tell({ title: "One" }, { title: "Two" }, { title: "Three" });
  const { page } = await open();
  await rest(page, 3);
  const track = (await page.locator("artifact-timeline-x canvas").boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width - 8, y);
  await page.mouse.down();
  await page.mouse.move(track.x + 8, y, { steps: 5 });
  await expect.poll(() => view(page, "step")).toBe(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => view(page, "step")).toBe(3);
  expect(await view(page, "live")).toBe(true);

  await page.mouse.click(track.x + track.width / 2, y);
  await expect.poll(() => view(page, "step")).toBe(2);
  expect(await view(page, "live")).toBe(false);

  // Space on the button that has just been clicked must not count twice
  await page.locator("artifact-viewer-x button-x", { hasText: "Play" }).click();
  await expect.poll(() => view(page, "playing")).toBe(true);
  await page.keyboard.press(" ");
  await expect.poll(() => view(page, "playing")).toBe(false);
  await page.waitForTimeout(300);
  expect(await view(page, "playing")).toBe(false);
  await page.keyboard.press("l");
  await rest(page, 3);
  expect(await view(page, "live")).toBe(true);
  await page.context().close();
});

test("an overlay covers what it lies on, at every layer and from every side", async () => {
  const mark = { color: "#ff0000", unlit: true };
  const cases = [
    {
      node : "m/Decal",
      other: "m/Weld",
      at   : [-0.8, 0, 0],
      from: [
        [0, 90],
        [30, 35],
        [200, 12],
      ],
    },
    // a line seen from lower than this thins out, as the plan says
    {
      node : "m/Weld",
      other: "m/Decal",
      at   : [0, 0, 0],
      from: [
        [0, 90],
        [30, 35],
        [200, 20],
      ],
    },
  ].flatMap(({ from, ...rest }) =>
    ([1, 2, 3] as const).flatMap((layer) => from.map((side) => ({ ...rest, side, layer })))
  );
  const steps = cases.flatMap(({ node, other, at, side, layer }): SceneStep[] => [
    {
      materials: { "m/Mark": { ...mark, overlay: layer } },
      nodes    : { [node]: null, [other]: { visible: false } },
      camera   : { frame: node, from: side as [number, number] },
    },
    // the same thing lifted clear of the plate, whose top is at 0.1, measures all of it
    {
      materials: { "m/Mark": { ...mark, overlay: false } },
      nodes    : { [node]: { position: [at[0], 0.102, at[2]] } },
    },
  ]);
  await tell({}, ...steps);
  const { page, errors } = await open();
  await rest(page, steps.length + 1);
  for (const [i, { node, side, layer }] of cases.entries()) {
    const shown: number[] = [];
    for (const step of [i * 2 + 2, i * 2 + 3]) {
      await seek(page, step);
      await rest(page, step);
      shown.push(await redIn(page, await picture(page)));
    }
    const [overlaid, lifted] = shown;
    const which = `${node} at layer ${layer} from ${side}`;
    expect(lifted, which).toBeGreaterThan(100);
    expect(overlaid / lifted, which).toBeGreaterThan(0.95);
  }
  expect(errors).toEqual([]);
  await page.context().close();
}, 180_000);

test("an overlay stays hidden behind what is in front of it", async () => {
  await tell({
    camera   : { frame: "m", from: "bottom" },
    materials: { "m/Mark": { color: "#ff0000", unlit: true, overlay: 3 } },
  });
  const { page } = await open();
  await rest(page, 1);
  expect(await redIn(page, await picture(page))).toBe(0);
  await page.context().close();
});

test("says what a step asks for that is not there", async () => {
  await tell({ nodes: { "m/Nothing": { visible: false }, "m/Post:1": { visible: false } } });
  const { page } = await open();
  await rest(page, 1);
  await expect.poll(() => facts(page)).toContain('There is nothing at "m/Nothing".');
  expect(await facts(page)).not.toContain("more");
  await page.context().close();
});

test("a grown scene gets a new picture in the library", async () => {
  await tell({ title: "One" }, { title: "Two" });
  const { page, errors } = await open();
  await rest(page, 2);
  const cell = page.locator("[data-artifact-id]").first().locator("img");
  await expect.poll(() => cell.getAttribute("src"), { timeout: 15_000 }).toMatch(/step=2$/);
  await expect
    .poll(() => cell.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([640, 480]);
  expect(errors).toEqual([]);
  await page.context().close();
}, 30_000);

test("with reduced motion a new step cuts the camera", async () => {
  const { scene } = await tell({ camera: { frame: "m", from: "top" } });
  const { page, errors } = await open("", { reducedMotion: "reduce" });
  await rest(page, 1);
  await client.addStep(scene, { ms: 5000, camera: { frame: "m", from: "front" } });
  await page.waitForFunction(() => (window as any).C.view.step === 2);
  await page.waitForTimeout(600);
  const soon = await picture(page);
  await page.waitForTimeout(600);
  expect((await picture(page)).equals(soon)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("on a phone the controls fit under the scene", async () => {
  await tell({ title: "One" }, { title: "Two" });
  const { page, errors } = await open("?mobile=1", {
    viewport: { width: 390, height: 800 },
    hasTouch: true,
  });
  await rest(page, 2);
  await run(page, "view.zoom(dir=1)");
  const button = page.locator("artifact-viewer-x button-x", { hasText: "Agent's camera" });
  await expect.poll(() => button.isVisible()).toBe(true);
  const box = (await button.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
  await page.context().close();
});

/** Decodes a PNG and answers its size and the color in the middle. */
const look = (page: Page, png: Buffer) =>
  page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const image = await createImageBitmap(blob);
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const corner = [...context.getImageData(2, 2, 1, 1).data];
    return { width: image.width, height: image.height, corner };
  }, png.toString("base64"));

test("a shot shows any step at any size, and nothing changes on the screen", async () => {
  const { scene } = await tell(
    { notes: { all: { at: { node: "m/Post" }, text: "The post" } } },
    {
      camera: { frame: "m/Box", from: "right" },
      nodes : { "m/Box": { material: { color: "#ff0000", unlit: true } } },
      notes: {
        side : { at: { node: "m/Box", point: [0.3, 0, 0] }, text: "This side" },
        back : { at: { node: "m/Box", point: [-0.3, 0, 0] }, text: "The far side" },
        away : { at: { point: [100, 0, 0] }, text: "Behind the camera" },
        wrong: { at: { node: "m/Box", vertex: 24 }, text: "Nowhere" },
        empty: { text: "No place" },
      },
    },
    { camera: { frame: "m", from: "top" }, nodes: { "m/Box": null } }
  );
  const { page, errors } = await open();
  await rest(page, 3);
  const before = await picture(page);

  const { png, report } = await client.shot(scene, { step: 2, width: 900, height: 600 });
  expect(await look(page, png)).toEqual({ width: 900, height: 600, corner: [133, 133, 133, 255] });
  expect(await redIn(page, png)).toBeGreaterThan(20_000);
  expect(report).toEqual({
    step    : 2,
    width   : 900,
    height  : 600,
    notes: [
      { id: "all", status: "off-screen" },
      { id: "side", status: "shown", drawn: "bubble" },
      { id: "back", status: "behind", drawn: "bubble" },
      { id: "away", status: "off-screen" },
    ],
    problems: [
      'The note "wrong" has no place. There is no vertex 24 in "m/Box", which has 24.',
      'The note "empty" has no "at".',
    ],
  });
  const plain = await client.shot(scene, { step: 2, width: 900, height: 600, notes: false });
  expect(plain.png.equals(png)).toBe(false);
  // the same question has the same answer
  const twice = await client.shot(scene, { step: 2, width: 900, height: 600 });
  expect(twice.png.equals(png)).toBe(true);

  await page.waitForTimeout(200);
  expect(await view(page, "step")).toBe(3);
  expect((await picture(page)).equals(before)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a page answers for a scene it does not have open, and has it open after", async () => {
  const { scene } = await tell(
    { title: "One" },
    { notes: { n: { at: { node: "m" }, text: "Hi" } } }
  );
  const here = name;
  const shown = (name = `${here}-other`);
  const { scene: other } = await tell({ title: "Shown" });
  const { page, errors } = await open();
  await rest(page, 1);
  const { report } = await client.shot(scene);
  expect(report.notes).toEqual([{ id: "n", status: "shown", drawn: "bubble" }]);
  // a step that came after it was first read
  await client.addStep(scene, { camera: { frame: "m/Post" } });
  expect((await client.shot(scene)).report).toMatchObject({ step: 3, problems: [] });
  expect(await page.evaluate(() => (window as any).C.view.current.name)).toBe(shown);
  // and the scene on the stage still gets its steps
  await client.addStep(other, { title: "More" });
  await rest(page, 2);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("inspect lists addresses, sizes and materials", async () => {
  const { scene } = await tell({ nodes: { "m/Post": { visible: false } } });
  const { page } = await open();
  await rest(page, 1);
  const { models, camera, problems, up } = await client.inspect(scene);
  expect([up, problems, camera.fov]).toEqual(["y", [], 32]);
  const { file, materials, parts } = models.m;
  expect([file, materials]).toEqual(["plate.gltf", ["m/Steel", "m/Paint", "m/Mark"]]);
  expect(parts.map(({ address }) => address)).toEqual([
    "m",
    "m/Plate",
    "m/Box",
    "m/Decal",
    "m/Weld",
    "m/Box#2",
    "m/Post",
    "m/Post:0",
    "m/Post:1",
  ]);
  expect(parts[2]).toEqual({
    address   : "m/Box",
    bounds: [
      [0.9, 0.1, -0.3],
      [1.5, 0.7, 0.3],
    ],
    vertices  : 24,
    triangles : 12,
    attributes: ["position", "normal"],
    material  : "m/Paint",
  });
  expect(parts[4]).toMatchObject({ vertices: 2, material: "m/Mark" });
  expect(parts[6]).toMatchObject({ meshes: 2, visible: false });
  await page.context().close();
});

test("notes are drawn over the scene, keep still while it turns, and then settle", async () => {
  const { scene } = await tell(
    { camera: { frame: "m", from: "front-right-top" } },
    {
      notes: {
        box : { at: { node: "m/Box" }, text: "The first box" },
        weld: { at: { node: "m/Weld", vertex: 1 }, text: "The weld ends here" },
      },
    }
  );
  const { page, errors } = await open();
  await rest(page, 2);
  const texts = () => page.locator("artifact-stage-x li").allTextContents();
  await expect.poll(texts).toEqual(["The first box", "The weld ends here"]);
  const noted = await picture(page);
  await page.keyboard.press(",");
  await rest(page, 1);
  expect(await texts()).toEqual([]);
  const bare = await picture(page);
  expect(bare.equals(noted)).toBe(false);
  await page.keyboard.press("l");
  await rest(page, 2);
  expect((await picture(page)).equals(noted)).toBe(true);

  const box = (await stage(page).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 380, box.y + 380, { steps: 4 });
  await page.mouse.up();
  await rest(page, 2);
  expect((await picture(page)).equals(noted)).toBe(false);
  await page.keyboard.press("c");
  await rest(page, 2);
  await expect.poll(async () => (await picture(page)).equals(noted)).toBe(true);
  await client.addStep(scene, { notes: { box: null, weld: null } });
  await rest(page, 3);
  expect((await picture(page)).equals(bare)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("an OBJ that comes after the scene was opened keeps its materials", async () => {
  await writeFile(
    join(work.dir, "sheet.obj"),
    "mtllib sheet.mtl\nv -9 -9 0\nv 9 -9 0\nv 9 9 0\nv -9 9 0\nvn 0 0 1\nusemtl red\nf 1//1 2//1 3//1 4//1\n"
  );
  await writeFile(join(work.dir, "sheet.mtl"), "newmtl red\nKd 1 0 0\n");
  const { scene } = await tell({ title: "One" });
  const { page, errors } = await open();
  await rest(page, 1);
  const asset = await client.addAsset(scene, await makeBundle(join(work.dir, "sheet.obj")));
  await client.addStep(scene, {
    models: { m: null, sheet: { asset } },
    camera: { frame: "sheet", from: "front" },
  });
  await rest(page, 2);
  expect(await redIn(page, await picture(page))).toBeGreaterThan(20_000);
  const { models, problems } = await client.inspect(scene);
  expect([models.sheet.materials, problems]).toEqual([["sheet/red"], []]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("inspect answers in the scene's own coordinates when Z is up", async () => {
  const scene = { name, version: (await client.newScene({ name, up: "z" })).version };
  const asset = await client.addAsset(scene, await makeBundle(join(work.dir, "plate.gltf")));
  const camera = { position: [0, -10, 4], target: [0, 0, 1] } as const;
  await client.addStep(scene, {
    models: { m: { asset } },
    camera: { position: [...camera.position], target: [...camera.target] },
    notes : { post: { at: { point: [1.2, -1, 1.1] }, text: "The top of the post" } },
  });
  const { page } = await open();
  await rest(page, 1);
  const report = await client.inspect(scene);
  expect(report.up).toBe("z");
  report.camera.position.forEach((n, i) => expect(n).toBeCloseTo(camera.position[i], 3));
  report.camera.target.forEach((n, i) => expect(n).toBeCloseTo(camera.target[i], 3));
  // a glTF file is Y-up by its own rules, and is stood upright: its height is along Z here
  const { bounds } = report.models.m.parts.find(({ address }) => address === "m/Post")!;
  const size = bounds!.map((corner) => corner[2]);
  expect(size[1] - size[0]).toBeCloseTo(1, 3);
  expect(size[1]).toBeCloseTo(1.1, 3);
  expect((await client.shot(scene)).report.notes[0].status).not.toBe("off-screen");
  await page.context().close();
});
