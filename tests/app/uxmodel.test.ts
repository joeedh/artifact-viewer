import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

import { check, rulesFor } from "../../vendor/path.ux/scripts/uxmodel/check";
import { schemaFromJSON, snapshotFromJSON } from "../../vendor/path.ux/scripts/uxmodel/json";
import { Selection } from "../../vendor/path.ux/scripts/uxmodel/library";
import { DESKTOP } from "../../vendor/path.ux/scripts/uxmodel/machine";
import { houseRules } from "../../vendor/path.ux/scripts/uxmodel/mockapps/house_rules";
import { makeBundle } from "../../src/client/bundle";
import { ViewerClient } from "../../src/client/client";
import { measuredSizes } from "../../vendor/path.ux/scripts/uxadapter/sizes";
import { RawClient, tempDir, testServer } from "../server/helpers";
import { writeSamples } from "./samples.mjs";

// the viewer read into path.ux's UX model, and the model checked against the house rules. The
// reader page is the viewer with the adapter beside it (src/app/uxmodel)

let browser: Browser;
let t: Awaited<ReturnType<typeof testServer>>;
let work: Awaited<ReturnType<typeof tempDir>>;
let page: Page;

beforeAll(async () => {
  await promisify(execFile)(process.execPath, ["buildtools/build.mjs", "--only=uxmodel"]);
  [browser, t, work] = await Promise.all([
    chromium.launch({ args: ["--enable-unsafe-swiftshader"] }),
    testServer({ webDir: join(process.cwd(), "dist/uxmodel") }),
    tempDir("artifact-uxmodel-"),
  ]);
  await writeSamples(work.dir);
  const socket = t.server.url.replace(/^http/, "ws").replace(/\/?$/, "/ws");
  for (const [project, names] of [
    ["Renders", ["wide.svg", "knot.stl"]],
    ["Notes", ["notes.md", "tall.svg"]],
  ] as const) {
    const client = await ViewerClient.connect(socket, {
      project,
      session: { key: "s", label: "S" },
    });
    for (const name of names) {
      await client.push(await makeBundle(join(work.dir, name)), { name });
    }
    client.close();
  }
  // a second version of the picture, so the details list its versions
  const again = await ViewerClient.connect(socket, {
    project: "Renders",
    session: { key: "s", label: "S" },
  });
  await writeFile(
    join(work.dir, "wide.svg"),
    (await readFile(join(work.dir, "wide.svg"), "utf8")).replace("#3d7d8c", "#8c3d6a")
  );
  await again.push(await makeBundle(join(work.dir, "wide.svg")), { name: "wide.svg" });
  const { version } = await again.newScene({ name: "told", title: "Told in steps" });
  await again.addStep({ name: "told", version }, { title: "One" });
  await again.addStep({ name: "told", version }, { title: "Two" });
  again.close();
  // a comment, so the details list it and it has a mark on the stage
  const viewer = await RawClient.open(t.server.port);
  viewer.say({ type: "hello", role: "viewer" });
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 4, fov: 32 };
  const comment = {
    version,
    step: 2,
    text: "What is this?",
    view: { ...view, size: [800, 600], zoom: 1, pan: [0, 0] },
  };
  viewer.say({ type: "comment", ref: "c", id: "renders/s/told", key: "comment-1", comment });
  await viewer.next("commented");
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  await page.goto(t.server.url);
  await page
    .waitForFunction(() => (window as any).C?.library?.loaded, null, { timeout: 15_000 })
    .catch(() => {
      throw new Error(`the reader page did not start:\n${errors.join("\n")}`);
    });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await t?.stop();
  await work?.remove();
});

test("the viewer reads into a UX model with no problems, and the house rules hold", async () => {
  const output = await page.evaluate(() => (window as any).readViewerModel());
  const read = schemaFromJSON(output.schema, { protocols: [Selection], terms: [] });
  expect(output.problems).toEqual([]);
  expect(read.model.problems).toEqual([]);
  expect(read.model.formProblems).toEqual([]);
  const snap = await page.evaluate((s) => (window as any).readSnapshot(s), output.schema);
  const sized = measuredSizes(output.schema, [{ state: "last", sizes: snap.sizes }]);
  const sizedRead = schemaFromJSON(sized.schema, { protocols: [Selection], terms: [] });
  const rules = { ...rulesFor(sizedRead.model, "viewer", houseRules), profile: DESKTOP };
  const findings = check(sizedRead.model, rules, {
    snapshot: snapshotFromJSON(snap.snapshot, sizedRead),
  });
  // unverified is expected: the menus are closed when the snapshot is taken, and a family's
  // answer is read for the family rather than for each member
  const broken = findings
    .filter((f) => f.status === "violated")
    .map((f) => `${f.rule} ${f.subject}: ${f.message}`);
  expect(broken).toEqual([]);
}, 120_000);
