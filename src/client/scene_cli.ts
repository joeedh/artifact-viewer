import { writeFile } from "node:fs/promises";
import { text as readAll } from "node:stream/consumers";
import { parseArgs } from "node:util";

import { refsIn, type AssetRef, type SceneStep } from "../shared/scene";
import { BadStep, checkStep } from "../shared/scene_check";
import { makeBundle, type Bundle } from "./bundle";
import type { SceneRef, ViewerClient } from "./client";
import { connect, readUp, UserError, WHERE } from "./find_viewer";
import { findProject } from "./identity";
import { listen, nextCommand } from "./listen";

export const SCENE_HELP = `Show something in 3D, one step at a time.

  artifact scene new <name>             start a scene; prints its name and version
  artifact scene step <name>@<version>  add the steps on standard input, one JSON object a line
  artifact scene replace <name>@<version> --step <number>
                                        put the step on standard input in the place of that one
  artifact scene remove <name>@<version> --step <number>
                                        take a step away; those after it go down by one
  artifact scene shot <name>@<version> -o <file.png>
                                        save a picture; prints what became of each note, and
                                        what the scene asks for and cannot have
  artifact scene inspect <name>@<version>
                                        print the models' parts, materials, sizes and addresses
  artifact scene listen <name>          wait until the user comments on any version of the scene,
                                        print what they said, and end

Options for new:
  --title <text>     the heading shown in the viewer
  --note <text>      a sentence or two about what it shows
  --up <y|z>         which way is up in the scene's coordinates; default y

Options for step:
  --expect <number>  the number the first step should get, which makes sending again harmless

Options for replace and remove:
  --step <number>    the step to change
  --expect <number>  how many steps the scene has now. A removal sent twice is then refused, and does
                     not take away another step

Options for shot:
  -o, --out <file>   where to save the picture, a PNG
  --size <w>x<h>     in pixels; default 1280x800, at most 4096 a side
  --no-notes         leave the notes out
  --at <0 to 1>      a moment of the step's transition, as a share of its time; default 1, the end
  --comment <number> what the user saw as they wrote a comment, with its place marked. It has the
                     comment's step, and the size of their view

Options for shot and inspect:
  --step <number>    the step to look at; default the newest

Options for listen:
  --after <number>   the last comment you have read; it waits for the ones after it
  --wait <seconds>   how long to wait; default no limit, and 0 only looks. When the time runs out
                     the list is empty

Listen prints JSON: "comments", and in "then" the command to run once you have read them. A comment
comes again, marked "again", until that command says it was read. Run it in the background. If the
viewer restarts it goes on, and it gives up after 5 minutes without one.

All take --project, --session, --url and --key, as push does. The project is that of the current
folder unless --project names another, so give it when you work from more than one folder. New, step, replace and remove also take --json, and
shot and inspect always print JSON. Those two need a page of the viewer to be open somewhere,
though it may be minimised or showing something else.

A step may name a file as { "file": "gears.glb" } wherever it needs one. The path is from the
current folder, and the file is sent with the step.
`;

/** Reads `gear-fix@2`. */
export function readSceneRef(text: string): SceneRef {
  const [, name, version] = /^(.+)@([1-9]\d*)$/.exec(text) ?? [];
  if (name === undefined) {
    throw new UserError("Name the scene with its version, such as gear-fix@1.");
  }
  return { name, version: Number(version) };
}

/** Reads one JSON object, a list of them, or one a line. */
export function readSteps(input: string): unknown[] {
  // this also takes off the byte order mark that PowerShell puts ahead of what it pipes
  const text = input.trim();
  if (text === "") {
    throw new UserError("There are no steps on standard input.");
  }
  try {
    return [JSON.parse(text)].flat() as unknown[];
  } catch {
    // more than one value, so one a line
  }
  return text.split("\n").flatMap((line, i) => {
    if (line.trim() === "") {
      return [];
    }
    try {
      return [JSON.parse(line) as unknown];
    } catch (error) {
      throw new UserError(`Line ${i + 1} is not JSON: ${(error as Error).message}`);
    }
  });
}

/** A copy of `value` with every `{ file }` in it replaced by the asset that file became. */
export function withAssets(value: unknown, assetOf: (file: string) => AssetRef): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => withAssets(item, assetOf));
  }
  const entries = Object.entries(value).flatMap(([key, inner]): [string, unknown][] =>
    key === "file" && typeof inner === "string"
      ? Object.entries(assetOf(inner))
      : [[key, withAssets(inner, assetOf)]]
  );
  return Object.fromEntries(entries);
}

