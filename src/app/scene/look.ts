import type { Vec3 } from "../../shared/scene";
import { lerp, mixOrbits, type Orbit } from "./camera";
import { isLike, type ShapeLook, type Tint } from "./shape";

// a look is a whole picture in numbers: every value a scene changes, with the file's own filled in,
// so that two of them can be mixed

export type Quaternion = [number, number, number, number];

export interface NodeLook {
  readonly visible: boolean;
  readonly position: Vec3;
  readonly quaternion: Quaternion;
  readonly scale: Vec3;
}

export interface MaterialLook {
  /** Red, green and blue as three.js works with them, which is linear. */
  readonly color: Vec3;
  readonly emissive: Vec3;
  readonly opacity: number;
  readonly metalness: number;
  readonly roughness: number;
  readonly wireframe: boolean;
  readonly unlit: boolean;
  /** 0 is no overlay. */
  readonly overlay: number;
  /** How wide its lines are, in pixels, or undefined for the thinnest that the screen can draw. */
  readonly width: number | undefined;
  /** The asset drawn on the surface, or undefined for the file's own. */
  readonly map: string | undefined;
  /** Whether it is drawn as metal or dielectric, which an older file's material is not. */
  readonly physical: boolean;
}

export interface RenderLook {
  readonly exposure: number;
  readonly background: Vec3;
  /** 0 lets the stage show through. */
  readonly backgroundAlpha: number;
  readonly environment: number;
  /** From the scene to the light, in the drawing's axes. */
  readonly key: Vec3;
  readonly keyStrength: number;
}

/** The point a note points at, or a camera frames. */
export interface NoteAnchor {
  /** Where it is in the drawing as it was last drawn. */
  now(): Vec3;
  /** Where it is in the drawing once its step has come to rest. */
  readonly rest: Vec3;
  /** Whether something covers it, seen from `eye`, in the drawing as it was last drawn. */
  isBehind(eye: Vec3): boolean;
}

export interface NoteLook {
  readonly text: string;
  readonly anchor: NoteAnchor;
  readonly opacity: number;
}

/** A node or a surface that a scene can change, and how the file has it. */
export interface Part<T> {
  /** The model it is in, as `Look.models` names it. */
  readonly model: string;
  readonly base: T;
}

/** A map of colors in use, which the legend explains. */
export interface TintNote {
  readonly title: string;
  /** The node that asks for it. */
  readonly address: string;
  readonly part: Part<ShapeLook>;
  readonly which: "surface" | "lines";
}

export interface Look {
  readonly models: ReadonlySet<string>;
  /** Only what the scene changes. All else is as in its file. */
  readonly nodes: ReadonlyMap<Part<NodeLook>, NodeLook>;
  readonly surfaces: ReadonlyMap<Part<MaterialLook>, MaterialLook>;
  readonly shapes: ReadonlyMap<Part<ShapeLook>, ShapeLook>;
  readonly tints: readonly TintNote[];
  readonly render: RenderLook;
  readonly orbit: Orbit;
  /** What the camera frames, where that is one spot. */
  readonly spot?: NoteAnchor;
  readonly notes: ReadonlyMap<string, NoteLook>;
  /** What the scene asks for and cannot have, in words. */
  readonly problems: readonly string[];
}

const mixVec = (a: Vec3, b: Vec3, t: number) => a.map((n, i) => lerp(n, b[i], t)) as Vec3;

