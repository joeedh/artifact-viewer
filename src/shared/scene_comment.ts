import type { Vec3 } from "./scene";
import {
  address,
  BadStep,
  index,
  list,
  number,
  shortName,
  text,
  vec3,
  whole,
  type Check,
} from "./scene_check";

// a comment is the person's, and no part of the steps, which are the agent's.
// docs/plans/2026-12-25-scene-comments.md has the reasons

/** The most characters a comment's text may have. */
export const MAX_COMMENT_TEXT = 2000;
/** The most bytes one comment may take as JSON, with its view. */
export const MAX_COMMENT = 16 * 1024;
/** The most comments one scene may have, over all its versions. */
export const MAX_COMMENTS = 1000;

/** What the person saw: the camera, and their own zoom and pan over it. */
export interface CommentView {
  /** In the scene's own axes. */
  target: Vec3;
  /** In radians from the front to the right, as `from` in a camera has it. So is `pitch`, upward. */
  yaw: number;
  pitch: number;
  distance: number;
  /** The angle of view across the shorter side, in degrees. */
  fov: number;
  /** The stage's width and height, in CSS pixels. */
  size: [number, number];
  zoom: number;
  /** In CSS pixels. */
  pan: [number, number];
}

/** A comment as a page sends it. One with neither `at` nor `note` is about the view as a whole. */
export interface NewComment {
  version: number;
  step: number;
  /** How many edits the scene had when that step had that number. Left out, it is 0. */
  revision?: number;
  text: string;
  /** The place it is about, in the form a note takes. */
  at?: { node: string; point: Vec3 };
  /** The face at that place, and what each of the mesh's fields holds there. */
  hit?: { face: number; values?: Record<string, number> };
  /** The agent's note it replies to. */
  note?: string;
  view: CommentView;
}

/** A comment as the viewer gives it out. Its step has the number it has now. */
export interface SceneComment extends Omit<NewComment, "revision"> {
  /** Set when the agent has since changed or removed the step it was written on, or one before. */
  changed?: true;
  /** Counted from 1, over all versions of the scene. */
  number: number;
  /** Where it was written. It is a hint, since a program can pass on another device's messages. */
  from: "this-computer" | "another-device";
  /** In milliseconds since 1970. */
  time: number;
}

/** A comment as an agent gets it. */
export interface HeardComment extends Omit<SceneComment, "view"> {
  /** Set on one that has been delivered before. */
  again?: true;
}

const values: Check = (value, at) => {
  const fields = Object.entries(typeof value === "object" && value !== null ? value : {});
  whole(Object.fromEntries(fields.map(([name]) => [name, number()])))(value, at);
  fields.forEach(([name]) => shortName(name, `A name in ${at}`));
};

const view = whole({
  target  : vec3,
  yaw     : number(),
  pitch   : number(),
  distance: number(0),
  fov     : number(1, 120),
  size    : list(number(1), 2),
  zoom    : number(0),
  pan     : list(number(), 2),
});

const comment = whole(
  { version: index, step: index, text: text(MAX_COMMENT_TEXT), view },
  {
    revision: index,
    at      : whole({ node: address, point: vec3 }),
    hit     : whole({ face: index }, { values }),
    note    : shortName,
  }
);

/** Throws `BadStep` unless `value` is a comment that a scene may hold. */
export function checkComment(value: unknown): asserts value is NewComment {
  comment(value, "The comment");
  const { at, hit, note } = value as NewComment;
  if (note !== undefined && at !== undefined) {
    throw new BadStep("A comment is about a place or a note, and not both.");
  }
  if (hit !== undefined && at === undefined) {
    throw new BadStep('A comment with a "hit" needs the place, in "at".');
  }
}
