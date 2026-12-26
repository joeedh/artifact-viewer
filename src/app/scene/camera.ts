import type { UpAxis } from "../../shared/protocol";
import type { Camera, Vec3 } from "../../shared/scene";
import type { CommentView } from "../../shared/scene_comment";

// the drawing always has Y up. A scene with Z up is turned into it, so all the angles here are of
// the drawing: yaw 0 looks from the front (+Z), 90 degrees from the right (+X)

/** Yaw and pitch in degrees. */
export type Direction = readonly [number, number];

/** A camera by what it looks at. Yaw and pitch are in radians. */
export interface Orbit {
  readonly target: Vec3;
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
  /** The angle of view across the picture's shorter side, in degrees. */
  readonly fov: number;
}

export const DEFAULT_FROM = "front-right-top";
export const DEFAULT_FOV = 32;
const DEFAULT_MARGIN = 1.15;
const DEGREE = Math.PI / 180;

const SIDES: Record<string, Vec3> = {
  front : [0, 0, 1],
  back  : [0, 0, -1],
  left  : [-1, 0, 0],
  right : [1, 0, 0],
  top   : [0, 1, 0],
  bottom: [0, -1, 0],
};

/** Turns a point or a direction from the scene's axes to the drawing's. */
export function toDrawing([x, y, z]: Vec3, up: UpAxis): Vec3 {
  return up === "z" ? [x, z, -y] : [x, y, z];
}

function angles([x, y, z]: Vec3): Direction {
  return [Math.atan2(x, z), Math.atan2(y, Math.hypot(x, z))];
}

/** Turns a point from the drawing's axes back to the scene's. */
export function toScene([x, y, z]: Vec3, up: UpAxis): Vec3 {
  return up === "z" ? [x, -z, y] : [x, y, z];
}

/** Reads a side, a join such as `front-left-top`, or yaw and pitch in degrees. */
export function directionOf(from: string | [number, number]): Direction {
  if (typeof from !== "string") {
    return from;
  }
  const sum: Vec3 = [0, 0, 0];
  for (const side of from.split("-")) {
    SIDES[side].forEach((n, i) => (sum[i] += n));
  }
  const [yaw, pitch] = angles(sum);
  return [yaw / DEGREE, pitch / DEGREE];
}

export function orbitOf(camera: Extract<Camera, { position: Vec3 }>, up: UpAxis): Orbit {
  const target = toDrawing(camera.target, up);
  const position = toDrawing(camera.position, up);
  const away = position.map((n, i) => n - target[i]) as Vec3;
  const [yaw, pitch] = angles(away);
  return { target, yaw, pitch, distance: Math.hypot(...away), fov: camera.fov ?? DEFAULT_FOV };
}

/** The camera's own axes: to its right, up, and the way back from its target to it. */
export function axesOf(yaw: number, pitch: number): { right: Vec3; up: Vec3; back: Vec3 } {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  return { right: [cy, 0, -sy], up: [-sp * sy, cp, -sp * cy], back: [cp * sy, sp, cp * cy] };
}

const dot = (points: ArrayLike<number>, i: number, [x, y, z]: Vec3) =>
  points[i] * x + points[i + 1] * y + points[i + 2] * z;