// a stand-in with the shape of an uploaded file's name, to check a step before anything is sent
const UNSENT: AssetRef = { asset: `${"0".repeat(32)}/file` };

async function newScene(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...WHERE,
      title: { type: "string" },
      note : { type: "string" },
      up   : { type: "string" },
      json : { type: "boolean", default: false },
    },
  });
  const [name, ...others] = positionals;
  if (name === undefined || others.length > 0) {
    throw new UserError("Give the scene one name, such as gear-fix.");
  }
  const up = readUp(values.up);
  const client = await connect(values);
  try {
    const { id, version } = await client.newScene({
      name,
      ...(values.title === undefined ? {} : { title: values.title }),
      ...(values.note === undefined ? {} : { note: values.note }),
      ...(up === undefined ? {} : { up }),
    });
    const scene = `${id.split("/").pop()}@${version}`;
    console.log(values.json ? JSON.stringify({ id, version, scene }) : scene);
  } finally {
    client.close();
  }
}

async function addSteps(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...WHERE,
      expect: { type: "string" },
      json  : { type: "boolean", default: false },
    },
  });
  if (positionals.length !== 1) {
    throw new UserError("Name one scene with its version, such as gear-fix@1.");
  }
  const scene = readSceneRef(positionals[0]);
  if (values.expect !== undefined && !/^[1-9]\d*$/.test(values.expect)) {
    throw new UserError("--expect is the number of a step, from 1.");
  }

  const steps = readSteps(await readAll(process.stdin));
  await sendSteps(values, scene, steps, async (client, ready, i) => {
    const expect = values.expect === undefined ? undefined : Number(values.expect) + i;
    const index = await client.addStep(scene, ready, expect);
    const title = ready.title === undefined ? "" : `: ${ready.title}`;
    console.log(values.json ? JSON.stringify({ step: index }) : `Step ${index}${title}`);
  });
}

/**
 * Checks steps, uploads the files they name, and hands on each in turn. Everything is checked and every
 * file found first, so that a mistake sends nothing.
 */
async function sendSteps(
  where: Parameters<typeof connect>[0],
  scene: SceneRef,
  steps: unknown[],
  send: (client: ViewerClient, step: SceneStep, i: number) => Promise<void>
) {
  steps.forEach((step, i) => {
    try {
      checkStep(withAssets(step, () => UNSENT));
    } catch (error) {
      throw error instanceof BadStep ? new UserError(`Step ${i + 1}: ${error.message}`) : error;
    }
  });
  const bundles = new Map<string, Bundle>();
  for (const { file } of refsIn(steps, "file")) {
    if (!bundles.has(file)) {
      bundles.set(file, await makeBundle(file));
    }
  }

  const client = await connect(where);
  try {
    const assets = new Map<string, AssetRef>();
    for (const [file, bundle] of bundles) {
      assets.set(file, { asset: await client.addAsset(scene, bundle) });
      bundle.warnings.forEach((warning) => console.error(`Warning: ${warning}`));
    }
    for (const [i, step] of steps.entries()) {
      await send(client, withAssets(step, (file) => assets.get(file)!) as SceneStep, i);
    }
  } finally {
    client.close();
  }
}

/** Replaces a step with the one on standard input, or removes it. */
async function editStep(args: string[], remove: boolean) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...LOOK,
      expect: { type: "string" },
      json  : { type: "boolean", default: false },
    },
  });
  const { scene, step: at } = readLook(positionals, values.step);
  if (at === undefined) {
    throw new UserError("Say which step to change, such as --step 3.");
  }
  if (values.expect !== undefined && !/^[1-9]\d*$/.test(values.expect)) {
    throw new UserError("--expect is how many steps the scene has now.");
  }
  const edit = async (client: ViewerClient, step?: SceneStep) => {
    const expect = values.expect === undefined ? undefined : Number(values.expect);
    const { steps, title } = await client.editStep(scene, at, step, expect);
    const named = title === undefined ? "" : ` (${title})`;
    const left = `The scene has ${steps} step${steps === 1 ? "" : "s"}.`;
    console.log(
      values.json
        ? JSON.stringify({ steps, ...(title === undefined ? {} : { title }) })
        : `${remove ? "Removed" : "Replaced"} step ${at}${named}. ${left}`
    );
  };
  if (!remove) {
    const steps = readSteps(await readAll(process.stdin));
    if (steps.length !== 1) {
      throw new UserError(`Give one step to put there, not ${steps.length}.`);
    }
    await sendSteps(values, scene, steps, edit);
    return;
  }
  const client = await connect(values);
  try {
    await edit(client);
  } finally {
    client.close();
  }
}

const LOOK = { ...WHERE, step: { type: "string" } } as const;

