import { spawn } from "node:child_process";
import { join } from "node:path";
import { build } from "esbuild";
import type { Page, WebSocketRoute } from "playwright-core";
import { beforeAll, expect, test } from "vitest";

import type { Vec3 } from "../../src/shared/scene";
import { npy } from "./scene_arrays";
import {
  client,
  name,
  open,
  picture,
  rest,
  run,
  send,
  stage,
  t,
  tell,
  useBench,
  view,
  withScene,
  work,
} from "./scene_bench";

// what a person says about a scene, from a click on the page to the agent's command line

useBench();

let cli: string;
beforeAll(async () => {
  cli = join(work.dir, "cli.mjs");
  await build({
    entryPoints: ["src/client/cli.ts"],
    outfile    : cli,
    bundle     : true,
    platform   : "node",
    format     : "esm",
    banner: {
      js: 'import { createRequire as r } from "node:module"; const require = r(import.meta.url);',
    },
  });
});

/** Runs `artifact scene listen` as an agent does, and reads what it prints. */
function listen(...args: string[]) {
  return new Promise<any>((done, failed) => {
    const all = [cli, "scene", "listen", name, ...args, "--project", "Demo", "--session", "s1"];
    const child = spawn(process.execPath, all, {
      env: { ...process.env, ARTIFACT_VIEWER_HOME: t.root },
    });
    let [out, err] = ["", ""];
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? done(JSON.parse(out)) : failed(new Error(err))));
  });
}

const button = (page: Page) =>
  page.locator("artifact-viewer-x button-x").filter({ hasText: /^Comment$/ });
const form = (page: Page) => page.locator("artifact-viewer-x form.comment");
const text = (page: Page) => form(page).locator("textarea");
const about = (page: Page) => form(page).locator(".about").textContent();
const hint = (page: Page) => page.locator("artifact-viewer-x .hint");
const comment = (page: Page, key: string) =>
  page.evaluate((k) => (window as any).C.comment[k], key) as Promise<unknown>;

/** Presses where a point of a node is on the stage. */
async function clickOn(page: Page, node: string, point: Vec3) {
  const at = await withScene(page, (scene, given) => scene.whereIs(given), { node, point });
  await stage(page).click({ position: at });
  return at as { x: number; y: number };
}

const fromTop = {
  camera   : { frame: "m", from: "top" },
  materials: { "m/Mark": { overlay: true } },
} as const;
const errorsOf = async (page: Page, errors: string[]) => {
  expect(errors).toEqual([]);
  await page.context().close();
};

test("a comment goes from a click to the agent that listens", async () => {
  const { scene } = await tell(fromTop);
  const values = await send(scene, "values.npy", npy([20, 80], [2]));
  const heat = { on: "face" as const, values };
  await client.addStep(scene, { ms: 300, nodes: { "m/Decal": { fields: { heat } } } });
  const { page, errors } = await open();
  await rest(page, 2);
  const heard = listen();
  await expect.poll(() => comment(page, "listening")).toBe(true);

  await button(page).click();
  const cursor = () => stage(page).evaluate((e) => getComputedStyle(e).cursor);
  await expect.poll(cursor).toBe("crosshair");
  await expect.poll(() => hint(page).textContent()).toContain("Click a place");
  const at = await clickOn(page, "m/Decal", [-0.3, 0, 0.25]);
  expect(await about(page)).toBe("m/Decal, step 2");
  // the ring is where the click was, and the form is beside it and not over it
  const [well, ring, box] = [
    (await stage(page).boundingBox())!,
    (await page.locator("artifact-viewer-x .spot").boundingBox())!,
    (await form(page).boundingBox())!,
  ];
  expect(Math.abs(ring.x + ring.width / 2 - well.x - at.x)).toBeLessThan(1.5);
  expect(Math.abs(ring.y + ring.height / 2 - well.y - at.y)).toBeLessThan(1.5);
  const covers = (a: number, size: number, start: number) => a > start && a < start + size;
  expect(covers(well.x + at.x, box.width, box.x) && covers(well.y + at.y, box.height, box.y)).toBe(
    false
  );
  expect(await form(page).textContent()).toContain("The agent is listening.");

  // the page has the keys to itself while nobody types: M, F, C and Space all mean something
  await page.keyboard.type("Commas, MFC and a space");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  expect(await text(page).inputValue()).toBe("Commas, MFC and a space");
  expect(await view(page, "cameraFree")).toBe(false);
  expect(await view(page, "step")).toBe(2);
  await page.keyboard.press("Control+Enter");

  const { comments, then } = await heard;
  expect(comments).toMatchObject([
    {
      number : 1,
      version: 1,
      step   : 2,
      text   : "Commas, MFC and a space",
      at     : { node: "m/Decal" },
      hit    : { face: expect.any(Number) },
      from   : "this-computer",
    },
  ]);
  const { face, values: found } = comments[0].hit;
  expect(found.heat).toBe([20, 80][face]);
  const [x, y, z] = comments[0].at.point;
  expect(Math.abs(x + 0.3)).toBeLessThan(0.02);
  expect(Math.abs(y)).toBeLessThan(1e-4);
  expect(Math.abs(z - 0.25)).toBeLessThan(0.02);
  expect(then).toContain("--after 1");
  await expect.poll(() => form(page).isVisible()).toBe(false);
  await expect.poll(() => hint(page).textContent()).toContain("The agent has your comment.");
  expect(await comment(page, "on")).toBe(false);
  await errorsOf(page, errors);
});

