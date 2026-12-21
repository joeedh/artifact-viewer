import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";

import { makeBundle, referencesIn } from "../../src/client/bundle";
import { projectOfGitDir, sessionName } from "../../src/client/identity";
import { tempDir, testServer } from "../server/helpers";

const run = promisify(execFile);
let work: Awaited<ReturnType<typeof tempDir>>;
let t: Awaited<ReturnType<typeof testServer>>;
let cli: string;

beforeAll(async () => {
  work = await tempDir("artifact-push-");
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

async function put(path: string, data: string | Buffer) {
  const full = join(work.dir, path);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, data);
  return full;
}

function artifact(args: string[], env: Record<string, string> = {}) {
  return run(process.execPath, [cli, ...args], {
    cwd: work.dir,
    env: { ...process.env, ARTIFACT_VIEWER_HOME: t.root, CLAUDE_CODE_SESSION_ID: "", ...env },
  });
}

test("pushes a file from the command line, under its project and session", async () => {
  const file = await put("out/shot one.txt", "pixels");
  const args = ["push", file, "--project", "Demo", "--note", "A note", "--json"];
  const { stdout } = await artifact(args, { CLAUDE_CODE_SESSION_ID: "12345678-aaaa" });
  expect(JSON.parse(stdout)).toEqual({
    id       : "demo/12345678/shot-one.txt",
    version  : 1,
    unchanged: false,
  });
  expect(t.server.store.list()[0].versions[0].note).toBe("A note");
  expect((await artifact(args, { CLAUDE_CODE_SESSION_ID: "12345678-aaaa" })).stdout).toContain(
    '"unchanged":true'
  );
});

test("sends a large file whole", async () => {
  const data = Buffer.alloc(40 * 1024 * 1024, 3);
  data.writeUInt32LE(123, data.length - 4);
  await artifact(["push", await put("big.bin", data), "--project", "Big", "--session", "S"]);
  const version = t.server.store.get("big/s/big.bin")!.versions[0];
  const stored = t.server.store.resolveFile(version.token, "big.bin")!;
  expect((await readFile(stored.path)).equals(data)).toBe(true);
});

test("says plainly what went wrong", async () => {
  await expect(artifact(["push", "nothing.png"])).rejects.toMatchObject({
    stderr: "There is no file nothing.png.\n",
  });
  const file = await put("a.txt", "a");
  await expect(
    artifact(["push", file], { ARTIFACT_VIEWER_HOME: join(work.dir, "none") })
  ).rejects.toMatchObject({ stderr: expect.stringContaining("not running") });
});

test("a model brings the files it names, and none from outside its folder", async () => {
  await put("outside.bin", "secret");
  await put("m/tex/wood 1.png", "w");
  await put("m/m.bin", "b");
  const gltf = {
    buffers: [{ uri: "m.bin" }, { uri: "data:;base64,AA==" }, { uri: "../outside.bin" }],
    images : [{ uri: "tex/wood%201.png" }, { uri: "gone.png" }],
  };
  const bundle = await makeBundle(await put("m/m.gltf", JSON.stringify(gltf)));
  expect(bundle.files.map((f) => f.path)).toEqual(["m.gltf", "m.bin", "tex/wood 1.png"]);
  expect(bundle.warnings).toHaveLength(2);
});

test("a page brings its style sheet, and what that names", async () => {
  await put("p/css/a.css", "body { background: url('../bg.png') }");
  await put("p/bg.png", "x");
  const html = '<link href="css/a.css"><a href="https://x.example/">x</a><a href="#top">t</a>';
  const bundle = await makeBundle(await put("p/index.html", html));
  expect(bundle.files.map((f) => f.path)).toEqual(["index.html", "css/a.css", "bg.png"]);
  expect((await makeBundle(join(work.dir, "p"))).entry).toBe("index.html");
});

test("finds references in OBJ, MTL and Markdown", () => {
  expect(referencesIn("obj", "mtllib my mat.mtl\nv 0 0 0")).toEqual(["my mat.mtl"]);
  expect(referencesIn("mtl", "map_Kd -s 1 1 1 wood.png\nbump b.png")).toEqual([
    "wood.png",
    "b.png",
  ]);
  expect(referencesIn("md", '![a](x.png "t") <img src="y.png">')).toEqual(["x.png", "y.png"]);
});

test("names a project for a repo, a submodule and a bare repo", () => {
  expect(projectOfGitDir("/dev/app/.git")).toBe("app");
  expect(projectOfGitDir("/dev/app/.git/modules/vendor/lib")).toBe("lib");
  expect(projectOfGitDir("/srv/thing.git")).toBe("thing");
});

test("takes a session's newest name", async () => {
  await put("s/1.json", JSON.stringify({ sessionId: "x", name: "old", updatedAt: 1 }));
  await put("s/2.json", JSON.stringify({ sessionId: "x", name: "new", updatedAt: 2 }));
  await put("s/3.json", "{");
  expect(sessionName("x", join(work.dir, "s"))).toBe("new");
  expect(sessionName("y", join(work.dir, "s"))).toBeUndefined();
});
