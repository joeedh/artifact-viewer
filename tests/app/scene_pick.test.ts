import * as THREE from "three";
import { describe, expect, test } from "vitest";

import { placeBeside } from "../../src/app/editors/viewer/comment_place";
import { valuesOf } from "../../src/app/scene/arrays";
import {
  eyeOf,
  frame,
  project,
  rayThrough,
  throughView,
  type Orbit,
  type Ray,
} from "../../src/app/scene/camera";
import { SceneModel } from "../../src/app/scene/model";
import { pick, placeOf } from "../../src/app/scene/pick";
import { Player } from "../../src/app/scene/player";
import { Shape, type MeshField } from "../../src/app/scene/shape";
import { History } from "../../src/app/scene/state";
import type { Vec3 } from "../../src/shared/scene";

const near = (a: readonly number[], b: readonly number[], digits = 5) =>
  a.forEach((n, i) => expect(n).toBeCloseTo(b[i], digits));

test("a ray goes through the points that are drawn where it starts from", () => {
  const points: Vec3[] = [
    [0, 0, 0],
    [1.5, -0.7, 0.4],
    [-2, 1, 1],
  ];
  const views: Orbit[] = [
    { target: [0, 0, 0], yaw: 0.6, pitch: 0.4, distance: 9, fov: 32 },
    { target: [1, 2, -1], yaw: 2.8, pitch: Math.PI / 2, distance: 14, fov: 75 },
    { target: [0, 0, 0], yaw: -1, pitch: -1.2, distance: 6, fov: 20 },
  ];
  const offsets = [
    { scale: 1, x: 0, y: 0 },
    { scale: 3.7, x: -410, y: 95 },
    { scale: 0.4, x: 33, y: -12 },
  ];
  for (const size of [
    { width: 900, height: 500 },
    { width: 375, height: 640 },
  ]) {
    for (const orbit of views) {
      for (const offset of offsets) {
        for (const point of points) {
          const { from, way } = rayThrough(
            project(point, orbit, size, offset)!,
            orbit,
            size,
            offset
          );
          near(from, eyeOf(orbit));
          expect(Math.hypot(...way)).toBeCloseTo(1);
          const distance = Math.hypot(...point.map((n, i) => n - from[i]));
          near(
            from.map((n, i) => n + way[i] * distance),
            point
          );
        }
      }
    }
  }
});

test("a comment's view shows the same things in a picture of any size", () => {
  const view = {
    target  : [0.5, 0, 1] as Vec3,
    yaw     : 0.7,
    pitch   : 0.5,
    distance: 6,
    fov     : 40,
    size    : [900, 600] as [number, number],
    zoom    : 2.5,
    pan     : [-700, -320] as [number, number],
  };
  const seen = { scale: 2.5, x: -700, y: -320 };
  // the same shape, wider, taller, and turned on its side, as from a computer to a phone
  for (const [width, height] of [
    [900, 600],
    [450, 300],
    [1600, 600],
    [900, 2000],
    [375, 500],
  ]) {
    const { orbit, offset } = throughView(view, { width, height }, "y");
    const fit = Math.min(width / 900, height / 600);
    for (const point of [
      [0, 0, 0],
      [1, 0.4, 0.8],
      [-0.6, 0.2, 1.5],
    ] as Vec3[]) {
      const before = project(point, orbit, { width: 900, height: 600 }, seen)!;
      const after = project(point, orbit, { width, height }, offset)!;
      expect(after.x - width / 2).toBeCloseTo((before.x - 450) * fit);
      expect(after.y - height / 2).toBeCloseTo((before.y - 300) * fit);
    }
  }
  expect(throughView(view, { width: 9, height: 6 }, "z").orbit.target).toEqual([0.5, 1, -0]);
});

const down: Ray = { from: [0.3, 5, 0.2], way: [0, -1, 0] };

/** A square of 2 by 2 that faces up, at a height. */
function sheet(y: number, material: THREE.MeshBasicMaterialParameters = {}) {
  const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(material));
  mesh.position.y = y;
  return mesh;
}

function overlay(y: number, layer: number) {
  return sheet(y, { polygonOffset: true, polygonOffsetFactor: -layer });
}

function rootOf(...objects: THREE.Object3D[]) {
  const root = new THREE.Group();
  root.add(...objects);
  root.updateMatrixWorld(true);
  return root;
}

