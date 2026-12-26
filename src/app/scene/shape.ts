import * as THREE from "three";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { Field } from "../../shared/scene";
import { attributeOf, listOf, placesOf, tight, valuesOf, type Values } from "./arrays";
import type { ColorMap } from "./colormaps";
import type { NumberArray } from "./npy";

// a shape is a mesh's arrays and the values on it. It never changes: other data is another shape

/** The name of the attribute that holds a value, and 1 or, where there is no value, 0. */
export const FIELD_VALUE = "fieldValue";
/** The same at the far end of a wide line's segment, where each end has a value of its own. */
export const FIELD_END = "fieldEnd";

export type FieldOn = "vertex" | "corner" | "face" | "edge";

/** Values that fit a mesh. */
export interface MeshField {
  readonly name: string;
  readonly on: FieldOn;
  readonly values: Values;
  /** The element of each triangle, where that is not the triangle itself. */
  readonly faceOf?: Uint32Array;
  /** Two vertices for each value on edges. */
  readonly edges?: Uint32Array;
}

/** How a field is made into colors. */
export interface Tint {
  readonly field: MeshField;
  readonly map: ColorMap;
  readonly range: readonly [number, number];
  /** How wide the lines on edges are, in pixels. */
  readonly width: number;
}

/** A shape and its colors, or one that is `t` of the way there from another. */
export interface ShapeLook {
  readonly shape: Shape;
  readonly surface?: Tint;
  readonly lines?: Tint;
  readonly from?: ShapeLook;
  readonly t: number;
}

/** Whether one field's values can turn into another's. */
export function isLike(a: Tint | undefined, b: Tint | undefined): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    a.field.name === b.field.name &&
    a.field.on === b.field.on &&
    a.field.values.scaled.length === b.field.values.scaled.length &&
    a.map !== "categories" &&
    b.map !== "categories"
  );
}

export class Shape {
  /** With vertices of their own for each triangle, where the values need that. */
  readonly drawn: THREE.BufferGeometry;
  readonly lines: LineSegmentsGeometry | undefined;
  /** The vertex as given of each vertex drawn, where they are not the same. */
  readonly order: Uint32Array | undefined;
  /** The element of `surface` that each vertex drawn shows, where they are not the same. */
  readonly elements: Uint32Array | undefined;
  readonly triangles: number;

  constructor(
    readonly key: string,
    /** The mesh in the numbering that steps use. */
    readonly given: THREE.BufferGeometry,
    /** Whether a step gave the vertices colors. */
    readonly hasNewColors = false,
    readonly surface?: MeshField,
    readonly edges?: MeshField
  ) {
    this.triangles = trianglesOf(given);
    this.drawn = given;
    if (surface) {
      if (surface.on !== "vertex" && given.index) {
        this.order = Uint32Array.from(given.index.array);
      }
      this.drawn = copyOf(given, this.order);
      const { count } = this.drawn.attributes.position;
      const { faceOf } = surface;
      if (surface.on === "face") {
        const triangleOf = (i: number) => Math.floor(i / 3);
        this.elements = Uint32Array.from({ length: count }, (_, i) =>
          faceOf ? faceOf[triangleOf(i)] : triangleOf(i)
        );
      }
      const pairs = new Float32Array(count * 2);
      spreadValues(pairs, this.elements, surface.values.scaled);
      this.drawn.setAttribute(FIELD_VALUE, new THREE.BufferAttribute(pairs, 2));
    }
    if (edges) {
      this.lines = linesFor(edges);
      spread(segmentsOf(this.lines), 3, edges.edges, this.positions);
      this.lines.computeBoundingBox();
      this.lines.computeBoundingSphere();
      const pairs = valuesIn(this.lines);
      spreadValues(pairs, undefined, edges.values.scaled);
    }
  }

  get positions(): Float32Array {
    return tight(this.given.attributes.position);
  }

  get normals(): Float32Array | undefined {
    return this.given.attributes.normal && tight(this.given.attributes.normal);
  }

