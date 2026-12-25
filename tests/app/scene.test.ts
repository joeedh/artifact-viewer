import { describe, expect, test } from "vitest";

import type { SceneStep } from "../../src/shared/scene";
import { addressesFor, modelOf } from "../../src/app/scene/addresses";
import { axesOf, directionOf, frame, mixOrbits, orbitOf, reach } from "../../src/app/scene/camera";
import {
  mixLooks,
  mixQuaternions,
  type Look,
  type Part,
  type NodeLook,
} from "../../src/app/scene/look";
import { Player } from "../../src/app/scene/player";
import { History, holdOf } from "../../src/app/scene/state";

function history(...steps: SceneStep[]) {
  const made = new History("y");
  steps.forEach((step) => made.add(step));
  return made;
}

const ref = (asset: string) => ({ asset });
const near = (a: readonly number[], b: readonly number[]) =>
  a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 6));

describe("folding steps", () => {
  test("lays each step over the last, and null takes a value away", () => {
    const h = history(
      {
        models: { a: ref("1/a.glb") },
        nodes : { "a/x": { visible: false, material: { color: "#f00", opacity: 0.5 } } },
        render: { exposure: 2, environment: 0.5 },
      },
      { nodes: { "a/x": { material: { color: null } } }, render: { exposure: null } },
      { nodes: { "a/x": null } }
    );
    expect(h.state(1).nodes["a/x"]).toEqual({
      visible : false,
      material: { color: "#f00", opacity: 0.5 },
    });
    expect(h.state(2).nodes["a/x"]).toEqual({ visible: false, material: { opacity: 0.5 } });
    expect(h.state(2).render).toEqual({ environment: 0.5 });
    expect({ ...h.state(3).nodes }).toEqual({});
    // going back gives what was there
    expect(h.state(1).nodes["a/x"].material).toEqual({ color: "#f00", opacity: 0.5 });
    const { models } = h.state(2);
    expect(h.state(3).models).toBe(models);
  });

  test("replaces cameras, fields and colors by value whole", () => {
    const h = history(
      {
        camera: { frame: "a", from: "left" },
        nodes : { a: { colorBy: { field: "f", map: "gray", range: [0, 1] } } },
        notes : { n: { at: { node: "a", vertex: 3 }, text: "one" } },
      },
      {
        camera: { position: [0, 0, 5], target: [0, 0, 0] },
        nodes : { a: { colorBy: { field: "g", map: "gray" } } },
        notes : { n: { at: { point: [1, 2, 3] } } },
      }
    );
    const state = h.state(2);
    expect(state.camera).toEqual({ position: [0, 0, 5], target: [0, 0, 0] });
    expect(state.nodes.a.colorBy).toEqual({ field: "g", map: "gray" });
    expect(state.notes.n).toEqual({ at: { point: [1, 2, 3] }, text: "one" });
  });

  test("a name such as __proto__ is a name like any other", () => {
    const step = JSON.parse('{"nodes":{"__proto__":{"visible":false}}}') as SceneStep;
    const { nodes } = history(step).state(1);
    expect(Object.keys(nodes)).toEqual(["__proto__"]);
    expect(({} as { visible?: boolean }).visible).toBeUndefined();
  });

  test("remembers a model that was taken away, whose settings may stay", () => {
    const h = history(
      { models: { a: ref("1/a.glb") }, nodes: { a: { visible: true } } },
      { models: { a: null, b: null } }
    );
    const { models, known, nodes } = h.state(2);
    expect([Object.keys(models), Object.keys(known), Object.keys(nodes)]).toEqual([
      [],
      ["a"],
      ["a"],
    ]);
  });

  test("a camera that names no side keeps the last one's", () => {
    const h = history(
      { camera: { frame: "a", from: "left" } },
      { camera: { frame: "b" } },
      { camera: { position: [0, 5, 0], target: [0, 0, 0] } },
      { camera: { frame: "b" } }
    );
    expect(h.state(2).direction).toEqual([-90, 0]);
    expect(h.state(4).direction[1]).toBeCloseTo(90);
  });

  test("gives the same state from a checkpoint as from the start", () => {
    const h = history(
      ...Array.from({ length: 200 }, (_, i) => ({ render: { exposure: i / 100 } }))
    );
    expect(h.state(200).render.exposure).toBe(1.99);
    expect(h.state(65).render.exposure).toBe(0.64);
    expect(h.state(64).render.exposure).toBe(0.63);
    expect(h.state(0).render).toEqual({});
  });

  test("stays as long as the words take to read", () => {
    expect(holdOf({ title: "Short" })).toBe(1500);
    expect(holdOf({ title: "x".repeat(100) })).toBe(6000);
    expect(holdOf({ title: "x".repeat(100), hold: 10 })).toBe(10);
  });
});