describe("picking", () => {
  test("takes the nearest solid surface, and a faded one only where there is no other", () => {
    const [glass, plate, floor] = [sheet(2, { opacity: 0.3 }), sheet(1), sheet(0)];
    expect(pick(rootOf(glass, plate, floor), down)?.object).toBe(plate);
    expect(pick(rootOf(glass), down)?.object).toBe(glass);
    const wires = sheet(2, { wireframe: true });
    expect(pick(rootOf(wires, plate), down)?.object).toBe(plate);
    expect(pick(rootOf(wires), down)?.object).toBe(wires);
  });

  test("never takes what is not seen", () => {
    const [clear, hidden, floor] = [sheet(2, { opacity: 0 }), sheet(1), sheet(0)];
    hidden.visible = false;
    expect(pick(rootOf(clear, hidden, floor), down)?.object).toBe(floor);
    expect(pick(rootOf(clear, hidden), down)).toBeUndefined();
  });

  test("prefers an overlay to what it lies in, and only to that", () => {
    const plate = sheet(1);
    for (const layer of [1, 2, 3]) {
      // a little under the plate, as rounding can put it
      const mark = overlay(1 - 1e-6, layer);
      expect(pick(rootOf(plate, mark), down)?.object).toBe(mark);
    }
    const [first, second] = [overlay(1, 1), overlay(1, 2)];
    expect(pick(rootOf(second, first, plate), down)?.object).toBe(second);
    expect(pick(rootOf(first, second, plate), down)?.object).toBe(second);
    const under = overlay(0.9, 3);
    expect(pick(rootOf(plate, under), down)?.object).toBe(plate);
  });
});

/** A model that is one mesh, whose two triangles are numbered 0 and 1. */
function modelOf(mesh: THREE.Mesh) {
  const nodes = { names: ["Sheet"], of: new Map<THREE.Object3D, number>([[mesh, 0]]) };
  const root = new THREE.Group();
  root.add(mesh);
  return new SceneModel("1", "m", {
    root,
    clips: [],
    nodes,
    materials: { names: [], of: new Map() },
  });
}

describe("naming a place", () => {
  test("gives the point in the mesh's own axes, in a scene with Z up too", () => {
    const model = modelOf(sheet(1));
    model.object.position.set(4, 0, 0);
    // the scene's Z is up, and the file's Y
    model.stand("y", "z");
    const root = rootOf(model.object);
    root.rotation.x = -Math.PI / 2;
    root.updateMatrixWorld(true);
    const hit = pick(root, { from: [4.3, 5, 0.2], way: [0, -1, 0] })!;
    const place = placeOf(hit, [model], new Map())!;
    expect(place.at.node).toBe("m/Sheet");
    near(place.at.point, [0.3, 0, 0.2]);
    expect(place.hit).toEqual({ face: hit.faceIndex });
  });

  test("names one mesh of a node that has several", () => {
    const [low, high] = [sheet(0), sheet(1)];
    const node = new THREE.Group();
    node.add(low, high);
    const root = new THREE.Group();
    root.add(node);
    const model = new SceneModel("1", "m", {
      root,
      clips    : [],
      nodes    : { names: ["Two"], of: new Map([[node, 0]]) },
      materials: { names: [], of: new Map() },
    });
    const hit = pick(rootOf(model.object), down)!;
    expect(placeOf(hit, [model], new Map())!.at.node).toBe("m/Two:1");
  });

  test("gives the place on the copy that was hit", () => {
    const { geometry, material } = sheet(0);
    const copies = new THREE.InstancedMesh(geometry, material, 2);
    copies.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 0, 0));
    copies.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-10, 3, 0));
    const model = modelOf(copies);
    const hit = pick(rootOf(model.object), { from: [-9.5, 9, 0.25], way: [0, -1, 0] })!;
    near(placeOf(hit, [model], new Map())!.at.point, [-9.5, 3, 0.25]);
  });

  test("numbers faces as given and reads each field there, also where vertices were split", () => {
    const mesh = sheet(0);
    const given: THREE.BufferGeometry = mesh.geometry;
    const field = (name: string, on: MeshField["on"], numbers: number[], faceOf?: number[]) => ({
      name,
      on,
      values: valuesOf(Float64Array.from(numbers)),
      ...(faceOf ? { faceOf: Uint32Array.from(faceOf) } : {}),
    });
    const x = [...given.attributes.position.array].filter((_, i) => i % 3 === 0);
    const byFace = field("face", "face", [7, 9]);
    const fields = [
      byFace,
      field("grouped", "face", [1, 2, 30], [2, 0]),
      field("x", "vertex", x),
      field(
        "corner",
        "corner",
        [...given.index!.array].map((vertex) => 100 + x[vertex])
      ),
      field("none", "face", [NaN, NaN]),
      field("endless", "vertex", [Infinity, 0, Infinity, Infinity]),
    ];
    const model = modelOf(mesh);
    const part = model.meshes.get(mesh)!;
    const shape = new Shape("split", given, false, byFace);
    expect(shape.drawn.index).toBeNull();
    for (const drawn of [given, shape.drawn]) {
      (mesh as THREE.Mesh).geometry = drawn;
      for (const [at, face, grouped] of [
        [[-0.6, -0.6], 0, 30],
        [[0.6, 0.6], 1, 1],
      ] as const) {
        const hit = pick(rootOf(model.object), { from: [at[0], 5, at[1]], way: [0, -1, 0] })!;
        const { values, ...rest } = placeOf(hit, [model], new Map([[part, fields]]))!.hit;
        expect(rest).toEqual({ face });
        expect(Object.keys(values!).sort()).toEqual(["corner", "face", "grouped", "x"]);
        expect(values).toMatchObject({ face: [7, 9][face], grouped });
        near([values!.x, values!.corner], [at[0], 100 + at[0]], 3);
      }
    }
  });
});

