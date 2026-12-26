import { spawn } from "node:child_process";
import { join } from "node:path";
import { build } from "esbuild";
import type { Page } from "playwright-core";
import { beforeAll, expect } from "vitest";

import type { Vec3 } from "../../src/shared/scene";
import { name, stage, t, withScene, work } from "./scene_bench";

// what tests of comments share: the agent's command line, and the form on the page

let cli: string;

/** Builds the command line before a file's tests. It goes after `useBench`. */
export function useCli() {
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
}

/** Runs `artifact scene <command>` as an agent does, and reads what it prints. */
export function sceneCli(command: string, scene: string, ...args: string[]) {
  return new Promise<any>((done, failed) => {
    const all = [cli, "scene", command, scene, ...args, "--project", "Demo", "--session", "s1"];
    const child = spawn(process.execPath, all, {
      env: { ...process.env, ARTIFACT_VIEWER_HOME: t.root },
    });
    let [out, err] = ["", ""];
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? done(JSON.parse(out)) : failed(new Error(err))));
  });
}

export const listen = (...args: string[]) => sceneCli("listen", name, ...args);

export const button = (page: Page) =>
  page.locator("artifact-viewer-x button-x").filter({ hasText: /^Comment$/ });
export const form = (page: Page) => page.locator("artifact-viewer-x form.comment");
export const text = (page: Page) => form(page).locator("textarea");
export const about = (page: Page) => form(page).locator(".about").textContent();
export const hint = (page: Page) => page.locator("artifact-viewer-x .hint");
export const comment = (page: Page, key: string) =>
  page.evaluate((k) => (window as any).C.comment[k], key) as Promise<unknown>;

/** Presses where a point of a node is on the stage. */
export async function clickOn(page: Page, node: string, point: Vec3) {
  const at = await withScene(page, (scene, given) => scene.whereIs(given), { node, point });
  await stage(page).click({ position: at });
  return at as { x: number; y: number };
}

export const fromTop = {
  camera   : { frame: "m", from: "top" },
  materials: { "m/Mark": { overlay: true } },
} as const;

export const errorsOf = async (page: Page, errors: string[]) => {
  expect(errors).toEqual([]);
  await page.context().close();
};