export function mixQuaternions(a: Quaternion, b: Quaternion, t: number): Quaternion {
  let cos = a.reduce((sum, n, i) => sum + n * b[i], 0);
  // a quaternion and its negative are one turn, and the nearer of the two goes the short way
  const sign = cos < 0 ? -1 : 1;
  cos = Math.min(1, cos * sign);
  const angle = Math.acos(cos);
  const [ka, kb] =
    angle < 1e-4
      ? [1 - t, t]
      : [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
  const mixed = a.map((n, i) => n * ka + b[i] * kb * sign) as Quaternion;
  const length = Math.hypot(...mixed);
  return mixed.map((n) => n / length) as Quaternion;
}

function mixNode(a: NodeLook, b: NodeLook, t: number): NodeLook {
  return {
    // what appears does so at the start, and what goes stays to the end
    visible   : a.visible || b.visible,
    position  : mixVec(a.position, b.position, t),
    quaternion: mixQuaternions(a.quaternion, b.quaternion, t),
    scale     : mixVec(a.scale, b.scale, t),
  };
}

function mixMaterial(a: MaterialLook, b: MaterialLook, t: number): MaterialLook {
  return {
    ...b,
    color    : mixVec(a.color, b.color, t),
    emissive : mixVec(a.emissive, b.emissive, t),
    opacity  : lerp(a.opacity, b.opacity, t),
    metalness: lerp(a.metalness, b.metalness, t),
    roughness: lerp(a.roughness, b.roughness, t),
    width    : a.width === b.width ? b.width : lerp(a.width ?? 1, b.width ?? 1, t),
    physical : a.physical || b.physical,
  };
}

function mixTint(a: Tint | undefined, b: Tint | undefined, t: number): Tint | undefined {
  if (!a || !b || !isLike(a, b)) {
    return b;
  }
  return { ...b, range: [lerp(a.range[0], b.range[0], t), lerp(a.range[1], b.range[1], t)] };
}

function mixShape(a: ShapeLook, b: ShapeLook, t: number): ShapeLook {
  return {
    shape  : b.shape,
    surface: mixTint(a.surface, b.surface, t),
    lines  : mixTint(a.lines, b.lines, t),
    from   : a,
    t,
  };
}

function mixRender(a: RenderLook, b: RenderLook, t: number): RenderLook {
  const [from, to] = [a.backgroundAlpha > 0 ? a : b, b.backgroundAlpha > 0 ? b : a];
  return {
    exposure       : lerp(a.exposure, b.exposure, t),
    background     : mixVec(from.background, to.background, t),
    backgroundAlpha: lerp(a.backgroundAlpha, b.backgroundAlpha, t),
    environment    : lerp(a.environment, b.environment, t),
    key            : mixVec(a.key, b.key, t),
    keyStrength    : lerp(a.keyStrength, b.keyStrength, t),
  };
}

type Notes = Look["notes"];

function mixNotes(a: Notes, b: Notes, t: number): Notes {
  const mixed = new Map<string, NoteLook>();
  for (const [id, to] of b) {
    const from = a.get(id);
    if (!from) {
      mixed.set(id, { ...to, opacity: to.opacity * t });
      continue;
    }
    const anchor = { ...to.anchor, now: () => mixVec(from.anchor.now(), to.anchor.now(), t) };
    mixed.set(id, { ...to, anchor, opacity: lerp(from.opacity, to.opacity, t) });
  }
  for (const [id, from] of a) {
    if (!b.has(id)) {
      mixed.set(id, { ...from, opacity: from.opacity * (1 - t) });
    }
  }
  return mixed;
}

function mixParts<T>(
  a: Look,
  b: Look,
  pick: (look: Look) => ReadonlyMap<Part<T>, T>,
  mix: (from: T, to: T) => T
): Map<Part<T>, T> {
  const [from, to] = [pick(a), pick(b)];
  const mixed = new Map<Part<T>, T>();
  for (const part of new Set([...from.keys(), ...to.keys()])) {
    const before = from.get(part) ?? part.base;
    const after = to.get(part) ?? part.base;
    // a model that comes or goes keeps the look of the side it is on
    if (!b.models.has(part.model)) {
      mixed.set(part, before);
    } else if (!a.models.has(part.model)) {
      mixed.set(part, after);
    } else {
      mixed.set(part, before === after ? after : mix(before, after));
    }
  }
  return mixed;
}

/** The picture `t` of the way from `a` to `b`. */
export function mixLooks(a: Look, b: Look, t: number): Look {
  if (t >= 1) {
    return b;
  }
  return {
    models  : new Set([...a.models, ...b.models]),
    nodes: mixParts(
      a,
      b,
      (look) => look.nodes,
      (from, to) => mixNode(from, to, t)
    ),
    surfaces: mixParts(
      a,
      b,
      (look) => look.surfaces,
      (from, to) => mixMaterial(from, to, t)
    ),
    shapes: mixParts(
      a,
      b,
      (look) => look.shapes,
      (from, to) => mixShape(from, to, t)
    ),
    tints   : b.tints,
    render  : mixRender(a.render, b.render, t),
    // from an empty scene there is nothing to move the camera past
    orbit   : a.models.size === 0 ? b.orbit : mixOrbits(a.orbit, b.orbit, t),
    notes   : mixNotes(a.notes, b.notes, t),
    problems: b.problems,
  };
}
