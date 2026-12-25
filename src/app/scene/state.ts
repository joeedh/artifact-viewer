import type { UpAxis } from "../../shared/protocol";
import type {
  Camera,
  MaterialState,
  ModelSource,
  NodeState,
  NoteState,
  RenderState,
  SceneStep,
} from "../../shared/scene";
import { DEFAULT_FROM, directionOf, orbitOf, type Direction } from "./camera";

type Named<T> = Readonly<Record<string, T>>;

/** A scene as it is once a step has been taken. It holds only what differs from the files. */
export interface SceneState {
  readonly models: Named<ModelSource>;
  /** Every model there is or has been. Settings may outlive a model, which is no mistake. */
  readonly known: Named<true>;
  readonly nodes: Named<Partial<NodeState>>;
  readonly materials: Named<Partial<MaterialState>>;
  readonly notes: Named<Partial<NoteState>>;
  readonly render: Partial<RenderState>;
  readonly camera: Camera;
  /** The side the camera stands on, which a later camera that names none keeps. */
  readonly direction: Direction;
}

// names come from files, and one of them may be "__proto__"
function bare<T>(from?: object): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, from);
}

const START: SceneState = {
  models   : bare(),
  known    : bare(),
  nodes    : bare(),
  materials: bare(),
  notes    : bare(),
  render   : {},
  camera   : { frame: "all" },
  direction: directionOf(DEFAULT_FROM),
};

/** Lays `patch` over `old`, where null takes a key away and `join` puts a new value on an old. */
function merge<T, P>(
  old: Named<T>,
  patch: Record<string, P | null> | null | undefined,
  join: (before: T | undefined, value: P) => T
): Named<T> {
  if (patch === undefined) {
    return old;
  }
  if (patch === null) {
    return bare();
  }
  const next = bare<T>(old);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete next[key];
    } else {
      next[key] = join(next[key], value);
    }
  }
  return next;
}

const replace = <T>(_: T | undefined, value: T): T => value;

function withoutNulls<T>(patch: Record<string, T | null> | null | undefined) {
  return patch
    ? Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null))
    : undefined;
}

// merges one level of keys, whose values are replaced whole
function flat<T extends object>(before: Partial<T> | undefined, value: object): Partial<T> {
  return merge(bare(before), value as Record<string, unknown>, replace) as Partial<T>;
}

function joinNode(before: Partial<NodeState> | undefined, value: object): Partial<NodeState> {
  const { material, fields, ...rest } = value as Partial<NodeState>;
  const next = flat<NodeState>(before, rest);
  for (const [key, inner] of Object.entries({ material, fields })) {
    if (inner === null) {
      delete next[key as "material" | "fields"];
    } else if (inner !== undefined) {
      Object.assign(next, { [key]: flat(before?.[key as "material" | "fields"], inner) });
    }
  }
  return next;
}

/** The scene after `step`. What the step leaves alone is the same object as before. */
export function fold(state: SceneState, step: SceneStep, up: UpAxis): SceneState {
  let { camera, direction } = state;
  if (step.camera !== undefined) {
    camera = step.camera ?? START.camera;
    if ("position" in camera) {
      const { yaw, pitch } = orbitOf(camera, up);
      direction = [(yaw * 180) / Math.PI, (pitch * 180) / Math.PI];
    } else if (camera.from !== undefined) {
      direction = directionOf(camera.from);
    } else if (step.camera === null) {
      direction = START.direction;
    }
  }
  return {
    models   : merge(state.models, step.models, replace<ModelSource>),
    known    : merge(state.known, withoutNulls(step.models), () => true as const),
    nodes    : merge(state.nodes, step.nodes, joinNode),
    materials: merge(state.materials, step.materials, flat<MaterialState>),
    notes    : merge(state.notes, step.notes, flat<NoteState>),
    render:
      step.render === undefined ? state.render : flat<RenderState>(state.render, step.render ?? {}),
    camera,
    direction,
  };
}

const CHECKPOINT = 64;
const MOST_RECENT = 8;
const DEFAULT_MS = 700;
const LEAST_HOLD = 1500;
const READING_MS = 60;

/** A scene's steps, the state after each, and when each one happens as they are played. */
export class History {
  readonly steps: SceneStep[] = [];
  /** When each step's change begins and ends, in milliseconds from the start of playing. */
  readonly begins: number[] = [];
  readonly ends: number[] = [];
  private readonly checkpoints = [START];
  /** The states last asked for, by index. A transition asks for the same few over and over. */
  private readonly recent = new Map<number, SceneState>();

  constructor(readonly up: UpAxis) {}

  get count() {
    return this.steps.length;
  }

  add(step: SceneStep) {
    const before = this.ends.at(-1);
    const begin = before === undefined ? 0 : before + holdOf(this.steps.at(-1)!);
    this.begins.push(begin);
    this.ends.push(begin + (step.ms ?? DEFAULT_MS));
    this.steps.push(step);
  }

  /** The state after step `index`, where 0 is the empty scene. */
  state(index: number): SceneState {
    const checkpoint = Math.min(Math.floor(index / CHECKPOINT), this.checkpoints.length - 1);
    let at = checkpoint * CHECKPOINT;
    let state = this.checkpoints[checkpoint];
    for (const [known, recent] of this.recent) {
      if (known <= index && known > at) {
        [at, state] = [known, recent];
      }
    }
    while (at < index) {
      state = fold(state, this.steps[at], this.up);
      at++;
      if (at === this.checkpoints.length * CHECKPOINT) {
        this.checkpoints.push(state);
      }
    }
    this.recent.set(index, state);
    if (this.recent.size > MOST_RECENT) {
      this.recent.delete(this.recent.keys().next().value!);
    }
    return state;
  }
}

/** How long to stay on a step: as long as it says, or as long as its words take to read. */
export function holdOf(step: SceneStep): number {
  const notes = Object.values(step.notes ?? {}).map((note) => note?.text ?? "");
  const letters = [step.title ?? "", ...notes].join(" ").length;
  return step.hold ?? Math.max(LEAST_HOLD, letters * READING_MS);
}
