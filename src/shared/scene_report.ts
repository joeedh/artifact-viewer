import type { UpAxis } from "./protocol";
import type { Vec3 } from "./scene";

// what a page answers when an agent asks about a scene

/** What became of one note in a picture. */
export interface NoteReport {
  id: string;
  /** `behind`: something covers its point. `off-screen`: its point is outside, so it is not drawn. */
  status: "shown" | "behind" | "off-screen";
  /** A note with no room for its bubble is a number at its point, with its text in a list. */
  drawn?: "bubble" | "number";
  /** How far a note that comes or goes has done so, where the picture is partway through a step. */
  opacity?: number;
}

interface Report {
  /** The `revision` of the question, which the server takes out. */
  revision?: number;
}

export interface ShotReport extends Report {
  step: number;
  /** How much of the step's transition has passed, where the question said. */
  at?: number;
  width: number;
  height: number;
  notes: NoteReport[];
  /** What the scene asks for and cannot have, in words. */
  problems: string[];
  /** The number of the comment whose view it is. */
  comment?: number;
}

/** The least and the greatest corner of a box, in the scene's coordinates. */
export type Bounds = [Vec3, Vec3];

export interface FieldReport {
  on: "vertex" | "corner" | "face" | "edge";
  count: number;
  least: number;
  greatest: number;
  /** Whether some have no value. */
  gaps?: true;
}

export interface PartReport {
  address: string;
  /** Undefined for a part that draws nothing, itself or below it. */
  bounds?: Bounds;
  /** Where it stands, in the terms that a step's `nodes` takes. */
  position: Vec3;
  /** A quaternion, where it is turned. */
  rotation?: [number, number, number, number];
  scale?: Vec3;
  /** False for a part that is hidden, itself or by what it is in. */
  visible?: false;
  /** For a part that draws one mesh of its own. */
  vertices?: number;
  triangles?: number;
  attributes?: string[];
  /** The fields that steps put on it, by name, and that fit it. */
  fields?: Record<string, FieldReport>;
  material?: string;
  /** How many meshes it draws, where there are several. Each has an address of its own. */
  meshes?: number;
}

export interface ModelReport {
  file: string;
  bounds?: Bounds;
  /** The addresses that a step's `materials` takes. */
  materials: string[];
  parts: PartReport[];
  /** How many parts were left out of a very long list. */
  leftOut?: number;
}

export interface SceneReport extends Report {
  step: number;
  up: UpAxis;
  bounds?: Bounds;
  camera: { position: Vec3; target: Vec3; fov: number };
  models: Record<string, ModelReport>;
  problems: string[];
}
