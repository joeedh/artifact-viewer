import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

import { makeBundle } from "../../src/client/bundle";
import { ViewerClient } from "../../src/client/client";
import { tempDir, testServer } from "../server/helpers";

// the page in a real browser, against a real server: what only the whole of it can show

let browser: Browser;
let t: Awaited<ReturnType<typeof testServer>>;
let work: Awaited<ReturnType<typeof tempDir>>;
let client: ViewerClient;

beforeAll(async () => {
  await promisify(execFile)(process.execPath, ["buildtools/build.mjs", "--only=web"]);
  [browser, t, work] = await Promise.all([
    chromium.launch({ args: ["--enable-unsafe-swiftshader"] }),
    testServer({ webDir: join(process.cwd(), "dist/web") }),
    tempDir("artifact-page-"),
  ]);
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

async function push(name: string, data: string, options: { title?: string; note?: string } = {}) {
  const path = join(work.dir, name);
  await writeFile(path, data);
  return client.push(await makeBundle(path), { name, ...options });
}

const svg = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="${color}"/></svg>`;

async function open(
  query = "",
  viewport = { width: 1280, height: 800 },
  colorScheme: "light" | "dark" = "light"
) {
  const hasTouch = query.includes("mobile=1");
  const context = await browser.newContext({ viewport, hasTouch, colorScheme });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(t.server.url + query);
  await page.waitForFunction(() => (window as any).C?.library?.loaded);
  return { page, errors };
}

const state = (page: Page, read: string) =>
  page.evaluate((r) => new Function("C", `return ${r}`)((window as any).C), read);

test("an artifact's name and note are shown as text, never as markup", async () => {
  const title = '<img src=x onerror="window.hacked=1"> & <b>bold</b>';
  await push("plain.svg", svg("#369"), { title, note: "<script>window.hacked=2</script>" });
  const { page, errors } = await open();
  await page.waitForSelector("h2");
  expect(await page.locator("artifact-details-x h2").first().textContent()).toBe(title);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a new push opens and leads the library while Follow newest is on, and not when off", async () => {
  await push("first.svg", svg("#a33"));
  const { page } = await open();
  await page.waitForFunction(() => (window as any).C.view.currentVersion?.entry === "first.svg");

  await push("second.svg", svg("#3a3"));
  await page.waitForFunction(() => (window as any).C.view.currentVersion?.entry === "second.svg");
  await expect
    .poll(() => page.locator("[data-artifact-id]").first().textContent())
    .toContain("second.svg");

  await page.evaluate(() => ((window as any).C.settings.follow = false));
  await push("third.svg", svg("#33a"));
  await expect
    .poll(() => page.locator("[data-artifact-id]").first().textContent())
    .toContain("third.svg");
  expect(await state(page, "C.view.currentVersion.entry")).toBe("second.svg");
  await page.context().close();
});

test("a command that cannot act says why, and the keys move through the library", async () => {
  const { page } = await open();
  await page.waitForFunction(() => (window as any).C.view.currentVersion);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => state(page, "C.state.lastRefusal")).toMatch(/newest/i);
  const first = await state(page, "C.view.currentVersion.entry");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => state(page, "C.view.currentVersion.entry")).not.toBe(first);
  await page.context().close();
});

test("a pushed web page runs apart from the viewer", async () => {
  await push(
    "page.html",
    '<p id="out"></p><script>let r; try { r = parent.document.title } catch { r = "blocked" } out.textContent = r</script>'
  );
  const { page } = await open();
  await page.waitForFunction(() => (window as any).C.view.currentVersion?.entry === "page.html");
  const frame = page.frameLocator("iframe");
  await expect.poll(() => frame.locator("#out").textContent()).toBe("blocked");
  await page.context().close();
});

test("a scene is listed with its steps, and has no file to save", async () => {
  const { page, errors } = await open();
  const scene = await client.newScene({ name: "gears", title: "The gears" });
  await page.waitForFunction(() => (window as any).C.view.currentVersion?.kind === "scene");
  const details = page.locator("artifact-details-x dl").first();
  await expect.poll(() => details.textContent(), { timeout: 10_000 }).toContain("Steps0");
  await client.addStep({ name: "gears", version: scene.version }, { title: "One" });
  // new steps are announced at most once a second
  await expect.poll(() => details.textContent(), { timeout: 10_000 }).toContain("Steps1");
  const reason = await page.evaluate(() => {
    const C = (window as any).C;
    return Promise.resolve(C.api.execTool(C, "artifact.download()")).then(
      () => "",
      (error: Error) => error.message
    );
  });
  expect(reason).toContain("A scene is made of steps");
  expect(errors).toEqual([]);
  await page.context().close();
});

test("the project tabs show one project at a time", async () => {
  const other = await ViewerClient.connect(
    t.server.url.replace(/^http/, "ws").replace(/\/?$/, "/ws"),
    { project: "Other", session: { key: "s2", label: "Second" } }
  );
  const path = join(work.dir, "elsewhere.svg");
  await writeFile(path, svg("#999"));
  await other.push(await makeBundle(path), { name: "elsewhere.svg" });
  other.close();

  const { page } = await open();
  await page.locator("artifact-projects-x button", { hasText: "Other" }).click();
  await expect.poll(() => page.locator("[data-artifact-id]").count()).toBe(1);
  await page.locator("artifact-projects-x button", { hasText: "All" }).click();
  await expect.poll(() => page.locator("[data-artifact-id]").count()).toBeGreaterThan(1);
  await page.context().close();
});

test.each(["light", "dark"] as const)(
  "scrollbars have the colours of the %s theme",
  async (mode) => {
    const { page } = await open("", undefined, mode);
    const edge = mode === "light" ? "rgb(157, 173, 180)" : "rgb(70, 89, 97)";
    for (const part of ["artifact-projects-x", "artifact-ramp-x", "artifact-details-x .details"]) {
      const color = () =>
        page.locator(part).evaluate((element) => getComputedStyle(element).scrollbarColor);
      await expect.poll(color, { message: part }).toBe(`${edge} rgba(0, 0, 0, 0)`);
    }
    await page.context().close();
  }
);

test("on a phone an artifact opens over the library, and Back returns to it", async () => {
  const { page, errors } = await open("?mobile=1", { width: 390, height: 800 });
  await page.locator("[data-artifact-id]").first().tap();
  await page.waitForSelector("artifact-viewer-x");
  await page.goBack();
  await page.waitForSelector("artifact-library-x");
  expect(await page.locator("artifact-viewer-x").count()).toBe(0);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("Connect over Tailscale says why it cannot run, and shows a code once it can", async () => {
  const { page, errors } = await open();
  const run = () =>
    page.evaluate(() => {
      const C = (window as any).C;
      return Promise.resolve(C.api.execTool(C, "connection.tailscale_qr()")).then(
        () => "",
        (error: Error) => error.message
      );
    });
  expect(await run()).toMatch(/--lan/);

  await page.evaluate(() =>
    (window as any).C.state.receive({
      type     : "reach",
      lan      : true,
      tailscale: "http://100.101.2.3:7787/?key=sekrit",
    })
  );
  await run();
  const popup = page.locator("screen-popup-x[data-connect]");
  await expect.poll(() => popup.locator("svg path").count()).toBe(1);
  expect(await popup.locator("artifact-connect-x .address").textContent()).toBe(
    "http://100.101.2.3:7787/"
  );
  expect(await popup.textContent()).not.toContain("sekrit");
  await page.keyboard.press("Escape");
  await expect.poll(() => popup.count()).toBe(0);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("the page says so when the viewer stops, and comes back by itself", async () => {
  const { page } = await open();
  await page.evaluate(() => (window as any).C.state.connection.socket.close());
  await expect.poll(() => state(page, "C.state.connected")).toBe(true);
  await page.context().close();
});
