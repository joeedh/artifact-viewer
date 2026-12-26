import type { UpAxis } from "./protocol";

// a scene is a JSON document, and each step a patch to it. docs/plans/2026-12-24-scene-protocol.md
// has the reasons; scene_check.ts says what a step may hold

export const MAX_STEPS = 5000;
/** The most bytes one step may take as JSON. */
export const MAX_STEP = 256 * 1024;
/** The most bytes all of a scene's steps may take. */
export const MAX_LOG = 64 * 1024 * 1024;
/** The most bytes all of a scene's assets may take. */
export const MAX_ASSETS = 4 * 1024 * 1024 * 1024;

/** A file the scene holds, as `<digest>/<path>`. That is also its path among the version's files. */
export interface AssetRef {
  asset: string;
}

export type Vec3 = [number, number, number];
/** Three angles in degrees, turned about X, then Y, then Z; or a quaternion. */
export type Rotation = Vec3 | [number, number, number, number];
/** `#rgb` or `#rrggbb`. */
export type Color = string;

/** A merge patch's value: `null` takes the key away. */
export type Patch<T> = { [K in keyof T]?: T[K] | null };

export interface MeshArrays {
  positions?: AssetRef;
  normals?: AssetRef;
  colors?: AssetRef;
  uvs?: AssetRef;
  indices?: AssetRef;
}

export type ModelSource = { up?: UpAxis } & (
  AssetRef | { mesh: MeshArrays & { positions: AssetRef; indices: AssetRef } }
);

export interface MaterialState {
  color: Color;
  opacity: number;
  metalness: number;
  roughness: number;
  emissive: Color;
  wireframe: boolean;
  /** Draws the plain color, with no light. */
  unlit: boolean;
  /** Draws it nearer the camera in depth, over what it lies on. True is layer 1. */
  overlay: boolean | 1 | 2 | 3;
  /** How wide the lines that the file holds are, in pixels. */
  width: number;
  map: AssetRef;
}

export type Field =
  | { attribute: string }
  | { on: "vertex" | "corner"; values: AssetRef }
  | { on: "face"; values: AssetRef; faceOf?: AssetRef }
  | { on: "edge"; values: AssetRef; edges: AssetRef };

export interface ColorBy {
  field: string;
  map: "viridis" | "magma" | "coolwarm" | "gray" | "categories" | Color[];
  range?: [number, number];
  /** How wide an edge field's lines are, in pixels. */
  width?: number;
}

export interface NodeState {
  visible: boolean;
  position: Vec3;
  rotation: Rotation;
  scale: number | Vec3;
  material: Patch<MaterialState>;
  data: MeshArrays;
  fields: Record<string, Field | null>;
  colorBy: ColorBy | ColorBy[];
}

export type Camera =
  | { frame: string | string[]; from?: string | [number, number]; margin?: number }
  /** One spot, and how much round it to show, in the scene's units. */
  | { frame: NoteAnchor; radius: number; from?: string | [number, number]; margin?: number }
  | { position: Vec3; target: Vec3; fov?: number };

export type NoteAnchor =
  | { node: string; point?: Vec3 }
  | { node: string; vertex: number }
  | { node: string; face: number }
  | { point: Vec3 };

export interface NoteState {
  at: NoteAnchor;
  text: string;
}

export interface RenderState {
  exposure: number;
  background: Color;
  /** How strong the light from all round is. */
  environment: number;
  key: { direction: Vec3; strength?: number };
}

/** What a step changes in the scene. */
export interface ScenePatch {
  models?: Record<string, ModelSource | null> | null;
  nodes?: Record<string, Patch<NodeState> | null> | null;
  materials?: Record<string, Patch<MaterialState> | null> | null;
  camera?: Camera | null;
  notes?: Record<string, Patch<NoteState> | null> | null;
  render?: Patch<RenderState> | null;
}

/** One stop on the timeline. */
export interface SceneStep extends ScenePatch {
  title?: string;
  /** How long the change takes to play, in milliseconds. */
  ms?: number;
  /** How long to stay before the next step, in milliseconds. */
  hold?: number;
}

/** Every object inside `value` whose one key is `key`, holding text. */
export function refsIn(value: unknown, key: "asset" | "file"): Record<string, string>[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const own = value as Record<string, unknown>;
  const found = typeof own[key] === "string" ? [own as Record<string, string>] : [];
  return [...found, ...Object.values(own).flatMap((inner) => refsIn(inner, key))];
}
