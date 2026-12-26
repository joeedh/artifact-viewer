import * as THREE from "three";

import type { UpAxis } from "../../shared/protocol";
import type { NoteAnchor as Pin, Vec3 } from "../../shared/scene";
import { toDrawing } from "./camera";
import type { NoteAnchor } from "./look";
import { drawnIn, type MeshPart } from "./mesh_part";
import type { NodePart } from "./model";
import { hitsAlong, isSolid } from "./pick";

/** How much nearer than its point, as a share of the distance, a thing must be to cover it. */
const CLEAR = 0.005;

export interface Surroundings {
  readonly up: UpAxis;
  /** What holds the scene's models. */
  readonly root: THREE.Object3D;
  /** The part at an address, having noted a problem if there is none. */
  find(address: string): NodePart | undefined;
  /** The part that holds the arrays of a mesh. */
  meshOf(object: THREE.Object3D): MeshPart | undefined;
  /** The middle of the box round what an object draws, in the drawing. */
  middleOf(object: THREE.Object3D): Vec3 | undefined;
}

/** Finds what a note points at, or a camera frames, in the drawing as it is now, or answers why it cannot, in words. */
export function anchorOf(pin: Pin, around: Surroundings): NoteAnchor | string | undefined {
  if (!("node" in pin)) {
    const point = toDrawing(pin.point, around.up);
    return {
      now     : () => point,
      rest    : point,
      isBehind: (eye) => covering(around.root, eye, point) !== undefined,
    };
  }
  const part = around.find(pin.node);
  if (!part) {
    return undefined;
  }
  if ("vertex" in pin || "face" in pin) {
    const [what, number] = "vertex" in pin ? ["vertex", pin.vertex] : ["face", pin.face];
    // a node with one mesh of its own names that one, whatever the nodes in it draw
    const drawn = part.drawn.length === 1 ? part.drawn : drawnIn(part.object);
    if (drawn.length !== 1) {
      return `A ${what} has to be of one mesh, and "${pin.node}" has ${drawn.length}.`;
    }
    const [object] = drawn;
    const mesh = around.meshOf(object)!;
    const count = what === "vertex" ? mesh.given.attributes.position.count : mesh.triangles;
    if (number >= count) {
      return `There is no ${what} ${number} in "${pin.node}", which has ${count}.`;
    }
    const place = what === "vertex" ? mesh.vertexAt(number) : mesh.middleOf(number);
    return fixed(object, place.toArray() as Vec3, part, around);
  }
  if (pin.point) {
    return fixed(part.inside, pin.point, part, around);
  }
  const middle = around.middleOf(part.object);
  if (!middle) {
    return `"${pin.node}" draws nothing for a note to point at.`;
  }
  // the surface in front of the middle is at the same place in the picture, and the middle does
  // not jump about as the camera turns
  const local = part.object.worldToLocal(new THREE.Vector3(...middle)).toArray() as Vec3;
  return fixed(part.object, local, part, around, true);
}

// a point that moves with `object`
function fixed(
  object: THREE.Object3D,
  local: Vec3,
  part: NodePart,
  { root }: Surroundings,
  isWhole = false
): NoteAnchor {
  const now = () => new THREE.Vector3(...local).applyMatrix4(object.matrixWorld).toArray() as Vec3;
  return {
    now,
    rest    : now(),
    isBehind: (eye) => {
      if (!isShown(part.object)) {
        return true;
      }
      const cover = covering(root, eye, now());
      return cover !== undefined && !(isWhole && isInside(cover, part.object));
    },
  };
}

export function isShown(object: THREE.Object3D): boolean {
  return object.visible && (object.parent === null || isShown(object.parent));
}

function isInside(object: THREE.Object3D, outer: THREE.Object3D): boolean {
  return object === outer || (object.parent !== null && isInside(object.parent, outer));
}

/** The first solid thing on the way from `eye` to `point`. */
function covering(root: THREE.Object3D, eye: Vec3, point: Vec3): THREE.Object3D | undefined {
  const from = new THREE.Vector3(...eye);
  const way = new THREE.Vector3(...point).sub(from);
  const distance = way.length();
  const ray = new THREE.Raycaster(from, way.normalize(), 0, distance * (1 - CLEAR));
  return hitsAlong(ray, root).find(isSolid)?.object;
}
