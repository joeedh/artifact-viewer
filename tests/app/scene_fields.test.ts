import * as THREE from "three";
import { describe, expect, test } from "vitest";

import { categoriesOf, placesOf, valuesOf } from "../../src/app/scene/arrays";
import { CATEGORIES, colorTable, numberLabel, type ColorMap } from "../../src/app/scene/colormaps";
import { layOutLegend, type LegendEntry } from "../../src/app/scene/legend";
import { mixLooks, type Look } from "../../src/app/scene/look";
import { arrange } from "../../src/app/scene/notes";
import { parseNpy } from "../../src/app/scene/npy";
import {
  FIELD_VALUE,
  fieldFrom,
  geometryFrom,
  Moving,
  Shape,
  type MeshNumbers,
} from "../../src/app/scene/shape";
import { npy, sheet } from "./scene_arrays";

const read = (data: Buffer) =>
  parseNpy(data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer);
const array = (...args: Parameters<typeof npy>) => read(npy(...args));

describe("NumPy files", () => {
  test.each(["<f4", "<f8", "<i8", "<u8", "<i4", "<u2", "|u1"])("reads %s", (type) => {
    const { shape, values } = array([0, 1, 2, 200], [2, 2], type);
    expect(shape).toEqual([2, 2]);
    expect([...values]).toEqual([0, 1, 2, 200]);
  });

  test("reads negative and large whole numbers of 64 bits", () => {
    const numbers = [-1, -(2 ** 40), 2 ** 52 + 1, 2 ** 32];
    expect([...array(numbers, [4], "<i8").values]).toEqual(numbers);
  });

  test("reads halves", () => {
    const bits = array([0x3c00, 0xc000, 0x0001, 0x7c00, 0x7e00], [5], "<u2");
    const bytes = npy([...bits.values], [5], "<u2");
    const text = bytes.toString("latin1").replace("<u2", "<f2");
    expect([...read(Buffer.from(text, "latin1")).values]).toEqual([1, -2, 2 ** -24, Infinity, NaN]);
  });

  test("puts columns back into rows", () => {
    const { shape, values } = array([0, 3, 1, 4, 2, 5], [2, 3], "<f4", true);
    expect(shape).toEqual([2, 3]);
    expect([...values]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  test("says what it cannot read", () => {
    const good = npy([1, 2], [2]).toString("latin1");
    const as = (text: string) => () => read(Buffer.from(text, "latin1"));
    expect(as("hello, this is text")).toThrow("not a NumPy .npy file");
    expect(as(good.replace("<f4", ">f4"))).toThrow("big-endian");
    expect(as(good.replace("<f4", "<c8"))).toThrow("Its numbers are c8.");
    expect(as(good.slice(0, -1))).toThrow("ends before all its numbers");
  });
});

describe("values and their colors", () => {
  test("keep small differences between large numbers, and count what is missing", () => {
    const values = valuesOf(new Float64Array([1e9, 1e9 + 1e-3, NaN, 1e9 + 5e-4, Infinity]));
    expect(values).toMatchObject({ least: 1e9, greatest: 1e9 + 1e-3, gaps: true });
    expect(values.scaled[3]).toBeCloseTo(0.5, 3);
    expect(values.scaled[2]).toBeNaN();
    expect(values.scaled[4]).toBeGreaterThan(1);
    expect(valuesOf(new Float32Array([NaN]))).toMatchObject({ least: 0, greatest: 0, extent: 1 });
  });

  test("tables go from the least color to the greatest", () => {
    const at = (map: Parameters<typeof colorTable>[0], i: number) => [
      ...colorTable(map).slice(i * 4, i * 4 + 3),
    ];
    expect([at("viridis", 0), at("viridis", 255)]).toEqual([
      [68, 1, 84],
      [253, 231, 37],
    ]);
    expect(at(["#000", "#ff0000", "#ffffff"], 255)).toEqual([255, 255, 255]);
    expect(at("coolwarm", 127).every((n) => Math.abs(n - 221) < 4)).toBe(true);
    // a category with no color of its own looks like none
    expect(at("categories", CATEGORIES.length)).toEqual(at("categories", 255));
  });

  test("categories know which are there", () => {
    const values = valuesOf(new Int32Array([3, 0, 9, 3, -1]));
    expect(categoriesOf(values, 8)).toEqual({ there: [0, 3], others: true, gaps: true });
  });

  test.each([
    [0, 1, "0"],
    [0.333333, 1, "0.333"],
    [1000.25, 0.5, "1000.25"],
    [12345678, 2e7, "1.235e+7"],
    [-0.00002, 0.1, "-2e-5"],
  ])("writes %d in a range of %d as %s", (n, span, text) => {
    expect(numberLabel(n, span)).toBe(text);
  });
});

const square = sheet(1);
const numbers = (more: MeshNumbers = {}): MeshNumbers => ({
  positions: array(square.positions, [4, 3]),
  indices  : array(square.indices, [2, 3], "<i4"),
  ...more,
});

describe("meshes from arrays", () => {
  test("get their normals, and keep what still fits of the old mesh", () => {
    const base = geometryFrom(numbers({ uvs: array([0, 0, 1, 0, 0, 1, 1, 1], [4, 2]) }));
    expect([...base.attributes.normal.array].slice(0, 3)).toEqual([0, 0, 1]);
    const turned = square.positions.map((_, i) => square.positions[i - (i % 3) + ((i + 1) % 3)]);
    const moved = geometryFrom({ positions: array(turned, [4, 3]) }, base);
    expect([...moved.attributes.normal.array].slice(0, 3)).toEqual([0, 1, 0]);
    expect(moved.attributes.uv).toBe(base.attributes.uv);
    expect(moved.index).toBe(base.index);
    // the mesh it came from is as it was
    expect([...base.attributes.normal.array].slice(0, 3)).toEqual([0, 0, 1]);

    const larger = sheet(2);
    const other = geometryFrom(
      {
        positions: array(larger.positions, [9, 3]),
        indices  : array(larger.indices, [8, 3], "<i8"),
      },
      base
    );
    expect(other.attributes.uv).toBeUndefined();
  });

  test("take colors as steps write them", () => {
    const bytes = array([255, 0, 0, 188, 188, 188, 0, 0, 0, 0, 0, 0], [4, 3], "|u1");
    const { color } = geometryFrom(numbers({ colors: bytes })).attributes;
    expect(color.getX(0)).toBe(1);
    expect(color.getX(1)).toBeCloseTo(0.503, 2);
  });

  test("say what does not fit", () => {
    const make = (more: MeshNumbers, base?: THREE.BufferGeometry) => () =>
      geometryFrom(base ? more : numbers(more), base);
    expect(make({ indices: array([0, 1, 4], [1, 3], "<i4") })).toThrow(
      '"indices" names vertex 4, and there are 4, from 0.'
    );
    expect(make({ indices: array([0, 1, -1], [3], "<i8") })).toThrow("names vertex -1");
    expect(make({ positions: array([1, 2, 3, 4], [2, 2]) })).toThrow(
      '"positions" must be rows of 3, and is 2 by 2.'
    );
    expect(make({ positions: array([1, 2, NaN], [1, 3]) })).toThrow("not a number");
    expect(make({ colors: array([1, 1, 1], [1, 3]) })).toThrow('"colors" has 1 rows');
    const base = geometryFrom(numbers());
    expect(make({ positions: array(sheet(2).positions, [9, 3]) }, base)).toThrow(
      'it needs "indices" too'
    );
    expect(() => placesOf(array([0.5], [1]), 1, "faceOf", 2, "face")).toThrow("whole numbers");
  });
});

describe("fields on a mesh", () => {
  const given = geometryFrom(numbers());
  const arrays: Record<string, ReturnType<typeof array>> = {
    vertices : array([0, 1, 2, 3], [4]),
    corners  : array([0, 1, 2, 3, 4, NaN], [6]),
    faces    : array([5, 7], [2], "<i4"),
    one      : array([9], [1]),
    faceOf   : array([0, 0], [2], "<i4"),
    edgeValue: array([4], [1]),
    edges    : array([0, 3], [1, 2], "<u2"),
  };
  const ref = (asset: string) => ({ asset });
  const field = (one: Parameters<typeof fieldFrom>[1], mesh = given) =>
    fieldFrom("f", one, mesh, true, (asset) => arrays[asset]);
  const shown = (shape: Shape) => [...shape.drawn.attributes[FIELD_VALUE].array];

  test("give each triangle vertices of its own where they need them, and shade the same", () => {
    const vertex = new Shape("v", given, false, field({ on: "vertex", values: ref("vertices") }));
    expect(vertex.drawn.index).toBe(given.index);
    const face = new Shape("f", given, false, field({ on: "face", values: ref("faces") }));
    expect(face.drawn.index).toBeNull();
    expect(shown(face)).toEqual([0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1]);
    const { position, normal } = face.drawn.attributes;
    given.index!.array.forEach((v, i) => {
      expect(position.getX(i)).toBe(given.attributes.position.getX(v));
      expect(normal.getZ(i)).toBe(given.attributes.normal.getZ(v));
    });
    const corner = new Shape("c", given, false, field({ on: "corner", values: ref("corners") }));
    expect(shown(corner).slice(-4)).toEqual([1, 1, 0, 0]);
    const polygon = field({ on: "face", values: ref("one"), faceOf: ref("faceOf") });
    expect(shown(new Shape("p", given, false, polygon))).toHaveLength(12);
  });

  test("draw lines from vertex to vertex", () => {
    const edges = field({ on: "edge", values: ref("edgeValue"), edges: ref("edges") });
    const { lines } = new Shape("e", given, false, undefined, edges);
    const { instanceStart, instanceEnd } = lines!.attributes;
    expect([instanceStart.getX(0), instanceStart.getY(0)]).toEqual([0, 0]);
    expect([instanceEnd.getX(0), instanceEnd.getY(0)]).toEqual([1, 1]);
  });

  test("read what the file carries, whose name three.js writes small", () => {
    const own = given
      .clone()
      .setAttribute("_stress", new THREE.Float32BufferAttribute([1, 2, 3, 5], 1));
    expect(field({ attribute: "_STRESS" }, own).values).toMatchObject({ least: 1, greatest: 5 });
    expect(() => field({ attribute: "_STRAIN" }, own)).toThrow('no attribute "_STRAIN"');
  });

  test("say what does not fit", () => {
    expect(() => field({ on: "vertex", values: ref("faces") })).toThrow(
      "It has 2 values, and there are 4 vertices."
    );
    expect(() => field({ on: "face", values: ref("one") })).toThrow("there are 2 triangles");
    expect(() => field({ on: "corner", values: ref("one") })).toThrow("there are 6 corners");
    expect(() => field({ on: "edge", values: ref("faces"), edges: ref("edges") })).toThrow(
      'there are 1 rows in "edges"'
    );
  });

  test("move with their mesh, also from a move that was cut short", () => {
    const raised = square.positions.map((n, i) => (i % 3 === 2 ? 1 : n));
    const high = geometryFrom({ positions: array(raised, [4, 3]) }, given);
    const faces = field({ on: "face", values: ref("faces") }, high);
    const low = { shape: new Shape("low", given), t: 1 };
    const up = new Shape("up", high, false, faces);
    const zs = (moving: Moving) =>
      [...Array(6).keys()].map((i) => moving.drawn.attributes.position.getZ(i));

    const half = { shape: up, from: low, t: 0.5 };
    const moving = Moving.of(half)!;
    moving.show(0.5);
    expect(zs(moving)).toEqual(Array(6).fill(0.5));
    expect(moving.drawn.boundingBox!.min.z).toBe(0);
    expect(moving.drawn.boundingBox!.max.z).toBe(1);
    // back down from halfway
    const back = Moving.of({ shape: low.shape, from: half, t: 0.5 })!;
    back.show(0.5);
    expect(back.drawn.attributes.position.getZ(0)).toBe(0.25);
    expect(Moving.of({ shape: up, from: { shape: up, t: 1 }, t: 0.5 })).toBeUndefined();
  });

  test("free only what they do not share", () => {
    const shape = new Shape("v", given, false, field({ on: "vertex", values: ref("vertices") }));
    const freed: string[] = [];
    const listen = (geometry: THREE.BufferGeometry) =>
      geometry.addEventListener("dispose", ({ target }) =>
        freed.push(...Object.keys(target.attributes), ...(target.index ? ["index"] : []))
      );
    listen(given);
    listen(shape.drawn);
    shape.dispose();
    expect(freed).toEqual([FIELD_VALUE]);
    // a look that is still on its way may draw it again
    expect(Object.keys(shape.drawn.attributes)).toContain("position");
    expect(shape.drawn.index).toBe(given.index);
  });

  test("blend their range while the field stays the same, and else cut", () => {
    const one = field({ on: "vertex", values: ref("vertices") });
    const shape = new Shape("v", given, false, one);
    const part = { model: "m", base: { shape: new Shape("base", given), t: 1 } };
    const look = (range: [number, number], map: ColorMap = "gray") =>
      ({
        models  : new Set(["m"]),
        nodes   : new Map(),
        surfaces: new Map(),
        shapes  : new Map([[part, { shape, surface: { field: one, map, range, width: 2 }, t: 1 }]]),
        tints   : [],
        render  : { background: [0, 0, 0], backgroundAlpha: 0, key: [0, 1, 0] },
        orbit   : { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1, fov: 32 },
        notes   : new Map(),
        problems: [],
      }) as unknown as Look;
    const mixed = (a: Look, b: Look) => mixLooks(a, b, 0.5).shapes.get(part)!.surface!;
    expect(mixed(look([0, 2]), look([2, 6]))).toMatchObject({ range: [1, 4], map: "gray" });
    expect(mixed(look([0, 2]), look([2, 6], "categories")).range).toEqual([2, 6]);
    expect(
      mixLooks(look([0, 2]), { ...look([0, 1]), shapes: new Map() }, 0.5).shapes.get(part)!.surface
    ).toBeUndefined();
  });
});

describe("the legend", () => {
  const lettering = { scale: 1, measure: (text: string) => text.length * 6 };
  const entry = (title: string): LegendEntry => ({
    title,
    map     : "viridis",
    least   : 0,
    greatest: 1,
    others  : false,
    gaps    : false,
  });
  const view = { width: 800, height: 600 };

  test("stands in the corner, shortens long names and counts what has no room", () => {
    expect(layOutLegend([], view, lettering)).toBeUndefined();
    const legend = layOutLegend([entry("a".repeat(80)), entry("b")], view, lettering)!;
    expect(legend.x + legend.width).toBe(792);
    expect(legend.rows[0].name.endsWith("…")).toBe(true);
    const many = Array.from({ length: 30 }, (_, i) => entry(`f${i}`));
    const full = layOutLegend(many, view, lettering)!;
    expect(full.rows.length + full.leftOut).toBe(30);
    expect(full.height).toBeLessThan(view.height / 2 + 40);
  });

  test("is not covered by notes", () => {
    const legend = layOutLegend([entry("a")], view, lettering)!;
    const pinned = [700, 720, 740, 760, 780].map((x) => ({
      id  : String(x),
      text: "Something to say",
      tip : { x, y: 90, visible: true },
    }));
    const { bubbles } = arrange(pinned as never, view, lettering, legend);
    for (const { x, y, width, height } of bubbles.values() as never as (typeof legend)[]) {
      const apart =
        x + width <= legend.x ||
        x >= legend.x + legend.width ||
        y + height <= legend.y ||
        y >= legend.y + legend.height;
      expect(apart).toBe(true);
    }
  });
});
