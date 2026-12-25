import { expect, test } from "vitest";

import { colorTable } from "../../src/app/scene/colormaps";
import type { Camera, SceneStep } from "../../src/shared/scene";
import { npy, sheet } from "./scene_arrays";
import {
  client,
  colorsAt,
  facts,
  name,
  open,
  picture,
  rest,
  seek,
  send,
  tell,
  useBench,
} from "./scene_bench";

// meshes from arrays, and colors for values, in a real browser

useBench();

const SIZE = { width: 400, height: 400 };
// well inside the lower right and the upper left triangle of a sheet seen from above
const LOWER: [number, number] = [0.65, 0.65];
const UPPER: [number, number] = [0.35, 0.35];

const colorOf = (map: Parameters<typeof colorTable>[0], share: number) => [
  ...colorTable(map)
    .slice(Math.round(share * 255) * 4)
    .slice(0, 3),
];

function expectColor(found: number[], wanted: number[]) {
  const apart = Math.max(...found.map((n, i) => Math.abs(n - wanted[i])));
  expect(apart, `${found} is not ${wanted}`).toBeLessThanOrEqual(3);
}

/** A scene with a square of two triangles in it, seen from above. */
async function square(camera: Camera = { frame: "s", from: "top", margin: 1.6 }) {
  const scene = { name, version: (await client.newScene({ name, up: "z" })).version };
  const { positions, indices } = sheet(1);
  const mesh = {
    positions: await send(scene, "positions.npy", npy(positions, [4, 3])),
    indices  : await send(scene, "indices.npy", npy(indices, [2, 3], "<i8")),
  };
  const say = (step: SceneStep) => client.addStep(scene, { ms: 300, ...step });
  await say({
    models: { s: { mesh } },
    nodes : { s: { material: { unlit: true } } },
    camera,
  });
  return { scene, say, positions };
}

