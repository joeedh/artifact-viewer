import { writeFile } from "node:fs/promises";
import type { Page } from "playwright-core";
import { expect, test } from "vitest";

import type { Camera, SceneStep, Vec3 } from "../../src/shared/scene";
import { npy } from "./scene_arrays";
import {
  client,
  colorsAt,
  name,
  open,
  picture,
  redIn,
  rest,
  send,
  tell,
  useBench,
  withScene,
} from "./scene_bench";

// notes on faces, cameras on one spot, pictures partway through a step, and wide lines

useBench();

const SIZE = { width: 400, height: 400 };
const RED = { color: "#ff0000", unlit: true } as const;

const whereIs = (page: Page, at: object) =>
  withScene(page, (scene, pin) => scene.whereIs(pin), at) as Promise<{ x: number; y: number }>;

const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** Where the red in a picture is on the whole, in pixels. */
function middleOfRed(page: Page, png: Buffer) {
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const image = await createImageBitmap(blob);
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let [sum, x, y] = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const red = Math.max(0, pixels[i] - Math.max(pixels[i + 1], pixels[i + 2]) - 60);
      sum += red;
      x += red * ((i / 4) % image.width);
      y += red * Math.floor(i / 4 / image.width);
    }
    return { x: x / sum, y: y / sum };
  }, png.toString("base64"));
}

/** A glTF file with one line strip through `points`. */
function strip(points: Vec3[], colors?: Vec3[]): Buffer {
  const arrays = [points, ...(colors ? [colors] : [])];
  const bytes = Buffer.from(new Float32Array(arrays.flat(2)).buffer);
  const least = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])));
  const most = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])));
  const size = points.length * 12;
  const attributes = { POSITION: 0, ...(colors ? { COLOR_0: 1 } : {}) };
  return Buffer.from(
    JSON.stringify({
      asset      : { version: "2.0" },
      scene      : 0,
      scenes     : [{ nodes: [0] }],
      nodes      : [{ name: "Path", mesh: 0 }],
      meshes     : [{ primitives: [{ attributes, mode: 3, material: 0 }] }],
      materials  : [{ name: "Ink" }],
      accessors: arrays.map((_, i) => ({
        bufferView   : i,
        componentType: 5126,
        count        : points.length,
        type         : "VEC3",
        ...(i === 0 ? { min: least, max: most } : {}),
      })),
      bufferViews: arrays.map((_, i) => ({ buffer: 0, byteOffset: i * size, byteLength: size })),
      buffers: [
        {
          byteLength: bytes.length,
          uri       : `data:application/octet-stream;base64,${bytes.toString("base64")}`,
        },
      ],
    })
  );
}

const ABOVE: Camera = { position: [0, 10, 0.001], target: [0, 0, 0] };

/** A scene with a line strip as `l`, seen from above, where 1 unit is about 70 pixels. */
async function line(points: Vec3[], first: SceneStep = {}, colors?: Vec3[]) {
  const scene = { name, version: (await client.newScene({ name })).version };
  const l = await send(scene, "strip.gltf", strip(points, colors));
  const say = (step: SceneStep) => client.addStep(scene, { ms: 300, ...step });
  await say({ models: { l }, camera: ABOVE, ...first });
  const shot = async (options = {}) => client.shot(scene, { ...SIZE, ...options });
  return { scene, say, shot };
}

