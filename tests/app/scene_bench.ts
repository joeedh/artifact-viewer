import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, expect } from "vitest";

import { makeBundle } from "../../src/client/bundle";
import { ViewerClient } from "../../src/client/client";
import type { SceneStep } from "../../src/shared/scene";
import { tempDir, testServer } from "../server/helpers";
import { sampleGltf } from "./scene_sample";

// a server, a browser and a client for tests of scenes on a real page

export let browser: Browser;
export let t: Awaited<ReturnType<typeof testServer>>;
export let work: Awaited<ReturnType<typeof tempDir>>;
export let client: ViewerClient;
let scenes = 0;

/** Starts everything before a file's tests, and stops it after them. */
export function useBench() {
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

  beforeEach(() => {
    name = `scene-${++scenes}`;
  });
}

export let name: string;

/** Makes a scene whose first step loads the sample as `m`, and adds `steps` after it. */
export async function tell(first: SceneStep, ...steps: SceneStep[]) {
  const scene = { name, version: (await client.newScene({ name, title: name })).version };
  const asset = await client.addAsset(scene, await makeBundle(join(work.dir, "plate.gltf")));
  await client.addStep(scene, { ms: 300, ...first, models: { m: { asset } } });
  for (const step of steps) {
    await client.addStep(scene, { ms: 300, ...step });
  }
  return { scene, asset };
}

export async function open(
  query = "",
  options: Parameters<Browser["newContext"]>[0] = {},
  prepare: (page: Page) => Promise<void> = async () => {}
) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, ...options });
  const page = await context.newPage();
  // under the limit of a test, so that a failure names its line
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await prepare(page);
  await page.goto(`${t.server.url}${query}#demo/s1/${name}`);
  return { page, errors };
}

/** Waits until the scene shows `step` and nothing moves. */
export async function rest(page: Page, step: number) {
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

export const stage = (page: Page) => page.locator("artifact-stage-x");
export const picture = (page: Page) => stage(page).screenshot();
export const facts = async (page: Page) =>
  (await page.locator("artifact-viewer-x .status").textContent()) ?? "";
export const view = (page: Page, key: string) =>
  page.evaluate((k) => (window as any).C.view[k], key) as Promise<unknown>;
export const run = (page: Page, path: string) =>
  page.evaluate((p) => (window as any).C.api.execTool((window as any).C, p), path);

/** How much red there is in a picture, in whole pixels. The sample has none of its own. */
export function redIn(page: Page, png: Buffer) {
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
export function seek(page: Page, step: number) {
  return withScene(page, (scene, s) => scene.seek(scene.stops[s - 1]), step);
}

/** Runs a function in the page with the controls of the scene that is open. */
export function withScene<A, R>(page: Page, what: (scene: any, given: A) => R, given: A) {
  const code = `(${what.toString()})(scene, given)`;
  return page.evaluate(
    ([body, given]) => {
      const find = (root: any): any => {
        for (const child of [...(root.shadowRoot ?? root).children]) {
          const found = child.body?.scene ?? find(child);
          if (found) {
            return found;
          }
        }
      };
      return new Function("scene", "given", `return ${body}`)(
        find((window as any).C.state.screen),
        given
      );
    },
    [code, given] as const
  ) as Promise<R>;
}

/** Has `tell` and `open` work with a scene of another name. */
export function rename(to: string) {
  name = to;
}

/** Writes a file and adds it to a scene, as steps name it. */
export async function send(scene: { name: string; version: number }, path: string, data: Buffer) {
  await writeFile(join(work.dir, path), data);
  return { asset: await client.addAsset(scene, await makeBundle(join(work.dir, path))) };
}

/** The red, green and blue of a picture at some points, given as shares of its width and height. */
export function colorsAt(page: Page, png: Buffer, points: [number, number][]): Promise<number[][]> {
  return page.evaluate(
    async ({ data, places }) => {
      const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
      const image = await createImageBitmap(blob);
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      return places.map(([x, y]) => [
        ...context
          .getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1)
          .data.slice(0, 3),
      ]);
    },
    { data: png.toString("base64"), places: points }
  );
}
