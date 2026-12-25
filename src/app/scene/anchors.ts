import * as THREE from "three";

import type { UpAxis } from "../../shared/protocol";
import type { NoteAnchor as Pin, Vec3 } from "../../shared/scene";
import { toDrawing } from "./camera";
import type { NoteAnchor } from "./look";
import { isDrawn, type Drawn, type NodePart } from "./model";

/** How much nearer than its point, as a share of the distance, a thing must be to cover it. */
const CLEAR = 0.005;
/** A surface more see-through than this covers nothing. */
const SOLID = 0.5;

export interface Surroundings {
  readonly up: UpAxis;
  /** What holds the scene's models. */
  readonly root: THREE.Object3D;
  /** The part at an address, having noted a problem if there is none. */
  find(address: string): NodePart | undefined;
  /** The middle of the box round what an object draws, in the drawing. */
  middleOf(object: THREE.Object3D): Vec3 | undefined;
}

/** Finds what a note points at in the drawing as it is now, or answers why it cannot, in words. */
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
  if ("vertex" in pin) {
    const drawn = drawnIn(part.object);
    if (drawn.length !== 1) {
      return `A note can name a vertex of one mesh, and "${pin.node}" has ${drawn.length}.`;
    }
    const [object] = drawn;
    const { count } = (object.geometry as THREE.BufferGeometry).attributes.position;
    if (pin.vertex >= count) {
      return `There is no vertex ${pin.vertex} in "${pin.node}", which has ${count}.`;
    }
    return fixed(object, vertexOf(object, pin.vertex), part, around);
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

function vertexOf(object: Drawn, index: number): Vec3 {
  const vertex = new THREE.Vector3();
  if (object instanceof THREE.Mesh) {
    object.getVertexPosition(index, vertex);
  } else {
    vertex.fromBufferAttribute(
      (object.geometry as THREE.BufferGeometry).attributes.position,
      index
    );
  }
  return vertex.toArray() as Vec3;
}

function drawnIn(object: THREE.Object3D): Drawn[] {
  const drawn: Drawn[] = [];
  object.traverse((inner) => {
    if (isDrawn(inner)) {
      drawn.push(inner);
    }
  });
  return drawn;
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
  const meshes: THREE.Object3D[] = [];
  root.traverseVisible((object) => {
    if (object instanceof THREE.Mesh) {
      meshes.push(object);
    }
  });
  return ray.intersectObjects(meshes, false).find(({ object, face }) => {
    const { material } = object as THREE.Mesh;
    const hit = Array.isArray(material) ? material[face?.materialIndex ?? 0] : material;
    return hit.opacity >= SOLID && !(hit as THREE.MeshBasicMaterial).wireframe;
  })?.object;
}