test("a press that hardly moves leaves the agent's camera, and a drag still turns the view", async () => {
  await tell(fromTop);
  const { page, errors } = await open();
  await rest(page, 1);
  const agents = await picture(page);
  const box = (await stage(page).boundingBox())!;
  const drag = async (by: number) => {
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 300 + by, box.y + 200, { steps: by });
    await page.mouse.up();
  };
  await drag(1);
  await drag(3);
  expect(await view(page, "cameraFree")).toBe(false);
  expect((await picture(page)).equals(agents)).toBe(true);

  // while commenting, a drag looks for the place and does not pick it
  await run(page, "scene.comment()");
  await drag(60);
  expect(await view(page, "cameraFree")).toBe(true);
  expect(await comment(page, "writing")).toBe(false);
  await drag(2);
  expect(await comment(page, "writing")).toBe(true);
  await page.keyboard.type("half a thought");
  await drag(40);
  expect(await text(page).evaluate((e) => e.matches(":focus"))).toBe(true);
  expect(await text(page).inputValue()).toBe("half a thought");
  await errorsOf(page, errors);
});

test("a reply names the note, and Enter or the empty stage means the view", async () => {
  await tell({
    ...fromTop,
    notes: { gap: { at: { node: "m/Box#2" }, text: "This box floats" } },
  });
  const { page, errors } = await open();
  await rest(page, 1);
  const bubble = await withScene(
    page,
    (scene) => {
      const { x, y, width, height } = scene.notes.shown.bubbles.get("gap");
      return { x: x + width / 2, y: y + height / 2 };
    },
    0
  );
  await button(page).click();
  await stage(page).click({ position: bubble });
  expect(await about(page)).toBe("Reply to “This box floats”, step 1");
  await text(page).fill("It should");
  // another click takes the text along to what it is on
  await stage(page).click({ position: { x: 30, y: 30 } });
  expect(await about(page)).toBe("The whole view, step 1");
  await stage(page).click({ position: bubble });
  await form(page).getByText("Send").click();
  await expect.poll(() => comment(page, "on")).toBe(false);
  await expect.poll(() => hint(page).textContent()).toContain("kept for the agent");

  // the button that was pressed must not take the Enter
  await button(page).click();
  await expect.poll(() => comment(page, "aiming")).toBe(true);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Nice");
  expect(await about(page)).toBe("The whole view, step 1");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => comment(page, "on")).toBe(false);

  const { comments } = await listen("--wait", "0");
  expect(comments).toHaveLength(2);
  expect(comments[0]).toMatchObject({ note: "gap", text: "It should" });
  expect(comments[0].at).toBeUndefined();
  expect(comments[1].text).toBe("Nice");
  expect(comments[1].note ?? comments[1].at).toBeUndefined();
  await errorsOf(page, errors);
});

test("Escape keeps the draft of each scene, and Cancel throws it away", async () => {
  await tell(fromTop);
  const { page, errors } = await open();
  await rest(page, 1);
  await button(page).click();
  await clickOn(page, "m/Decal", [0, 0, 0]);
  await page.keyboard.type("Not yet");
  await page.keyboard.press("Escape");
  await expect.poll(() => form(page).isVisible()).toBe(false);
  expect(await comment(page, "on")).toBe(false);

  await page.keyboard.press("m");
  await expect.poll(() => form(page).isVisible()).toBe(true);
  expect(await text(page).inputValue()).toBe("Not yet");
  expect(await about(page)).toBe("m/Decal, step 1");

  // Escape also works from the form's buttons
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect.poll(() => form(page).isVisible()).toBe(false);
  await page.keyboard.press("m");
  await expect.poll(() => text(page).inputValue()).toBe("Not yet");

  await form(page).getByText("Cancel").click();
  await expect.poll(() => form(page).isVisible()).toBe(false);
  await page.keyboard.press("m");
  await expect.poll(() => comment(page, "on")).toBe(true);
  expect(await comment(page, "writing")).toBe(false);
  await page.keyboard.press("Escape");
  await expect.poll(() => comment(page, "on")).toBe(false);
  expect((await listen("--wait", "0")).comments).toEqual([]);
  await errorsOf(page, errors);
});

