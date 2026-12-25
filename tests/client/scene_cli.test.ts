import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WebSocketServer } from "ws";

import { ViewerClient } from "../../src/client/client";
import { readSceneRef, readSteps, withAssets } from "../../src/client/scene_cli";
import { RawClient, tempDir, testServer } from "../server/helpers";

let work: Awaited<ReturnType<typeof tempDir>>;
let t: Awaited<ReturnType<typeof testServer>>;
let cli: string;

beforeAll(async () => {
  work = await tempDir("artifact-scene-");
  t = await testServer();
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
afterAll(async () => {
  await t.stop();
  await work.remove();
});

function scene(args: string[], input = "") {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [cli, "scene", ...args, "--project", "Demo"], {
      cwd: work.dir,
      env: { ...process.env, ARTIFACT_VIEWER_HOME: t.root, CLAUDE_CODE_SESSION_ID: "abcdefgh" },
    });
    let [out, err] = ["", ""];
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => done({ code, out, err }));
    child.stdin.end(input);
  });
}

test("saves a picture and prints reports", async () => {
  await scene(["new", "looked-at"]);
  await scene(["step", "looked-at@1"], '{"title":"One"}');
  const early = await scene(["shot", "looked-at@1", "-o", join(work.dir, "no.png")]);
  expect(early.code).toBe(1);
  expect(early.err).toContain("Ask the user to open one");

  const page = await RawClient.open(t.server.port);
  page.say({ type: "hello", role: "viewer", shell: "desktop", visible: true });
  await page.next("snapshot");
  const out = join(work.dir, "shot.png");
  const shot = scene(["shot", "looked-at@1", "-o", out, "--size", "300x200", "--no-notes"]);
  const { ref, ...asked } = await page.next("ask", 10_000);
  expect(asked).toMatchObject({ what: "shot", step: 1, width: 300, height: 200, notes: false });
  const report = { step: 1, width: 300, height: 200, notes: [], problems: ["No such node."] };
  page.say({ type: "answer", ref, report, bytes: 3 });
  page.bytes(Buffer.from("png"));
  expect(JSON.parse((await shot).out)).toEqual({ file: out, ...report });
  expect(await readFile(out, "utf8")).toBe("png");

  const inspect = scene(["inspect", "looked-at@1", "--step", "1"]);
  const second = await page.next("ask", 10_000);
  expect(second.what).toBe("inspect");
  page.say({ type: "answer", ref: second.ref, report: { step: 1, models: {} } });
  expect(JSON.parse((await inspect).out)).toEqual({ step: 1, models: {} });
  page.close();

  for (const [args, reason] of [
    [["shot", "looked-at@1"], "Say where to save"],
    [["shot", "looked-at@1", "-o", out, "--size", "big"], "such as 1280x800"],
    [["inspect", "looked-at"], "such as gear-fix@1"],
    [["inspect", "looked-at@1", "--step", "0"], "from 1"],
  ] as const) {
    expect((await scene([...args])).err).toContain(reason);
  }
});

test("tells a scene from the command line, with the files its steps name", async () => {
  await writeFile(join(work.dir, "gears.glb"), "glb");
  expect(await scene(["new", "Gear Fix", "--title", "Gears"])).toMatchObject({
    code: 0,
    out : "gear-fix@1\n",
  });
  const steps = [
    { title: "The gears", models: { a: { file: "gears.glb" }, b: { file: "gears.glb", up: "z" } } },
    { camera: { frame: "a" } },
  ];
  const input = steps.map((step) => JSON.stringify(step)).join("\n");
  expect((await scene(["step", "gear-fix@1"], input)).out).toBe("Step 1: The gears\nStep 2\n");

  const stored = t.server.store.scene("demo/abcdefgh/gear-fix", 1)!;
  const [first, second] = await stored.read(1);
  expect(first.models!.b).toEqual({ asset: stored.info.files[0].path, up: "z" });
  expect(second).toEqual(steps[1]);
  expect(stored.info.files).toHaveLength(1);

  const again = await scene(["step", "gear-fix@1", "--expect", "1", "--json"], input);
  expect(again.out).toBe('{"step":1}\n{"step":2}\n');
  expect(stored.count).toBe(2);
});

test("a mistake in any step sends none of them", async () => {
  const { id } = JSON.parse((await scene(["new", "checked", "--json"])).out) as { id: string };
  const good = JSON.stringify({ title: "Fine" });
  for (const [input, reason] of [
    [`${good}\n{"ms":5}`, "Step 2: ms must be a number from 300 to 5000."],
    [`${good}\n{"ms":`, "Line 2 is not JSON"],
    [`${good}\n{"models":{"a":{"file":"none.glb"}}}`, "There is no file none.glb."],
    ["", "There are no steps"],
  ]) {
    const { code, err } = await scene(["step", "checked@1"], input);
    expect([code, err]).toEqual([1, expect.stringContaining(reason)]);
  }
  expect((await scene(["step", "checked"], good)).err).toContain("such as gear-fix@1");
  expect((await scene(["step", "checked@7"], good)).err).toContain(
    "no scene demo/abcdefgh/checked"
  );
  expect(t.server.store.scene(id, 1)!.count).toBe(0);
});

test("reads steps one a line, as a list, or as one object over many lines", () => {
  expect(readSteps('{"a":1}\r\n\r\n{"b":2}\r\n')).toEqual([{ a: 1 }, { b: 2 }]);
  expect(readSteps('[{"a":1},{"b":2}]')).toEqual([{ a: 1 }, { b: 2 }]);
  expect(readSteps(String.fromCharCode(0xfeff) + '{\n  "a": 1\n}')).toEqual([{ a: 1 }]);
  expect(readSceneRef("a@b@12")).toEqual({ name: "a@b", version: 12 });
});

test("replaces each file, and leaves alone a thing that is only named file", () => {
  const step = { models: { file: { file: "a.glb", up: "z" } }, list: [{ file: "b" }, null] };
  expect(withAssets(step, (file) => ({ asset: `x/${file}` }))).toEqual({
    models: { file: { asset: "x/a.glb", up: "z" } },
    list  : [{ asset: "x/b" }, null],
  });
});

test("an older viewer, or one that never answers, does not leave the client waiting", async () => {
  const old = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  let answers = true;
  old.on("connection", (socket) =>
    socket.on("message", (data) => {
      const { type } = JSON.parse(String(data)) as { type: string };
      if (type === "hello") {
        socket.send(JSON.stringify({ type: "welcome", protocol: 1 }));
      } else if (answers) {
        const message = "That message has no type this server knows.";
        socket.send(JSON.stringify({ type: "error", code: "bad-message", message }));
      }
    })
  );
  await new Promise((done) => old.once("listening", done));
  const { port } = old.address() as { port: number };
  const client = await ViewerClient.connect(`ws://127.0.0.1:${port}/ws`, {}, 200);
  await expect(client.newScene({ name: "x" })).rejects.toThrow("no type this server knows");
  answers = false;
  await expect(client.newScene({ name: "x" })).rejects.toThrow("did not answer");
  client.close();
  old.close();
});
