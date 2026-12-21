import { basename, resolve } from "node:path";
import { text as readAll } from "node:stream/consumers";
import { parseArgs } from "node:util";

import { slug } from "../shared/names";
import type { SessionRef, UpAxis } from "../shared/protocol";
import { answers, readLock } from "../server/lock";
import { defaultRoot } from "../server/paths";
import { makeBundle } from "./bundle";
import { ViewerClient, type Pushed } from "./client";
import { findProject, findSession } from "./identity";

const HELP = `Push files to the artifact viewer.

  artifact push <file or folder>...   each one becomes an artifact
  artifact push - --name notes.md     push text from standard input
  artifact status                     say whether a viewer is running

Options for push:
  --name <name>       what to file it under; the same name again adds a version
  --title <text>      the heading shown in the viewer
  --note <text>       a sentence or two about what it shows
  --entry <file>      the file that opens first, when pushing a folder
  --up <y|z>          which way is up in a 3D model
  --project <name>    default: the git repo of the current folder
  --session <name>    default: this Claude Code session
  --url <address>     default: the viewer running on this machine
  --key <key>         the access key, for a viewer on another machine
  --json              print one line of JSON for each artifact

A .gltf, .obj, .html or .md file brings along the files in its folder that it names.
`;

/** An error whose message is enough, with no stack. */
class UserError extends Error {}

async function findViewer(url: string | undefined, key: string | undefined): Promise<string> {
  if (url !== undefined) {
    const at = new URL(url.includes("://") ? url : `http://${url}`);
    at.protocol = at.protocol === "https:" || at.protocol === "wss:" ? "wss:" : "ws:";
    at.pathname = "/ws";
    if (key !== undefined) {
      at.searchParams.set("key", key);
    }
    return at.href;
  }
  const lock = await readLock(defaultRoot());
  if (!lock || !(await answers(lock.port))) {
    throw new UserError(
      "The artifact viewer is not running. Start it with `pnpm start`, or `pnpm serve` for no window."
    );
  }
  return `ws://127.0.0.1:${lock.port}/ws`;
}

async function push(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      name   : { type: "string" },
      title  : { type: "string" },
      note   : { type: "string" },
      entry  : { type: "string" },
      up     : { type: "string" },
      project: { type: "string" },
      session: { type: "string" },
      url    : { type: "string" },
      key    : { type: "string" },
      json   : { type: "boolean", default: false },
    },
  });
  if (positionals.length === 0) {
    throw new UserError("Name a file to push. Run `artifact help` for the options.");
  }
  if (positionals.length > 1 && (values.name ?? values.title) !== undefined) {
    throw new UserError("--name and --title describe one artifact, so push one file with them.");
  }
  if (values.up !== undefined && values.up !== "y" && values.up !== "z") {
    throw new UserError("--up is y or z.");
  }
  if (positionals.includes("-") && values.name === undefined) {
    throw new UserError("Text from standard input needs a --name, such as notes.md.");
  }

  const session: SessionRef | undefined =
    values.session === undefined
      ? findSession()
      : { key: slug(values.session), label: values.session };
  // gathered first, so a missing file is reported before anything is sent
  const bundles = await Promise.all(
    positionals.map(async (path) =>
      path === "-" ? undefined : { path, bundle: await makeBundle(path, values.entry) }
    )
  );
  const client = await ViewerClient.connect(await findViewer(values.url, values.key), {
    project: values.project ?? findProject(),
    ...(session === undefined ? {} : { session }),
  });

  try {
    for (const item of bundles) {
      const name = values.name ?? basename(resolve(item?.path ?? ""));
      const options = {
        name,
        ...(values.title === undefined ? {} : { title: values.title }),
        ...(values.note === undefined ? {} : { note: values.note }),
        ...(values.up === undefined ? {} : { up: values.up as UpAxis }),
      };
      const pushed: Pushed = item
        ? await client.push(item.bundle, options)
        : await client.pushText(await readAll(process.stdin), name, options);
      item?.bundle.warnings.forEach((warning) => console.error(`Warning: ${warning}`));
      if (values.json) {
        console.log(JSON.stringify(pushed));
      } else {
        const what = pushed.unchanged ? "Already there" : "Pushed";
        console.log(`${what}: ${pushed.id}, version ${pushed.version}`);
      }
    }
  } finally {
    client.close();
  }
}

async function status() {
  const lock = await readLock(defaultRoot());
  const running = lock !== undefined && (await answers(lock.port));
  console.log(
    running ? `Running at http://127.0.0.1:${lock.port}/` : "The artifact viewer is not running."
  );
  process.exitCode = running ? 0 : 1;
}

const [command, ...rest] = process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === "--"));
try {
  if (command === "push") {
    await push(rest);
  } else if (command === "status") {
    await status();
  } else {
    console.log(HELP);
    process.exitCode = command === undefined || /^(help|-h|--help)$/.test(command) ? 0 : 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