test("steps and a new version wait while the form is open", async () => {
  const { scene } = await tell(fromTop);
  const { page, errors } = await open();
  await rest(page, 1);
  await button(page).click();
  await clickOn(page, "m/Decal", [0, 0, 0]);
  await page.keyboard.type("Wait");
  await client.addStep(scene, { ms: 300, title: "Two" });
  await client.addStep(scene, { ms: 300, title: "Three" });
  await page.waitForTimeout(700);
  expect(await view(page, "step")).toBe(1);
  await page.keyboard.press("Escape");
  await rest(page, 3);
  expect(await view(page, "live")).toBe(true);

  // the draft is still about step 1, and is sent as that
  await page.keyboard.press("m");
  await expect.poll(() => about(page)).toBe("m/Decal, step 1");
  const next = await client.newScene({ name, title: name });
  await client.addStep({ name, version: next.version }, { title: "Anew" });
  await page.waitForTimeout(500);
  expect(await view(page, "version")).toBe(1);
  expect(await text(page).inputValue()).toBe("Wait");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => view(page, "version")).toBe(2);
  const { comments } = await listen("--wait", "0");
  expect(comments).toMatchObject([{ version: 1, step: 1, text: "Wait" }]);
  await errorsOf(page, errors);
});

test("a lost connection keeps the text, and the comment arrives once", async () => {
  await tell(fromTop);
  let isDown = false;
  let swallows = false;
  const sockets: WebSocketRoute[] = [];
  const { page } = await open("", {}, (page) =>
    page.routeWebSocket(/\/ws/, (socket) => {
      if (isDown) {
        void socket.close();
        return;
      }
      sockets.push(socket);
      const server = socket.connectToServer();
      server.onMessage((message) => {
        // the server has the comment, and the page never hears of it
        if (swallows && String(message).includes('"commented"')) {
          isDown = true;
          void socket.close();
        } else {
          socket.send(message);
        }
      });
    })
  );
  await rest(page, 1);
  await button(page).click();
  await clickOn(page, "m/Decal", [0, 0, 0]);
  await page.keyboard.type("Is this here?");
  swallows = true;
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => form(page).textContent()).toContain("sent as soon as it is back");
  expect(await text(page).inputValue()).toBe("Is this here?");
  expect(await comment(page, "canSend")).toBe(false);

  isDown = swallows = false;
  await expect.poll(() => form(page).isVisible(), { timeout: 15_000 }).toBe(false);
  expect(sockets.length).toBeGreaterThan(1);
  const { comments } = await listen("--wait", "0");
  expect(comments).toMatchObject([{ number: 1, text: "Is this here?" }]);
  await page.context().close();
});

test("a server that refuses the comment leaves it in the form", async () => {
  await tell(fromTop);
  const { page, errors } = await open("", {}, (page) =>
    page.routeWebSocket(/\/ws/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const { type, ref } = JSON.parse(String(message));
        if (type === "comment") {
          const refusal = "That message has no type this server knows.";
          socket.send(
            JSON.stringify({ type: "error", ref, code: "bad-message", message: refusal })
          );
        } else {
          server.send(message);
        }
      });
    })
  );
  await rest(page, 1);
  await button(page).click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Hello?");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => form(page).textContent()).toContain("too old to take comments");
  expect(await text(page).inputValue()).toBe("Hello?");
  expect(await comment(page, "canSend")).toBe(true);
  await errorsOf(page, errors);
});

test("on a phone the form lies across the bottom, and takes a tap", async () => {
  await tell(fromTop);
  const phone = { viewport: { width: 375, height: 700 }, hasTouch: true };
  const { page, errors } = await open("?mobile=1", phone);
  await rest(page, 1);
  await button(page).tap();
  const at = await withScene(page, (scene, given) => scene.whereIs(given), {
    node : "m/Decal",
    point: [0, 0, 0],
  });
  const pressed = (await button(page).boundingBox())!;
  expect(pressed.x + pressed.width).toBeLessThanOrEqual(375);
  await stage(page).tap({ position: at });
  await expect.poll(() => about(page)).toBe("m/Decal, step 1");
  expect(await text(page).evaluate((e) => e.matches(":focus"))).toBe(true);
  const [box, room] = [(await form(page).boundingBox())!, (await stage(page).boundingBox())!];
  expect([box.x, box.width]).toEqual([room.x, room.width]);
  expect(box.y + box.height).toBeCloseTo(room.y + room.height, 0);
  await errorsOf(page, errors);
});