describe("cameras", () => {
  test("sides are where they are said to be", () => {
    expect(directionOf("front")).toEqual([0, 0]);
    expect(directionOf("right")[0]).toBeCloseTo(90);
    expect(directionOf("top")[1]).toBeCloseTo(90);
    near(directionOf("front-left"), [-45, 0]);
    // the front of a Z-up scene is -Y, and its right is +X
    const z = (position: [number, number, number]) => orbitOf({ position, target: [0, 0, 0] }, "z");
    expect(z([0, -3, 0])).toMatchObject({ distance: 3 });
    expect(z([0, -3, 0]).yaw).toBeCloseTo(0);
    expect(z([3, 0, 0]).yaw).toBeCloseTo(Math.PI / 2);
    expect(z([0, 0, 3]).pitch).toBeCloseTo(Math.PI / 2);
  });

  test("a framed box is all in view, and touches the margin", () => {
    const points: number[] = [];
    for (let i = 0; i < 8; i++) {
      points.push(i & 1 ? 4 : -1, i & 2 ? 2 : 0, i & 4 ? 7 : 3);
    }
    for (const direction of [
      [0, 0],
      [37, 20],
      [90, 90],
      [200, -60],
    ] as const) {
      for (const aspect of [0.5, 1, 2.2]) {
        const orbit = frame(points, direction, aspect, 1);
        const { right, up, back } = axesOf(orbit.yaw, orbit.pitch);
        const { across, up: high } = reach(orbit.fov, aspect);
        let most = 0;
        for (let i = 0; i < points.length; i += 3) {
          const p = [0, 1, 2].map((k) => points[i + k] - orbit.target[k]);
          const dot = (axis: readonly number[]) => p.reduce((sum, n, k) => sum + n * axis[k], 0);
          const depth = orbit.distance - dot(back);
          expect(depth).toBeGreaterThan(0);
          const shares = [Math.abs(dot(right)) / across, Math.abs(dot(up)) / high];
          most = Math.max(most, ...shares.map((n) => n / depth));
        }
        expect(most).toBeCloseTo(1, 6);
      }
    }
  });

  test("a move turns the shorter way", () => {
    const orbit = (yaw: number, distance = 1) => ({
      target: [0, 0, 0] as [number, number, number],
      yaw,
      pitch: 0,
      distance,
      fov: 32,
    });
    const half = mixOrbits(orbit(3), orbit(-3, 4), 0.5);
    expect(Math.abs(Math.cos(half.yaw))).toBeCloseTo(1);
    expect(half.distance).toBeCloseTo(2);
  });
});

test("names are escaped, and numbered where they repeat or are missing", () => {
  expect(addressesFor("m", ["Bolt", "a/b#2:1%", "Bolt", undefined, "", "Bolt"])).toEqual([
    "m/Bolt",
    "m/a%2Fb%232%3A1%25",
    "m/Bolt#2",
    "m/#1",
    "m/#2",
    "m/Bolt#3",
  ]);
  expect(modelOf("m/a%2Fb:1")).toBe("m");
  expect(modelOf("m:0")).toBe("m");
});