test("a note can point at a face, and follows it", async () => {
  const { scene } = await tell(
    {
      camera: { frame: "m/Plate", from: "top" },
      notes: {
        face: { at: { node: "m/Plate", face: 6 }, text: "A face" },
        high: { at: { node: "m/Plate", face: 12 }, text: "Too high" },
        line: { at: { node: "m/Weld", face: 0 }, text: "A line" },
        two : { at: { node: "m/Post", face: 0 }, text: "Two meshes" },
      },
    },
    { nodes: { "m/Plate": { position: [1, 0, 0] } }, camera: { frame: "m/Plate" } }
  );
  const { page, errors } = await open();
  await rest(page, 2);
  // two of its corners are at the left end of the plate's top, and one at the right
  const face = await whereIs(page, { node: "m/Plate", face: 6 });
  const middle = await whereIs(page, { node: "m/Plate", point: [-2 / 3, 0.1, 0.5] });
  expect(near(face, middle)).toBeLessThan(0.01);
  const other = await whereIs(page, { node: "m/Plate", point: [0, 0.1, 0] });
  expect(near(face, other)).toBeGreaterThan(20);

  const { report } = await client.shot(scene, SIZE);
  expect(report.notes).toEqual([{ id: "face", status: "shown", drawn: "bubble" }]);
  expect(report.problems).toEqual([
    'The note "high" has no place. There is no face 12 in "m/Plate", which has 12.',
    'The note "line" has no place. There is no face 0 in "m/Weld", which has 0.',
    'The note "two" has no place. A face has to be of one mesh, and "m/Post" has 2.',
  ]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a camera frames one spot, where its step has put it", async () => {
  const spot = { node: "m/Box", point: [0.3, 0, 0] as Vec3 };
  const { scene } = await tell(
    { title: "All" },
    {
      nodes : { "m/Box": { position: [-1, 0.4, 0.5], scale: 2 } },
      camera: { frame: spot, radius: 0.2, from: "right", margin: 1 },
    },
    { camera: { frame: { node: "m/Box", point: [-0.3, 0, 0] }, radius: 0.4 } },
    { camera: { frame: { node: "m/Nothing" }, radius: 0.1 } },
    { camera: { frame: { node: "m/Box", face: 99 }, radius: 0.1 } }
  );
  const { page, errors } = await open();
  await rest(page, 5);
  const at = async (step: number) => (await client.inspect(scene, step)).camera;
  const { position, target } = await at(2);
  // twice as large as in the file
  [-0.4, 0.4, 0.5].forEach((n, i) => expect(target[i]).toBeCloseTo(n, 4));
  const distance = 0.2 / Math.sin((16 * Math.PI) / 180);
  expect(position[0] - target[0]).toBeCloseTo(distance, 4);

  // the side stays that of the camera before
  const next = await at(3);
  expect(next.position[0] - next.target[0]).toBeCloseTo(1.15 * 2 * distance, 4);

  // a spot on the far side of the box is behind it
  expect((await client.shot(scene, { ...SIZE, step: 2 })).report.problems).toEqual([]);
  expect((await client.shot(scene, { ...SIZE, step: 3 })).report.problems).toEqual([
    "Something covers the spot that the camera frames. Look from another side, or fade what covers it.",
  ]);
  expect((await client.shot(scene, { ...SIZE, step: 4 })).report.problems).toEqual([
    'There is nothing at "m/Nothing".',
  ]);
  expect((await client.shot(scene, { ...SIZE, step: 5 })).report.problems).toEqual([
    'The camera has no spot to frame. There is no face 99 in "m/Box", which has 12.',
  ]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a picture partway through a step is what plays on the screen", async () => {
  const { scene } = await tell(
    {
      nodes : { "m/Box": { material: RED } },
      camera: { position: [0, 8, 0.001], target: [0, 0, 0] },
      notes : { old: { at: { point: [-1.8, 1, 1.4] }, text: "Goes" } },
    },
    {
      ms   : 1000,
      nodes: { "m/Box": { position: [-1.2, 0.4, 0] } },
      notes: { old: null, new: { at: { point: [1.8, 1, 1.4] }, text: "Comes" } },
    }
  );
  const { page, errors } = await open();
  await rest(page, 2);
  const before = await picture(page);
  const { width, height } = (await page.locator("artifact-stage-x").boundingBox())!;
  const size = { width: Math.round(width), height: Math.round(height), notes: false };

  const end = await client.shot(scene, size);
  const same = await client.shot(scene, { ...size, at: 1 });
  expect(same.png.equals(end.png)).toBe(true);
  expect(same.report).toEqual({ ...end.report, at: 1 });
  // the stage may begin at a part of a pixel, and a picture of the screen has the whole of it
  const [ours, theirs] = [await middleOfRed(page, end.png), await middleOfRed(page, before)];
  const shift = { x: theirs.x - ours.x, y: theirs.y - ours.y };

  for (const share of [0, 0.25, 0.5]) {
    const { png, report } = await client.shot(scene, { ...size, step: 2, at: share });
    expect(report).toMatchObject({ step: 2, at: share });
    const eased = share * share * (3 - 2 * share);
    expect(report.notes).toEqual([
      { id: "new", status: "shown", opacity: Number(eased.toFixed(2)) },
      ...(eased > 0
        ? [{ id: "old", status: "shown", opacity: Number((1 - eased).toFixed(2)) }]
        : [{ id: "old", status: "shown" }]),
    ]);
    await withScene(page, (view, at) => view.seek(view.stops[1] - 1000 * (1 - at)), share);
    await page.waitForTimeout(200);
    const [shot, screen] = [
      await middleOfRed(page, png),
      await middleOfRed(page, await picture(page)),
    ];
    expect(near({ x: shot.x + shift.x, y: shot.y + shift.y }, screen)).toBeLessThan(0.05);
  }
  // nor has the person seen any of it
  await withScene(page, (view) => view.goLive(), 0);
  await rest(page, 2);
  expect((await picture(page)).equals(before)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a line of a file can be as wide as a step says", async () => {
  const { scene, say, shot } = await line([
    [-2, 0, 0],
    [0, 0, 0],
    [2, 0, 0],
  ]);
  await say({ materials: { "l/Ink": { ...RED } } });
  await say({ materials: { "l/Ink": { width: 10 } } });
  await say({ nodes: { "l/Path": { material: { width: 4, opacity: 0.5 } } } });
  await say({ materials: { "l/Ink": { width: null } }, nodes: { "l/Path": null } });
  const { page, errors } = await open();
  await rest(page, 5);
  const red = async (step: number, at?: number) =>
    redIn(page, (await shot({ step, ...(at === undefined ? {} : { at }) })).png);
  const [thin, wide, half] = [await red(2), await red(3), await red(3, 0.5)];
  const { png } = await shot({ step: 3 });
  // about 4 units long
  const length = 400 * (4 / (2 * 10 * Math.tan((16 * Math.PI) / 180)));
  expect(thin).toBeGreaterThan(length * 0.7);
  expect(thin).toBeLessThan(length * 1.4);
  expect(wide).toBeGreaterThan(length * 9.5);
  expect(wide).toBeLessThan(length * 11);
  expect(half).toBeGreaterThan(length * 5);
  expect(half).toBeLessThan(length * 6);
  expect((await colorsAt(page, png, [[0.5, 0.5]]))[0]).toEqual([255, 0, 0]);
  expect(await red(5)).toBeCloseTo(thin, 0);

  // where two segments meet, a see-through line is no darker than elsewhere
  const clear = (await shot({ step: 4 })).png;
  const [joint, elsewhere] = await colorsAt(page, clear, [
    [0.5, 0.5],
    [0.4, 0.5],
  ]);
  expect(joint).toEqual(elsewhere);
  expect(joint[0]).toBeGreaterThan(joint[1] + 80);
  expect(await client.inspect(scene, 3)).toMatchObject({ problems: [] });
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a wide line keeps the colors of its vertices and shows values, past the camera too", async () => {
  const { scene, say, shot } = await line(
    [
      [-2, 0, 0],
      [2, 0, 0],
    ],
    { materials: { "l/Ink": { width: 10, unlit: true } } },
    [
      [1, 0, 0],
      [0, 0, 1],
    ]
  );
  const values = await send(scene, "v.npy", npy([0, 1], [2]));
  const map = ["#ff0000", "#0000ff"];
  const far = await send(scene, "far.npy", npy([0, 0, -10, 0, 0, 90], [2, 3]));
  const camera: Camera = { position: [0, 1, 0], target: [0, 0, -1], fov: 90 };
  await say({ nodes: { "l/Path": { fields: { v: { on: "vertex", values } } } } });
  await say({ nodes: { "l/Path": { colorBy: { field: "v", map } } } });
  await say({ nodes: { "l/Path": { colorBy: null, data: { positions: far } } }, camera });
  await say({ nodes: { "l/Path": { colorBy: { field: "v", map } } } });
  await say({ nodes: { "l/Path": { data: null, colorBy: null } }, camera: ABOVE });
  const { page, errors } = await open();
  await rest(page, 6);

  const across: [number, number][] = [0.2, 0.5, 0.8].map((x) => [x, 0.5]);
  const [left, middle, right] = await colorsAt(page, (await shot({ step: 1 })).png, across);
  expect(left[0]).toBeGreaterThan(left[2] + 80);
  expect(right[2]).toBeGreaterThan(right[0] + 80);
  expect(Math.abs(middle[0] - middle[2])).toBeLessThan(12);

  const shown = await shot({ step: 3 });
  expect(shown.report.problems).toEqual([]);
  const [from, , to] = await colorsAt(page, shown.png, across);
  expect(from[0]).toBeGreaterThan(from[2] + 80);
  expect(to[2]).toBeGreaterThan(to[0] + 80);

  // just in front of the camera it is a tenth of the way along, so still nearly red
  for (const step of [4, 5]) {
    const [low] = await colorsAt(page, (await shot({ step })).png, [[0.5, 0.97]]);
    expect(low[0], `step ${step}: ${low}`).toBeGreaterThan(low[2] + 80);
  }
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a width where there is no line is a problem in words", async () => {
  const { scene } = await tell({
    materials: { "m/Steel": { width: 3 }, "m/Mark": { width: 3, overlay: true } },
    nodes    : { "m/Box": { material: { width: 3 } }, "m/Weld": { material: { width: 5 } } },
  });
  const { page } = await open();
  await rest(page, 1);
  const { png, report } = await client.shot(scene);
  expect(report.problems).toEqual([
    '"width" is for lines that a file holds, and "m/Steel" has none.',
    '"width" is for lines that a file holds, and "m/Box" has none.',
  ]);
  if (process.env.LOOK) {
    await writeFile(`${process.env.LOOK}/weld.png`, png);
  }
  await page.context().close();
});