/** How far up and across the view reaches at a distance of 1, for a picture of this shape. */
export function reach(fov: number, aspect: number): { across: number; up: number } {
  const half = Math.tan((fov / 2) * DEGREE);
  return { across: half * Math.max(1, aspect), up: half * Math.max(1, 1 / aspect) };
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The person's own zoom and pan over the camera, in CSS pixels. */
export interface Offset {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export const NO_OFFSET: Offset = { scale: 1, x: 0, y: 0 };

/**
 * The camera a comment was written through, and the zoom and pan that show all the person saw in a
 * picture of another size, as large as fits.
 */
export function throughView(
  { target, yaw, pitch, distance, fov, size, zoom, pan }: CommentView,
  { width, height }: { width: number; height: number },
  up: UpAxis
): { orbit: Orbit; offset: Offset } {
  const fit = Math.min(width / size[0], height / size[1]);
  // the angle of view is that of the shorter side, which may shrink more than the rest
  const scale = (zoom * fit * Math.min(...size)) / Math.min(width, height);
  // how far the middle of the drawing was from the middle of the stage
  const away = pan.map((n, i) => n + ((zoom - 1) * size[i]) / 2);
  const offset = {
    scale,
    x: ((1 - scale) * width) / 2 + away[0] * fit,
    y: ((1 - scale) * height) / 2 + away[1] * fit,
  };
  return { orbit: { target: toDrawing(target, up), yaw, pitch, distance, fov }, offset };
}

/** Where a camera is. */
export function eyeOf({ target, yaw, pitch, distance }: Orbit): Vec3 {
  const { back } = axesOf(yaw, pitch);
  return target.map((n, i) => n + back[i] * distance) as Vec3;
}

/** Where a point falls in a picture of this size, or undefined for one behind the camera. */
export function project(
  point: Vec3,
  orbit: Orbit,
  { width, height }: { width: number; height: number },
  offset = NO_OFFSET
): Point | undefined {
  const { right, up, back } = axesOf(orbit.yaw, orbit.pitch);
  const away = point.map((n, i) => n - orbit.target[i]);
  const depth = orbit.distance - dot(away, 0, back);
  if (depth <= orbit.distance * 1e-4) {
    return undefined;
  }
  const view = reach(orbit.fov, width / height);
  const x = ((dot(away, 0, right) / (depth * view.across) + 1) / 2) * width;
  const y = ((1 - dot(away, 0, up) / (depth * view.up)) / 2) * height;
  return { x: x * offset.scale + offset.x, y: y * offset.scale + offset.y };
}

/** A line of sight: where it starts, and its direction, which has a length of 1. */
export interface Ray {
  readonly from: Vec3;
  readonly way: Vec3;
}

/** The line from the camera through a point of the picture, which `project` would put there. */
export function rayThrough(
  point: Point,
  orbit: Orbit,
  { width, height }: { width: number; height: number },
  offset = NO_OFFSET
): Ray {
  const { right, up, back } = axesOf(orbit.yaw, orbit.pitch);
  const view = reach(orbit.fov, width / height);
  const x = (((point.x - offset.x) / offset.scale / width) * 2 - 1) * view.across;
  const y = (1 - ((point.y - offset.y) / offset.scale / height) * 2) * view.up;
  const way = back.map((n, i) => right[i] * x + up[i] * y - n);
  const length = Math.hypot(...way);
  return { from: eyeOf(orbit), way: way.map((n) => n / length) as Vec3 };
}

/** A camera that stands on the given side and shows all of `points`, three numbers for each. */
export function frame(
  points: ArrayLike<number>,
  direction: Direction,
  aspect: number,
  margin = DEFAULT_MARGIN
): Orbit {
  const least: Vec3 = [Infinity, Infinity, Infinity];
  const most: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) {
    least[i % 3] = Math.min(least[i % 3], points[i]);
    most[i % 3] = Math.max(most[i % 3], points[i]);
  }
  const [yaw, pitch] = [direction[0] * DEGREE, direction[1] * DEGREE];
  if (points.length === 0) {
    return { target: [0, 0, 0], yaw, pitch, distance: 5, fov: DEFAULT_FOV };
  }
  const target = least.map((n, i) => (n + most[i]) / 2) as Vec3;
  const { right, up, back } = axesOf(yaw, pitch);
  const view = reach(DEFAULT_FOV, aspect);
  let distance = 0;
  for (let i = 0; i < points.length; i += 3) {
    const nearer = dot(points, i, back) - dot(target, 0, back);
    const across = Math.abs(dot(points, i, right) - dot(target, 0, right)) / view.across;
    const high = Math.abs(dot(points, i, up) - dot(target, 0, up)) / view.up;
    distance = Math.max(distance, nearer + margin * Math.max(across, high));
  }
  // a single point has no size to fit
  return { target, yaw, pitch, distance: distance || 1, fov: DEFAULT_FOV };
}

/** A camera that stands on the given side and shows a ball round `target`. */
export function frameSpot(
  target: Vec3,
  radius: number,
  direction: Direction,
  margin = DEFAULT_MARGIN
): Orbit {
  const [yaw, pitch] = [direction[0] * DEGREE, direction[1] * DEGREE];
  // the angle of view is across the shorter side, so a ball that fits it fits the other
  const distance = (margin * radius) / Math.sin((DEFAULT_FOV / 2) * DEGREE);
  return { target, yaw, pitch, distance, fov: DEFAULT_FOV };
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// by ratio, so that a move in looks as fast as the same move out
export const lerpRatio = (a: number, b: number, t: number) => a * Math.pow(b / a, t);

/** The camera `t` of the way between two, turning the shorter way with the horizon level. */
export function mixOrbits(a: Orbit, b: Orbit, t: number): Orbit {
  const turn = b.yaw - a.yaw;
  const shorter = turn - Math.PI * 2 * Math.round(turn / (Math.PI * 2));
  return {
    target  : a.target.map((n, i) => lerp(n, b.target[i], t)) as Vec3,
    yaw     : a.yaw + shorter * t,
    pitch   : lerp(a.pitch, b.pitch, t),
    distance: lerpRatio(a.distance, b.distance, t),
    fov     : lerp(a.fov, b.fov, t),
  };
}

/** Slow at both ends. */
export const ease = (t: number) => t * t * (3 - 2 * t);
