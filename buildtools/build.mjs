import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

// bundles the page, the server, the CLI and the Electron files into dist/. With --watch it stays
// and rebuilds. esbuild checks no types: run `pnpm typecheck` too

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

const shared = {
  absWorkingDir: root,
  bundle       : true,
  sourcemap    : true,
  logLevel     : "info",
};

/** path.ux's own build settings: it registers widgets on import, so nothing may be shaken out. */
const page = {
  ...shared,
  platform   : "browser",
  format     : "esm",
  target     : "es2022",
  treeShaking: false,
  external   : ["fs", "path", "electron"],
  jsx        : "transform",
  jsxFactory : "jsx",
  jsxFragment: "Fragment",
  loader     : { ".woff2": "file", ".png": "dataurl", ".svg": "dataurl" },
  assetNames : "[name]",
  publicPath : "/",
};

const node = {
  ...shared,
  platform: "node",
  target  : "node22",
};

// ws is CommonJS, and asks for node's modules with require
const esmNode = {
  ...node,
  format: "esm",
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
};

const builds = [
  { ...page, entryPoints: { app: "src/app/main.ts" }, outdir: "dist/web" },
  // the app with the UX model's reader, for the tests; the server serves it from dist/uxmodel
  { ...page, entryPoints: { app: "src/app/uxmodel/page.ts" }, outdir: "dist/uxmodel" },
  {
    ...esmNode,
    entryPoints : { server: "src/server/main.ts" },
    outdir      : "dist",
    outExtension: { ".js": ".mjs" },
  },
  {
    ...esmNode,
    entryPoints : { cli: "src/client/cli.ts" },
    outdir      : "dist",
    outExtension: { ".js": ".mjs" },
    banner      : { js: "#!/usr/bin/env node\n" + esmNode.banner.js },
  },
  {
    ...node,
    format      : "cjs",
    external    : ["electron"],
    entryPoints : { main: "src/electron/main.ts", preload: "src/electron/preload.ts" },
    outdir      : "dist/electron",
    outExtension: { ".js": ".cjs" },
  },
];

const only = process.argv
  .find((arg) => arg.startsWith("--only="))
  ?.slice(7)
  .split(",");
const wanted = builds.filter(
  (b) => !only || only.some((name) => b.outdir.endsWith(name) || name in b.entryPoints)
);

if (!only) {
  await rm(dist, { recursive: true, force: true });
}
await mkdir(join(dist, "web"), { recursive: true });
await mkdir(join(dist, "uxmodel"), { recursive: true });
await cp(join(root, "src/app/index.html"), join(dist, "web/index.html")).catch(() => {});
await writeFile(join(dist, "package.json"), '{ "type": "module" }\n');
await cp(join(root, "src/app/index.html"), join(dist, "uxmodel/index.html")).catch(() => {});

if (watch) {
  for (const options of wanted) {
    const context = await esbuild.context(options);
    await context.watch();
  }
} else {
  await Promise.all(wanted.map((options) => esbuild.build(options)));
}