describe("mixing looks", () => {
  const base: NodeLook = {
    visible   : true,
    position  : [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    scale     : [1, 1, 1],
  };
  const part: Part<NodeLook> = { model: "m", base };
  const look = (nodes: NodeLook | undefined, models = ["m"], distance = 1): Look => ({
    models  : new Set(models),
    nodes   : new Map(nodes ? [[part, nodes]] : []),
    surfaces: new Map(),
    shapes  : new Map(),
    tints   : [],
    render: {
      exposure       : 1,
      background     : [0, 0, 0],
      backgroundAlpha: 0,
      environment    : 1,
      key            : [0, 1, 0],
      keyStrength    : 1,
    },
    orbit   : { target: [0, 0, 0], yaw: 0, pitch: 0, distance, fov: 32 },
    notes   : new Map(),
    problems: [],
  });

  test("blends from the file's own value, and hides at the end", () => {
    const moved = { ...base, visible: false, position: [2, 0, 0] as [number, number, number] };
    const half = mixLooks(look(undefined), look(moved), 0.5).nodes.get(part)!;
    expect(half.position).toEqual([1, 0, 0]);
    expect(half.visible).toBe(true);
    const end = look(moved);
    expect(mixLooks(look(undefined), end, 1)).toBe(end);
  });

  test("a model that comes has its look at once, and one that goes keeps it", () => {
    const moved = { ...base, position: [2, 0, 0] as [number, number, number] };
    const comes = mixLooks(look(undefined, []), look(moved, ["m"], 9), 0.1);
    expect(comes.nodes.get(part)).toBe(moved);
    // there is nothing to move the camera past
    expect(comes.orbit.distance).toBe(9);
    const goes = mixLooks(look(moved), look(undefined, []), 0.9);
    expect(goes.nodes.get(part)).toBe(moved);
    expect(goes.models.has("m")).toBe(true);
  });

  test("a turn goes the short way", () => {
    const about = (degrees: number) => {
      const half = (degrees * Math.PI) / 360;
      return [0, Math.sin(half), 0, Math.cos(half)] as [number, number, number, number];
    };
    const middle = mixQuaternions(about(350), about(10), 0.5);
    expect(Math.abs(middle[3])).toBeCloseTo(1);
  });
});

describe("the player", () => {
  const step = (n: number): SceneStep => ({ title: `${n}`, ms: 1000, hold: 500 });
  const steps = (n: number) => Array.from({ length: n }, (_, i) => step(i + 1));

  function opened(n: number) {
    const h = history(...steps(n));
    const player = new Player(h);
    player.toEnd();
    return { h, player };
  }

  test("opens still, live and at the newest step", () => {
    const { player } = opened(3);
    expect([player.step, player.live, player.moving, player.length]).toEqual([
      3,
      true,
      false,
      4000,
    ]);
    expect(player.frame).toEqual({ from: 2, to: 3, fraction: 1 });
  });

  test("plays from the first step, holds, and is live again at the end", () => {
    const { player } = opened(3);
    player.play();
    expect([player.step, player.live, player.playing]).toEqual([1, false, true]);
    player.tick(500);
    expect(player.frame).toEqual({ from: 0, to: 1, fraction: 0.5 });
    player.tick(700);
    expect(player.frame).toEqual({ from: 0, to: 1, fraction: 1 });
    player.tick(400);
    expect(player.frame.to).toBe(2);
    player.tick(5000);
    expect([player.step, player.live, player.playing, player.moving]).toEqual([
      3,
      true,
      false,
      false,
    ]);
  });

  test("shows steps that come while live one by one, without holds", () => {
    const { h, player } = opened(1);
    h.add(step(2));
    h.add(step(3));
    expect(player.moving).toBe(true);
    player.tick(0);
    expect(player.step).toBe(2);
    player.tick(1000);
    expect(player.step).toBe(3);
    player.tick(1000);
    expect([player.step, player.moving, player.time]).toEqual([3, false, player.length]);
  });

  test("takes many waiting steps in one move", () => {
    const { h, player } = opened(1);
    steps(7).forEach((one) => h.add(one));
    player.tick(0);
    expect(player.step).toBe(8);
    player.tick(700);
    expect(player.moving).toBe(false);
  });

  test("a page that was hidden catches up in one move", () => {
    const { h, player } = opened(1);
    h.add(step(2));
    h.add(step(3));
    player.catchUp();
    expect(player.step).toBe(3);
  });

  test("stepping and scrubbing leave live, and new steps then wait", () => {
    const { h, player } = opened(3);
    player.stepBy(-1);
    expect([player.step, player.live]).toEqual([2, false]);
    player.tick(1000);
    expect(player.frame).toMatchObject({ to: 2, fraction: 1 });
    h.add(step(4));
    expect([player.step, player.moving]).toEqual([2, false]);
    player.seek(player.length);
    expect([player.step, player.live]).toEqual([4, false]);
    player.goLive();
    expect([player.live, player.moving]).toEqual([true, false]);
  });

  test("quick presses each count, even while a move is under way", () => {
    const { player } = opened(5);
    player.stepBy(-1);
    player.stepBy(-1);
    player.stepBy(-1);
    expect(player.step).toBe(2);
    player.stepBy(-1);
    player.stepBy(-1);
    expect(player.step).toBe(1);
  });

  test("a scrub that is taken back leaves the clock as it was", () => {
    const { player } = opened(3);
    const saved = player.save();
    player.seek(100);
    player.restore(saved);
    expect([player.step, player.live, player.time]).toEqual([3, true, 4000]);
  });

  test("an empty scene is still", () => {
    const { player } = opened(0);
    expect([player.step, player.moving, player.length]).toEqual([0, false, 0]);
    expect(player.frame).toEqual({ from: 0, to: 0, fraction: 1 });
  });
});