function readLook(positionals: string[], step: string | undefined) {
  if (positionals.length !== 1) {
    throw new UserError("Name one scene with its version, such as gear-fix@1.");
  }
  if (step !== undefined && !/^[1-9]\d*$/.test(step)) {
    throw new UserError("--step is the number of a step, from 1.");
  }
  return {
    scene: readSceneRef(positionals[0]),
    step : step === undefined ? undefined : Number(step),
  };
}

async function takeShot(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...LOOK,
      out       : { type: "string", short: "o" },
      size      : { type: "string" },
      "no-notes": { type: "boolean", default: false },
      comment   : { type: "string" },
      at        : { type: "string" },
    },
  });
  const { scene, step } = readLook(positionals, values.step);
  if (values.out === undefined) {
    throw new UserError("Say where to save the picture, such as -o shot.png.");
  }
  const [, width, height] = /^(\d+)x(\d+)$/.exec(values.size ?? "") ?? [];
  if (values.size !== undefined && width === undefined) {
    throw new UserError("--size is a width and a height, such as 1280x800.");
  }
  if (values.comment !== undefined && !/^[1-9]\d*$/.test(values.comment)) {
    throw new UserError("--comment is the number of a comment, from 1.");
  }
  if (values.comment !== undefined && step !== undefined) {
    throw new UserError("A comment has a step of its own. Leave out --step or --comment.");
  }
  const at = values.at === undefined ? undefined : Number(values.at);
  if (at !== undefined && !(/^[\d.]+$/.test(values.at!) && at >= 0 && at <= 1)) {
    throw new UserError("--at is a number from 0 to 1, such as 0.5.");
  }
  if (at !== undefined && values.comment !== undefined) {
    throw new UserError("A comment is about the end of a step. Leave out --at or --comment.");
  }
  const client = await connect(values);
  try {
    const { png, report } = await client.shot(scene, {
      notes: !values["no-notes"],
      ...(step === undefined ? {} : { step }),
      ...(at === undefined ? {} : { at }),
      ...(values.comment === undefined ? {} : { comment: Number(values.comment) }),
      ...(width === undefined ? {} : { width: Number(width), height: Number(height) }),
    });
    await writeFile(values.out, png);
    console.log(JSON.stringify({ file: values.out, ...report }));
  } finally {
    client.close();
  }
}

async function inspect(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: LOOK });
  const { scene, step } = readLook(positionals, values.step);
  const client = await connect(values);
  try {
    console.log(JSON.stringify(await client.inspect(scene, step)));
  } finally {
    client.close();
  }
}

async function listenToUser(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options         : { ...WHERE, after: { type: "string" }, wait: { type: "string" } },
  });
  if (positionals.length !== 1) {
    throw new UserError("Name one scene, such as gear-fix.");
  }
  const { after, wait, ...where } = values;
  if (after !== undefined && !/^\d+$/.test(after)) {
    throw new UserError("--after is the number of a comment, or 0.");
  }
  if (wait !== undefined && !/^\d+(\.\d+)?$/.test(wait)) {
    throw new UserError("--wait is a number of seconds.");
  }
  // it hears about every version, but the other commands want one, so an agent may well give one
  const name = positionals[0].replace(/@[1-9]\d*$/, "");
  const { comments, client } = await listen(() => connect(where), {
    name,
    ...(after === undefined ? {} : { after: Number(after) }),
    ...(wait === undefined ? {} : { wait: Number(wait) }),
  });
  try {
    const last = comments.at(-1)?.number;
    const read = last ?? (after === undefined ? undefined : Number(after));
    // it may be run from another folder, which would name another project
    const project = where.project ?? findProject();
    const then = nextCommand(name, read, { ...where, project, wait });
    // only what has left this process can be called delivered
    await new Promise<void>((done, failed) =>
      process.stdout.write(`${JSON.stringify({ comments, then })}\n`, (error) =>
        error ? failed(error) : done()
      )
    );
    if (last !== undefined) {
      await client.delivered(name, last);
    }
  } finally {
    client.close();
  }
}

export async function sceneCommand([command, ...rest]: string[]) {
  if (command === "new") {
    await newScene(rest);
  } else if (command === "step") {
    await addSteps(rest);
  } else if (command === "replace" || command === "remove") {
    await editStep(rest, command === "remove");
  } else if (command === "shot") {
    await takeShot(rest);
  } else if (command === "inspect") {
    await inspect(rest);
  } else if (command === "listen") {
    await listenToUser(rest);
  } else {
    console.log(SCENE_HELP);
    process.exitCode = command === undefined || /^(help|-h|--help)$/.test(command) ? 0 : 1;
  }
}