  /** About how much memory it takes. What it shares with other shapes counts for each. */
  get bytes(): number {
    return [this.given, this.drawn, this.lines].reduce(
      (sum, geometry) =>
        sum +
        [geometry?.index, ...Object.values(geometry?.attributes ?? {})].reduce(
          (bytes, attribute) => bytes + (attribute?.array.byteLength ?? 0),
          0
        ),
      0
    );
  }

  dispose() {
    freeUnshared(this.given, this.given);
    if (this.drawn !== this.given) {
      freeUnshared(this.drawn, this.given);
    }
    this.lines?.dispose();
  }
}

/**
 * Frees what `geometry` holds on the graphics card and does not share with `other`. three.js would
 * free the shared arrays too, and a mesh that was drawn last with one of them loses it.
 */
function freeUnshared(geometry: THREE.BufferGeometry, other: THREE.BufferGeometry) {
  const { attributes, index } = geometry;
  geometry.attributes = Object.fromEntries(
    Object.entries(attributes).filter(([name, attribute]) => attribute !== other.attributes[name])
  );
  geometry.index = index === other.index ? null : index;
  geometry.dispose();
  // a look that is still in use may draw it again
  geometry.attributes = attributes;
  geometry.index = index;
}

export function trianglesOf({ index, attributes }: THREE.BufferGeometry): number {
  return Math.floor((index ?? attributes.position).count / 3);
}

function linesFor({ values }: MeshField): LineSegmentsGeometry {
  const lines = new LineSegmentsGeometry();
  const count = values.scaled.length;
  lines.setPositions(new Float32Array(count * 6));
  lines.setAttribute(
    FIELD_VALUE,
    new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
  );
  return lines;
}

/** The two ends of each line, six numbers for each. */
const segmentsOf = (lines: THREE.BufferGeometry) =>
  (lines.attributes.instanceStart as THREE.InterleavedBufferAttribute).data.array as Float32Array;

const valuesIn = (geometry: THREE.BufferGeometry) =>
  geometry.attributes[FIELD_VALUE].array as Float32Array;

type AnyAttribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function inOrder(attribute: AnyAttribute, order: Uint32Array): THREE.BufferAttribute {
  const { itemSize, normalized } = attribute;
  const from =
    attribute instanceof THREE.InterleavedBufferAttribute ? attribute.clone() : attribute;
  const { array } = from;
  const made = new (array.constructor as new (length: number) => THREE.TypedArray)(
    order.length * itemSize
  );
  for (let i = 0; i < order.length; i++) {
    for (let k = 0; k < itemSize; k++) {
      made[i * itemSize + k] = array[order[i] * itemSize + k];
    }
  }
  return new THREE.BufferAttribute(made, itemSize, normalized);
}

/** The same mesh, sharing its arrays, or with its vertices in another order and no index. */
function copyOf(geometry: THREE.BufferGeometry, order?: Uint32Array): THREE.BufferGeometry {
  const copy = new THREE.BufferGeometry();
  const turn = (attribute: AnyAttribute) => (order ? inOrder(attribute, order) : attribute);
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    copy.setAttribute(name, turn(attribute));
  }
  const morphs = geometry.morphAttributes as Record<string, AnyAttribute[]>;
  for (const [name, list] of Object.entries(morphs)) {
    (copy.morphAttributes as typeof morphs)[name] = list.map(turn);
  }
  copy.morphTargetsRelative = geometry.morphTargetsRelative;
  copy.setIndex(order ? null : geometry.index);
  geometry.groups.forEach(({ start, count, materialIndex }) =>
    copy.addGroup(start, count, materialIndex)
  );
  geometry.boundingBox ?? geometry.computeBoundingBox();
  copy.boundingBox = geometry.boundingBox!.clone();
  return copy;
}

export type MeshNumbers = Partial<
  Record<"positions" | "normals" | "colors" | "uvs" | "indices", NumberArray>
>;

/**
 * A mesh made from arrays. What they leave out is as in `base`, if that still fits. Throws an error
 * in words when the arrays do not fit together.
 */
