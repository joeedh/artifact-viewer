import { expect, test } from "vitest";

import { refsIn } from "../../src/shared/scene";
import { checkStep } from "../../src/shared/scene_check";

const file = (name: string) => ({ asset: `${"0123456789abcdef".repeat(2)}/${name}` });

test.each([
  { title: "Only a title" },
  { notes: null },
  { camera: null },
  { models: { gears: { ...file("gears.glb"), up: "z" }, old: null } },
  { models: { tri: { mesh: { positions: file("p.npy"), indices: file("i.npy") } } } },
  {
    nodes: {
      "gears/gear_2"         : { material: { color: "#d33", opacity: null }, visible: false },
      "gears/a%2Fb.001#2:0"  : { rotation: [0, 0, 0, 1], scale: 2 },
      "gears/#1"             : { position: [1, 2, 3], scale: [1, 1, -1] },
      "gears/Name with space": null,
    },
  },
  { materials: { "gears/Decal": { overlay: true }, "gears/Line": { overlay: 3, unlit: true } } },
  { camera: { frame: "gears/gear_2", from: "front-left-top", margin: 1.3 } },
  { camera: { frame: ["gears", "all"], from: [30, -90] } },
  { camera: { position: [0, 0, 5], target: [0, 0, 0], fov: 40 } },
  { camera: { frame: { node: "a", face: 3 }, radius: 0.2, from: "top", margin: 1 } },
  { camera: { frame: { point: [1, 2, 3] }, radius: 1 } },
  { notes: { a: { at: { node: "a", face: 0 }, text: "Here" } } },
  { materials: { "a/Weld": { width: 3 } }, nodes: { a: { material: { width: null } } } },
  { notes: { a: { at: { node: "gears", vertex: 7 }, text: "Here" }, b: { text: "Changed" } } },
  { render: { exposure: 1.2, background: "#ffffff", key: { direction: [1, 1, 0] } } },
  {
    nodes: {
      b: {
        fields: {
          q: { on: "face", values: file("q.npy"), faceOf: file("f.npy") },
          e: { on: "edge", values: file("v.npy"), edges: file("e.npy") },
          s: { attribute: "_STRESS" },
        },
        colorBy: [
          { field: "q", map: "viridis", range: [0, 1] },
          { field: "e", map: ["#000000", "#ffffff"], width: 3 },
        ],
      },
    },
  },
])("takes %j", (step) => {
  expect(() => checkStep(step)).not.toThrow();
});

test.each([
  [[], "A step must be an object."],
  [{}, "A step must change something, or have a title."],
  [{ colour: 1 }, "colour is not a field here."],
  [{ title: null }, "title must be text of 1 to 200 characters."],
  [{ ms: 100 }, "ms must be a number from 300 to 5000."],
  [{ models: { All: file("a.glb") } }, "The name models.All must have 1 to 64 characters"],
  [{ models: { all: file("a.glb") } }, 'cannot be "all"'],
  [{ models: { a: { file: "a.glb" } } }, "models.a.file is not a field here."],
  [{ models: { a: { asset: "a.glb" } } }, "models.a.asset must be the name the viewer gave"],
  [{ models: { a: { mesh: { positions: file("p") } } } }, 'models.a.mesh needs "indices".'],
  [{ nodes: { "a/b/c": {} } }, "write / as %2F"],
  [{ nodes: { "a/": {} } }, 'The name nodes["a/"] must be a model'],
  [{ nodes: { a: { material: { opacity: 2 } } } }, "nodes.a.material.opacity must be a number"],
  [{ nodes: { a: { material: { overlay: 4 } } } }, "nodes.a.material.overlay must be one of"],
  [{ nodes: { a: { scale: [1, 0, 1] } } }, "nodes.a.scale cannot be 0."],
  [{ nodes: { a: { position: [1, 2] } } }, "nodes.a.position must be a list of 3."],
  [{ nodes: { a: { data: { positions: null } } } }, "nodes.a.data.positions must be an object."],
  [{ nodes: { a: { data: {} } } }, "nodes.a.data must hold at least one array."],
  [{ nodes: { a: { fields: { e: { on: "edge", values: file("v") } } } } }, 'needs "edges".'],
  [
    { nodes: { a: { fields: { e: { on: "face", values: file("v"), edges: file("e") } } } } },
    "edges",
  ],
  [{ nodes: { a: { fields: { e: { attribute: "STRESS" } } } } }, 'must start with "_"'],
  [{ nodes: { a: { colorBy: { field: "q", map: "jet" } } } }, "nodes.a.colorBy.map must be one of"],
  [{ nodes: { a: { colorBy: { field: "q", map: "gray", range: [1, 1] } } } }, "the least value"],
  [{ materials: { gears: { color: "#fff" } } }, "must be a model and a material"],
  [{ camera: { frame: "a", from: "front-back" } }, "camera.from must be a side"],
  [{ camera: { frame: { node: "a" } } }, "radius"],
  [{ camera: { frame: "a", radius: 1 } }, "radius"],
  [{ camera: { frame: { node: "a" }, radius: 0 } }, "camera.radius must be"],
  [{ camera: { frame: { node: "a", vertex: 1, face: 1 }, radius: 1 } }, "camera.frame"],
  [{ notes: { a: { at: { node: "a", face: -1 }, text: "x" } } }, "notes.a.at.face must be"],
  [{ notes: { a: { at: { face: 1 }, text: "x" } } }, "notes.a.at"],
  [{ materials: { "a/Weld": { width: 21 } } }, "width must be a number from 0.5 to 20."],
  [{ camera: { frame: "a", from: [0, 91] } }, "camera.from[1] must be a number from -90 to 90."],
  [{ camera: { frame: "a", position: [0, 0, 1] } }, "camera.frame is not a field here."],
  [
    { camera: { position: [1, 1, 1], target: [1, 1, 1] } },
    "cannot have its position at its target",
  ],
  [
    { notes: { a: { at: { node: "a", vertex: 1.5 } } } },
    "notes.a.at.vertex must be a whole number",
  ],
  [{ notes: { a: { text: "x".repeat(281) } } }, "notes.a.text must be text of 1 to 280"],
  [JSON.parse('{"nodes":{"a":{"scale":1e999}}}'), "nodes.a.scale must be a number."],
  [JSON.parse('{"nodes":{"__proto__":{"visible":1}}}'), "nodes.__proto__.visible must be true"],
])("refuses %j", (step, reason) => {
  expect(() => checkStep(step)).toThrow(reason as string);
});

test("finds every file a step uses, however deep", () => {
  const step = { models: { a: file("a.glb") }, nodes: { a: { material: { map: file("m.png") } } } };
  expect(refsIn(step, "asset").map((ref) => ref.asset.slice(33))).toEqual(["a.glb", "m.png"]);
  expect(refsIn([{ file: "x" }, { file: { file: "y" } }], "file")).toHaveLength(2);
});