test("each face has the color of its own value, and none is grey", async () => {
  const { scene, say } = await square();
  const quality = await send(scene, "quality.npy", npy([10, 20], [2], "<f8"));
  const holes = await send(scene, "holes.npy", npy([NaN, 1], [2]));
  await say({
    nodes: {
      s: {
        fields: {
          quality: { on: "face", values: quality },
          holes  : { on: "face", values: holes },
        },
        colorBy: { field: "quality", map: "viridis" },
      },
    },
  });
  await say({ nodes: { s: { colorBy: { field: "quality", map: "magma", range: [0, 40] } } } });
  await say({ nodes: { s: { colorBy: { field: "holes", map: "viridis" } } } });
  await say({ nodes: { s: { colorBy: { field: "holes", map: "categories" } } } });
  const { page, errors } = await open();
  await rest(page, 5);
  const seen = async (step: number) => {
    const { png, report } = await client.shot(scene, { step, ...SIZE });
    expect(report.problems).toEqual([]);
    return colorsAt(page, png, [LOWER, UPPER]);
  };
  const whole = await seen(2);
  expectColor(whole[0], colorOf("viridis", 0));
  expectColor(whole[1], colorOf("viridis", 1));
  const ranged = await seen(3);
  expectColor(ranged[0], colorOf("magma", 0.25));
  expectColor(ranged[1], colorOf("magma", 0.5));
  expectColor((await seen(4))[0], [112, 112, 112]);
  expectColor((await seen(5))[1], [0xf4, 0x72, 0x30]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("light does not change the colors for values, and the shape still shows", async () => {
  const { scene, say } = await square();
  const values = await send(scene, "values.npy", npy([10, 20], [2]));
  const metal = { unlit: null, metalness: 1, roughness: 0.1, emissive: "#ff0000" };
  const node = {
    material: metal,
    fields  : { q: { on: "face" as const, values } },
    colorBy : { field: "q", map: "viridis" as const, range: [0, 40] as [number, number] },
  };
  await say({ nodes: { s: node }, render: { exposure: 3 } });
  await say({ camera: { frame: "s", from: "bottom", margin: 1.6 } });
  await say({ camera: { frame: "s", from: [0, 20], margin: 1.6 } });
  await say({ nodes: { s: { colorBy: null } } });
  const { page, errors } = await open();
  await rest(page, 5);
  const seen = async (step: number, at: [number, number]) =>
    (await colorsAt(page, (await client.shot(scene, { step, ...SIZE })).png, [at]))[0];
  const wanted = colorOf("viridis", 0.25);
  expectColor(await seen(2, LOWER), wanted);
  expectColor(await seen(3, [0.65, 0.35]), wanted);
  // seen at a slant it is darker, by the same share in each part of the color
  const slanted = await seen(4, [0.6, 0.53]);
  const shares = slanted.map((n, i) => (n / wanted[i]) ** 2.2);
  expect(Math.max(...shares)).toBeLessThan(0.8);
  expect(Math.max(...shares) - Math.min(...shares)).toBeLessThan(0.06);
  // and once the values are gone, the light is back
  expect((await seen(5, [0.6, 0.53]))[0]).toBeGreaterThan(200);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("a legend says what the colors mean, on the screen and in shots", async () => {
  const { scene, say } = await square();
  const values = await send(scene, "values.npy", npy([0, 1, 2, 3], [4]));
  await say({
    nodes: {
      s: {
        fields : { stress: { on: "vertex", values } },
        colorBy: { field: "stress", map: ["#ff0000", "#00ff00"] },
      },
    },
  });
  await say({ nodes: { s: { colorBy: null } } });
  const { page, errors } = await open();
  await rest(page, 3);
  // in the middle of the legend's bar, whose ends are red and green
  const left: [number, number] = [(400 - 8 - 160) / 400, 37 / 400];
  const right: [number, number] = [(400 - 8 - 16) / 400, 37 / 400];
  const { png } = await client.shot(scene, { step: 2, ...SIZE });
  const [red, green] = await colorsAt(page, png, [left, right]);
  expect(red[0]).toBeGreaterThan(200);
  expect(green[1]).toBeGreaterThan(200);
  const { png: plain } = await client.shot(scene, { step: 3, ...SIZE });
  const [paper] = await colorsAt(page, plain, [left]);
  expect(Math.max(...paper) - Math.min(...paper)).toBeLessThan(20);

  await seek(page, 2);
  await rest(page, 2);
  const words = page.locator("artifact-stage-x").getByLabel("Notes");
  await expect.poll(() => words.textContent()).toBe("Colors show stress, from 0 to 3.");
  expect(errors).toEqual([]);
  await page.context().close();
});

test("colors given to the vertices replace the plain color", async () => {
  const { scene, say } = await square();
  const red = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? 255 : 0));
  const colors = await send(scene, "red.npy", npy(red, [4, 3], "|u1"));
  await say({ nodes: { s: { data: { colors } } } });
  await say({ nodes: { s: { data: null } } });
  const { page, errors } = await open();
  await rest(page, 3);
  const seen = async (step: number) =>
    (await colorsAt(page, (await client.shot(scene, { step, ...SIZE })).png, [LOWER]))[0];
  expectColor(await seen(2), [255, 0, 0]);
  expectColor(await seen(3), [0xb4, 0xbc, 0xc0]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("lines over the edges show their values", async () => {
  const { scene, say } = await square();
  const values = await send(scene, "seam.npy", npy([1], [1]));
  const edges = await send(scene, "edges.npy", npy([0, 3], [1, 2], "<i4"));
  await say({
    nodes: {
      s: {
        fields : { seam: { on: "edge", values, edges } },
        colorBy: { field: "seam", map: ["#ff00ff", "#ff00ff"], width: 9 },
      },
    },
  });
  const { page, errors } = await open();
  await rest(page, 2);
  const { png, report } = await client.shot(scene, SIZE);
  expect(report.problems).toEqual([]);
  const [middle, beside] = await colorsAt(page, png, [[0.5, 0.5], LOWER]);
  expectColor(middle, [255, 0, 255]);
  expect(beside[1]).toBeGreaterThan(100);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("moving a mesh's points shows the places between, and the same picture on going back", async () => {
  // a camera that does not follow the sheet
  const camera: Camera = { position: [1, 0.5, 6], target: [1, 0.5, 0], fov: 32 };
  const { scene, say, positions } = await square(camera);
  const away = positions.map((n, i) => (i % 3 === 0 ? n + 1 : n));
  const moved = await send(scene, "moved.npy", npy(away, [4, 3]));
  await say({ ms: 2000, nodes: { s: { data: { positions: moved } } } });
  const { page, errors } = await open();
  await rest(page, 2);
  const inspected = await client.inspect(scene);
  expect(inspected.models.s.bounds).toEqual([
    [1, 0, 0],
    [2, 1, 0],
  ]);
  expect((await client.inspect(scene, 1)).models.s.bounds![0]).toEqual([0, 0, 0]);
  const second = await picture(page);
  await seek(page, 1);
  await rest(page, 1);
  const first = await picture(page);
  expect(first.equals(second)).toBe(false);

  // halfway through the step the sheet is in between
  await page.evaluate(() => {
    const find = (root: any): any => {
      for (const child of [...(root.shadowRoot ?? root).children]) {
        const found = child.body?.scene ?? find(child);
        if (found) {
          return found;
        }
      }
    };
    const scene = find((window as any).C.state.screen);
    scene.seek(scene.stops[1] - 1000);
    (window as any).found = scene;
  });
  await page.waitForTimeout(500);
  const x = await page.evaluate(() => {
    const { min, max } = (window as any).found.world.boundsOf();
    return [min.x, max.x];
  });
  const across = 2 * 6 * Math.tan((16 * Math.PI) / 180);
  const places = [0.25, 0.75, 1.25, 1.75].map((at): [number, number] => [
    0.5 + (at - 1) / across,
    0.5,
  ]);
  const covers = async (png: Buffer) =>
    (await colorsAt(page, png, places)).map(([red]) => red > 160);
  expect(await covers(first)).toEqual([true, true, false, false]);
  expect(await covers(await picture(page))).toEqual([false, true, true, false]);
  expect(await covers(second)).toEqual([false, false, true, true]);
  // the box is round both ends, so that nothing is cut off on the way
  expect(x).toEqual([0, 2]);

  await seek(page, 2);
  await rest(page, 2);
  expect((await picture(page)).equals(second)).toBe(true);
  await seek(page, 1);
  await rest(page, 1);
  expect((await picture(page)).equals(first)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

test("new points for one node leave another that shares its mesh", async () => {
  const { scene } = await tell({ title: "As it is" });
  const before = (await open()).page;
  await rest(before, 1);
  const report = await client.inspect(scene);
  const box = report.models.m.parts.find(({ address }) => address === "m/Box")!;
  expect(box.vertices).toBe(24);
  const point = await send(scene, "point.npy", npy(Array(72).fill(0), [24, 3]));
  await client.addStep(scene, {
    ms   : 300,
    nodes: { "m/Box": { data: { positions: point } }, "m/Post": { data: { positions: point } } },
  });
  const { models, problems } = await client.inspect(scene);
  const boundsOf = (address: string, { parts } = models.m) =>
    parts.find((part) => part.address === address)!.bounds;
  expect(boundsOf("m/Box")![0]).toEqual(boundsOf("m/Box")![1]);
  expect(boundsOf("m/Box#2")).toEqual(boundsOf("m/Box#2", report.models.m));
  expect(problems).toEqual([
    '"data" is for one mesh, and "m/Post" has 2. Name one of the nodes that inspect lists.',
  ]);
  await before.context().close();
});

test("says which values do not fit, and draws the plain color", async () => {
  const { scene, say } = await square();
  const three = await send(scene, "three.npy", npy([1, 2, 3], [3]));
  const text = await send(scene, "text.npy", Buffer.from("these are words, not numbers"));
  await say({
    nodes: {
      s: {
        fields : { stress: { on: "vertex", values: three }, words: { on: "face", values: text } },
        colorBy: { field: "stress", map: "viridis" },
      },
    },
  });
  await say({ nodes: { s: { colorBy: { field: "strain", map: "viridis" } } } });
  const halves = await send(scene, "halves.npy", npy([0.5, 1], [2]));
  await say({
    nodes: {
      s: {
        fields : { stress: null, words: null, part: { on: "face", values: halves } },
        colorBy: { field: "part", map: "categories" },
      },
    },
  });
  const { page, errors } = await open();
  await rest(page, 4);
  expect((await client.shot(scene, SIZE)).report.problems).toEqual([
    'The colors of "s": "part" has values that are not whole, and "categories" needs whole ones.',
  ]);
  await seek(page, 3);
  await rest(page, 3);
  expect(await facts(page)).toContain('The field "stress" of "s": It has 3 values');
  const { png, report } = await client.shot(scene, { step: 2, ...SIZE });
  expect(report.problems).toEqual([
    'The field "stress" of "s": It has 3 values, and there are 4 vertices.',
    'The field "words" of "s": "text.npy" could not be read. It is not a NumPy .npy file.',
  ]);
  const [color] = await colorsAt(page, png, [LOWER]);
  expectColor(color, [0xb4, 0xbc, 0xc0]);
  expect((await client.shot(scene, { step: 3, ...SIZE })).report.problems).toContain(
    'The colors of "s": There is no field "strain".'
  );
  expect(errors).toEqual([]);
  await page.context().close();
});