export function geometryFrom(
  arrays: MeshNumbers,
  base?: THREE.BufferGeometry,
  isMesh = true
): THREE.BufferGeometry {
  const made = new THREE.BufferGeometry();
  const position = arrays.positions
    ? attributeOf(arrays.positions, "positions")
    : base!.attributes.position;
  const { count } = position;
  const fits = base?.attributes.position.count === count;
  const isMoved = arrays.positions !== undefined || arrays.indices !== undefined;
  if (fits) {
    for (const [name, attribute] of Object.entries(base.attributes)) {
      made.setAttribute(name, attribute);
    }
    // worked out from the old positions, normals or uvs. The drawing does without
    if (isMoved || arrays.normals || arrays.uvs) {
      made.deleteAttribute("tangent");
    }
    if (!arrays.positions) {
      Object.assign(made.morphAttributes, base.morphAttributes);
      made.morphTargetsRelative = base.morphTargetsRelative;
    }
  } else if (base?.attributes.skinIndex) {
    throw new Error(
      `"positions" has ${count} vertices. Bones move this mesh, so it must keep its ${base.attributes.position.count}.`
    );
  }
  made.setAttribute("position", position);

  if (arrays.indices) {
    made.setIndex(
      new THREE.BufferAttribute(placesOf(arrays.indices, 3, "indices", count, "vertex"), 1)
    );
  } else if (fits) {
    made.setIndex(base.index);
  } else if (base?.index) {
    throw new Error(
      `"positions" has ${count} vertices, and the mesh ${base.attributes.position.count}, so it needs "indices" too.`
    );
  }
  if (isMesh && (made.index ?? position).count % 3 !== 0) {
    throw new Error(`"positions" has ${count} vertices, which do not make whole triangles.`);
  }

  for (const [key, name] of [
    ["normals", "normal"],
    ["uvs", "uv"],
    ["colors", "color"],
  ] as const) {
    const array = arrays[key];
    if (array) {
      const attribute = attributeOf(array, key);
      if (attribute.count !== count) {
        throw new Error(`"${key}" has ${attribute.count} rows, and the mesh ${count} vertices.`);
      }
      made.setAttribute(name, attribute);
    }
  }
  if (isMesh && !arrays.normals && (isMoved || !made.attributes.normal)) {
    made.deleteAttribute("normal");
    made.computeVertexNormals();
  }
  const drawn = (geometry: THREE.BufferGeometry) =>
    (geometry.index ?? geometry.attributes.position).count;
  if (base && drawn(base) === drawn(made)) {
    base.groups.forEach(({ start, count: n, materialIndex }) =>
      made.addGroup(start, n, materialIndex)
    );
  } else if (base && base.groups.length > 0) {
    made.addGroup(0, Infinity, base.groups[0].materialIndex);
  }
  return made;
}

/** Fits a field to a mesh, or throws an error in words. `arrayAt` finds an array that has loaded. */
export function fieldFrom(
  name: string,
  field: Field,
  given: THREE.BufferGeometry,
  isMesh: boolean,
  arrayAt: (asset: string) => NumberArray
): MeshField {
  const vertices = given.attributes.position.count;
  if ("attribute" in field) {
    // three.js writes the names of a file's own attributes in small letters
    const attribute = given.attributes[field.attribute.toLowerCase()];
    if (!attribute) {
      throw new Error(`The mesh has no attribute "${field.attribute}".`);
    }
    if (attribute.itemSize !== 1) {
      throw new Error(
        `The attribute "${field.attribute}" has ${attribute.itemSize} numbers for each vertex, and a field takes one.`
      );
    }
    return { name, on: "vertex", values: valuesOf(tight(attribute)) };
  }
  const { on } = field;
  const values = valuesOf(listOf(arrayAt(field.values.asset), "values"));
  const count = values.scaled.length;
  const check = (wanted: number, things: string) => {
    if (count !== wanted) {
      throw new Error(`It has ${count} values, and there are ${wanted} ${things}.`);
    }
  };
  if (on === "vertex") {
    check(vertices, "vertices");
    return { name, on, values };
  }
  if (on === "edge") {
    const edges = placesOf(arrayAt(field.edges.asset), 2, "edges", vertices, "vertex");
    check(edges.length / 2, 'rows in "edges"');
    return { name, on, values, edges };
  }
  if (!isMesh) {
    throw new Error(`It is on each ${on}, and "${on}" needs triangles.`);
  }
  const triangles = trianglesOf(given);
  if (on === "corner") {
    check(triangles * 3, "corners");
    return { name, on, values };
  }
  if (!("faceOf" in field) || !field.faceOf) {
    check(triangles, "triangles");
    return { name, on, values };
  }
  const faceOf = placesOf(arrayAt(field.faceOf.asset), 1, "faceOf", count, "face");
  if (faceOf.length !== triangles) {
    throw new Error(`"faceOf" has ${faceOf.length} numbers, and there are ${triangles} triangles.`);
  }
  return { name, on, values, faceOf };
}