test("the clock waits for a comment, and then goes on with the steps that came", () => {
  const history = new History("y");
  const player = new Player(history);
  history.add({ ms: 400 });
  player.toEnd();
  for (let i = 0; i < 3; i++) {
    history.add({ ms: 400 });
  }
  player.tick(0);
  player.tick(100);
  expect(player.frame.fraction).toBeLessThan(1);
  player.stepsWait = true;
  player.finish();
  expect([player.step, player.frame.fraction, player.moving]).toEqual([2, 1, false]);
  player.tick(5000);
  player.catchUp();
  expect([player.step, player.live]).toEqual([2, true]);
  player.stepsWait = false;
  for (let i = 0; i < 20; i++) {
    player.tick(100);
  }
  expect([player.step, player.frame.fraction]).toEqual([4, 1]);

  // the end of a step that is played, and not of the whole
  player.play();
  player.tick(100);
  player.finish();
  expect([player.step, player.playing, player.live]).toEqual([1, false, false]);
});

test("a form stands beside what it is about, and stays in the stage", () => {
  const form = { width: 300, height: 200 };
  const room = { width: 1000, height: 600 };
  const at = (x: number, y: number, width = 0, height = 0) => ({ x, y, width, height });
  const inside = ({ left, top }: { left: number; top: number }, size = room) =>
    left >= 0 && top >= 0 && left + 300 <= size.width && top + 200 <= size.height;
  expect(placeBeside(at(100, 300), form, room).left).toBeGreaterThan(100);
  expect(placeBeside(at(900, 300), form, room).left + 300).toBeLessThan(900);
  expect(placeBeside(at(100, 300, 200, 40), form, room).left).toBeGreaterThan(300);
  for (const x of [0, 500, 1000]) {
    for (const y of [0, 300, 600]) {
      expect(inside(placeBeside(at(x, y), form, room))).toBe(true);
    }
  }
  const narrow = { width: 420, height: 600 };
  const under = placeBeside(at(210, 100), form, narrow);
  expect(under.top).toBeGreaterThan(100);
  expect(inside(under, narrow)).toBe(true);
  expect(placeBeside(at(210, 500), form, narrow).top + 200).toBeLessThan(500);
  expect(inside(placeBeside(undefined, form, room))).toBe(true);
});

test("a framed scene is hit in the middle of the picture", () => {
  const orbit = frame([-1, 0, -1, 1, 0, 1], [30, 50], 1.5);
  const ray = rayThrough({ x: 450, y: 300 }, orbit, { width: 900, height: 600 });
  near(pick(rootOf(sheet(0)), ray)!.point.toArray(), [0, 0, 0]);
});
