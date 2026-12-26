import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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

/** Runs a command in the project "Demo", or in that of `folder`. */
function scene(args: string[], input = "", folder?: string) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const project = folder === undefined ? ["--project", "Demo"] : [];
    const child = spawn(process.execPath, [cli, "scene", ...args, ...project], {
      cwd: folder ?? work.dir,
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
    [["shot", "looked-at@1", "-o", out, "--comment", "last"], "the number of a comment"],
    [["shot", "looked-at@1", "-o", out, "--comment", "1", "--step", "1"], "a step of its own"],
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
  const [first, second] = (await stored.read()).steps;
  expect(first.models!.b).toEqual({ asset: stored.info.files[0].path, up: "z" });
  expect(second).toEqual(steps[1]);
  expect(stored.info.files).toHaveLength(1);

  const again = await scene(["step", "gear-fix@1", "--expect", "1", "--json"], input);
  expect(again.out).toBe('{"step":1}\n{"step":2}\n');
  expect(stored.count).toBe(2);
});

test("replaces and removes a step, and says what is left", async () => {
  await writeFile(join(work.dir, "part.ply"), "ply");
  await scene(["new", "edited"]);
  await scene(["step", "edited@1"], '{"title":"One"}\n{"title":"Two"}\n{"title":"Three"}');
  const better = '{"title":"Better","models":{"part":{"file":"part.ply"}}}';
  const replaced = await scene(["replace", "edited@1", "--step", "2"], better);
  expect(replaced).toEqual({
    code: 0,
    out : "Replaced step 2 (Two). The scene has 3 steps.\n",
    err : "",
  });
  const stored = t.server.store.scene("demo/abcdefgh/edited", 1)!;
  const { steps } = await stored.read();
  expect(steps[1].models?.part).toMatchObject({
    asset: expect.stringMatching(/^[0-9a-f]{32}\/part\.ply$/) as string,
  });

  const remove = ["remove", "edited@1", "--step", "1", "--expect", "3"];
  expect((await scene(remove)).out).toBe("Removed step 1 (One). The scene has 2 steps.\n");
  const twice = await scene(remove);
  expect([twice.code, twice.out]).toEqual([1, ""]);
  expect(twice.err).toContain("The scene has 2 steps now, not 3.");
  const last = await scene(["remove", "edited@1", "--step", "2", "--json"]);
  expect(JSON.parse(last.out)).toEqual({ steps: 1, title: "Three" });

  const wrong: [string[], string, string][] = [
    [["replace", "edited@1"], better, "--step"],
    [["remove", "edited@1"], "", "--step"],
    [["remove", "edited@1", "--step", "0"], "", "--step"],
    [["replace", "edited@1", "--step", "1"], "", "no steps on standard input"],
    [["replace", "edited@1", "--step", "1"], "[]", "one step"],
    [["replace", "edited@1", "--step", "1"], '{"title":"a"}\n{"title":"b"}', "one step"],
    [["replace", "edited@1", "--step", "1"], '{"colour":1}', "colour is not a field here"],
    [["shot", "edited@1", "-o", "x.png", "--at", "1.5"], "", "--at"],
    [["shot", "edited@1", "-o", "x.png", "--at", "0.5", "--comment", "1"], "", "--at"],
    [["inspect", "edited@1", "--at", "0.5"], "", "at"],
  ];
  const results = await Promise.all(wrong.map(([args, input]) => scene(args, input)));
  results.forEach(({ code, err }, i) => {
    expect([wrong[i][0], code]).toEqual([wrong[i][0], 1]);
    expect(err).toContain(wrong[i][2]);
  });
  expect(stored.revision).toBe(3);
});

test("a scene can be used from another folder than the one it was made in", async () => {
  const folder = join(work.dir, "Part Files");
  await mkdir(folder);
  // no --project, so each command takes that of its folder
  await scene(["new", "moved"], "", folder);
  await scene(["step", "moved@1"], '{"title":"One"}', folder);
  const { then } = JSON.parse((await scene(["listen", "moved", "--wait", "0"], "", folder)).out);
  expect(then).toBe("artifact scene listen moved --project 'Part Files' --wait 0");

  const hint = "This session has one in another project. Add --project part-files.";
  for (const args of [
    ["listen", "moved"],
    ["step", "moved@1"],
    ["remove", "moved@1", "--step", "1"],
  ]) {
    const { code, err } = await scene(args, '{"title":"Two"}');
    expect([code, err]).toEqual([1, expect.stringContaining(hint)]);
  }
  const step = ["step", "moved@1", "--project", "part-files"];
  expect((await scene(step, '{"title":"Two"}', work.dir)).out).toBe("Step 2: Two\n");
  const none = await scene(["step", "moved@7", "--project", "part-files"], '{"title":"x"}', folder);
  expect(none.err).toContain('The scene "moved" has no version 7. Its newest is 1.');
});

test("listens until the user comments, and says how to go on", async () => {
  await scene(["new", "talked-about"]);
  await scene(["step", "talked-about@1"], '{"title":"One"}');
  const page = await RawClient.open(t.server.port);
  page.say({ type: "hello", role: "viewer" });
  const id = "demo/abcdefgh/talked-about";
  page.say({ type: "scene-open", id, version: 1, from: 1 });
  await page.next("comments");

  const listening = scene(["listen", "talked-about@1"]);
  expect(await page.next("comment-state", 10_000)).toMatchObject({ listening: true });
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1, fov: 32 };
  page.say({
    type: "comment",
    ref : "c",
    id,
    key    : "one-comment",
    comment: {
      version: 1,
      step   : 1,
      text   : "Is this\nmeant to be?",
      view   : { ...view, size: [800, 600], zoom: 1, pan: [0, 0] },
    },
  });
  const { code, out } = await listening;
  expect(code).toBe(0);
  const { comments, then } = JSON.parse(out) as { comments: object[]; then: string };
  expect(comments).toEqual([
    {
      number : 1,
      version: 1,
      step   : 1,
      text   : "Is this\nmeant to be?",
      from   : "this-computer",
      time   : expect.any(Number) as number,
    },
  ]);
  expect(then).toBe("artifact scene listen talked-about --project Demo --after 1");
  // the list was printed, and only the next command says that it was read
  expect(await page.next("comment-state")).toMatchObject({ listening: false, delivered: 0 });
  expect(await page.next("comment-state")).toMatchObject({ delivered: 1, read: 0 });

  const again = JSON.parse((await scene(["listen", "talked-about", "--wait", "0"])).out);
  expect(again).toMatchObject({ comments: [{ number: 1, again: true }] });
  const none = await scene(["listen", "talked-about", "--after", "1", "--wait", "0"]);
  expect([none.code, JSON.parse(none.out)]).toEqual([
    0,
    { comments: [], then: `artifact scene listen talked-about --project Demo --wait 0 --after 1` },
  ]);
  expect((await scene(["listen", "talked-about", "--after", "x"])).err).toContain("--after is");
  expect((await scene(["listen", "nothing"])).err).toContain(
    'There is no scene "nothing" in the project "demo". The project is that of the current folder'
  );
  page.close();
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
  expect((await scene(["step", "checked@7"], good)).err).toContain("has no version 7");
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
  await expect(client.newScene({ name: "x" })).rejects.toThrow(
    /no type this server knows.*Restart it/
  );
  answers = false;
  await expect(client.newScene({ name: "x" })).rejects.toThrow("did not answer");
  client.close();
  old.close();
});