/** Fills `out` with the items of `a`, or what is `t` of the way from them to `b`, in `order`. */
function spread(
  out: Float32Array,
  size: number,
  order: Uint32Array | undefined,
  a: Float32Array,
  b = a,
  t = 0
) {
  const count = out.length / size;
  for (let i = 0; i < count; i++) {
    const at = (order ? order[i] : i) * size;
    for (let k = 0; k < size; k++) {
      out[i * size + k] = a[at + k] + (b[at + k] - a[at + k]) * t;
    }
  }
}

function spreadValues(
  out: Float32Array,
  elements: Uint32Array | undefined,
  a: Float32Array,
  b = a,
  t = 0
) {
  for (let i = 0; i < out.length / 2; i++) {
    const at = elements ? elements[i] : i;
    const value = a[at] + (b[at] - a[at]) * t;
    const has = value === value;
    out[i * 2] = has ? value : 0;
    out[i * 2 + 1] = has ? 1 : 0;
  }
}

/** The most vertices whose places are worked out for each frame. */
const MOST_MOVING = 500_000;

/** What of a shape can blend, in the numbering as given. */
interface Ends {
  readonly positions: Float32Array;
  readonly normals?: Float32Array;
  readonly surface?: Values;
  readonly lines?: Values;
}

const endsOfBlends = new WeakMap<ShapeLook, Ends>();

// where a blend that was cut short had got to, which is worked out once
function endsOf(look: ShapeLook): Ends {
  const { shape } = look;
  const own: Ends = {
    positions: shape.positions,
    normals  : shape.normals,
    surface  : shape.surface?.values,
    lines    : shape.edges?.values,
  };
  if (!look.from) {
    return own;
  }
  let made = endsOfBlends.get(look);
  if (!made) {
    const start = startOf(look.from, look);
    const mix = (from: Float32Array | undefined, to: Float32Array | undefined) => {
      const out = from && to && new Float32Array(to.length);
      if (out) {
        spread(out, 1, undefined, from, to, look.t);
      }
      return out ?? to;
    };
    const mixValues = (from: Float32Array | undefined, to: Values | undefined) =>
      to && { ...to, scaled: mix(from, to.scaled)! };
    made = {
      positions: mix(start.positions, own.positions)!,
      normals  : mix(start.normals, own.normals),
      surface  : mixValues(start.surface, own.surface),
      lines    : mixValues(start.lines, own.lines),
    };
    endsOfBlends.set(look, made);
  }
  return made;
}

/** The numbers that change on the way from one shape to another, as they are at the start. */
interface Start {
  readonly positions?: Float32Array;
  readonly normals?: Float32Array;
  readonly surface?: Float32Array;
  readonly lines?: Float32Array;
}

function startOf(from: ShapeLook, to: ShapeLook): Start {
  const { shape } = to;
  if (!from.from && from.shape === shape) {
    return {};
  }
  const start = endsOf(from);
  const changed = (a: Float32Array | undefined, b: Float32Array | undefined) =>
    a !== b && a?.length === b?.length ? a : undefined;
  const moves =
    start.positions.length === shape.positions.length &&
    shape.drawn.attributes.position.count <= MOST_MOVING;
  // each field's numbers count from its own least value, so they are put on the other's scale
  const valuesFrom = (key: "surface" | "lines") => {
    const [a, b] = [start[key], (key === "surface" ? shape.surface : shape.edges)?.values];
    if (!a || !b || !isLike(from[key], to[key]) || a.scaled === b.scaled) {
      return undefined;
    }
    const [k, move] = [a.extent / b.extent, (a.least - b.least) / b.extent];
    return k === 1 && move === 0 ? a.scaled : a.scaled.map((n) => n * k + move);
  };
  return {
    positions: moves ? changed(start.positions, shape.positions) : undefined,
    normals  : moves ? changed(start.normals, shape.normals) : undefined,
    surface  : valuesFrom("surface"),
    lines    : valuesFrom("lines"),
  };
}

/** The drawing of a mesh on its way from one shape to another. */
export class Moving {
  readonly drawn: THREE.BufferGeometry;
  readonly lines: LineSegmentsGeometry | undefined;

  private constructor(
    readonly from: ShapeLook,
    readonly shape: Shape,
    private readonly start: Start
  ) {
    this.drawn = shape.drawn;
    this.lines = shape.lines;
    if (start.positions || start.normals || start.surface) {
      this.drawn = copyOf(shape.drawn);
      const { count } = shape.drawn.attributes.position;
      for (const [name, size, moves] of [
        ["position", 3, start.positions],
        ["normal", 3, start.normals],
        [FIELD_VALUE, 2, start.surface],
      ] as const) {
        if (moves) {
          const attribute = new THREE.BufferAttribute(new Float32Array(count * size), size);
          this.drawn.setAttribute(name, attribute.setUsage(THREE.DynamicDrawUsage));
        }
      }
      this.drawn.boundingBox = this.boxFrom(start);
      this.drawn.boundingSphere = this.drawn.boundingBox.getBoundingSphere(new THREE.Sphere());
    }
    if (shape.edges && (start.positions || start.lines)) {
      this.lines = linesFor(shape.edges);
      this.lines.boundingBox = this.boxFrom(start);
      this.lines.boundingSphere = this.lines.boundingBox.getBoundingSphere(new THREE.Sphere());
    }
  }

  /** What draws `look`, or undefined where nothing in it moves. */
  static of(look: ShapeLook): Moving | undefined {
    const start = look.from && startOf(look.from, look);
    return start && Object.values(start).some(Boolean)
      ? new Moving(look.from!, look.shape, start)
      : undefined;
  }

  show(t: number) {
    const { shape, start, drawn, lines } = this;
    const write = (name: string, fill: (out: Float32Array) => void) => {
      const attribute = drawn.attributes[name] as THREE.BufferAttribute;
      fill(attribute.array as Float32Array);
      attribute.needsUpdate = true;
    };
    if (start.positions) {
      const from = start.positions;
      write("position", (out) => spread(out, 3, shape.order, from, shape.positions, t));
    }
    if (start.normals) {
      const from = start.normals;
      write("normal", (out) => spread(out, 3, shape.order, from, shape.normals, t));
    }
    if (start.surface) {
      const from = start.surface;
      const to = shape.surface!.values.scaled;
      write(FIELD_VALUE, (out) => spreadValues(out, shape.elements, from, to, t));
    }
    if (lines && lines !== shape.lines) {
      const { positions } = shape;
      const { edges, values } = shape.edges!;
      spread(segmentsOf(lines), 3, edges, start.positions ?? positions, positions, t);
      (lines.attributes.instanceStart as THREE.InterleavedBufferAttribute).data.needsUpdate = true;
      const from = start.lines ?? values.scaled;
      spreadValues(valuesIn(lines), undefined, from, values.scaled, t);
      lines.attributes[FIELD_VALUE].needsUpdate = true;
    }
  }

  dispose() {
    if (this.drawn !== this.shape.drawn) {
      freeUnshared(this.drawn, this.shape.drawn);
    }
    if (this.lines !== this.shape.lines) {
      this.lines?.dispose();
    }
  }

  private boxFrom({ positions }: Start): THREE.Box3 {
    const box = new THREE.Box3().setFromArray(this.shape.positions);
    return positions ? box.union(new THREE.Box3().setFromArray(positions)) : box;
  }
}
