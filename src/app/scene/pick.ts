import * as THREE from "three";

import type { Vec3 } from "../../shared/scene";
import type { NewComment } from "../../shared/scene_comment";
import { FAR } from "./arrays";
import type { Ray } from "./camera";
import { isDrawn, type MeshPart } from "./mesh_part";
import type { NodePart, SceneModel } from "./model";
import type { MeshField } from "./shape";

/** A surface more see-through than this covers nothing. */
const SOLID = 0.5;
/** How far an overlay is lifted for each of its layers, as a share of the distance to it. */
const LIFT = 0.002;

type Hit = THREE.Intersection<THREE.Object3D>;

/** A place on a mesh, as a comment names it. */
export type Place = Required<Pick<NewComment, "at" | "hit">>;

/** What a ray meets of the visible meshes in `root`, the nearest first. */
export function hitsAlong(ray: THREE.Raycaster, root: THREE.Object3D): Hit[] {
  const meshes: THREE.Object3D[] = [];
  root.traverseVisible((object) => {
    if (object instanceof THREE.Mesh && isDrawn(object)) {
      meshes.push(object);
    }
  });
  return ray.intersectObjects(meshes, false);
}

function materialOf({ object, face }: Hit): THREE.Material {
  const { material } = object as THREE.Mesh;
  return Array.isArray(material) ? material[face?.materialIndex ?? 0] : material;
}

/** Whether the surface that was hit hides what is behind it. */
export function isSolid(hit: Hit): boolean {
  const material = materialOf(hit);
  return material.opacity >= SOLID && !(material as THREE.MeshBasicMaterial).wireframe;
}

/**
 * The surface a person means by pointing along a ray: the nearest solid one, or the nearest of the
 * others where there is none. An overlay lies in what it is on, and is preferred to it.
 */
export function pick(root: THREE.Object3D, { from, way }: Ray): Hit | undefined {
  const ray = new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...way));
  const seen = hitsAlong(ray, root).filter((hit) => materialOf(hit).opacity > 0);
  const solid = seen.filter(isSolid);
  const lifted = (hit: Hit) => {
    const { polygonOffset, polygonOffsetFactor } = materialOf(hit);
    return hit.distance * (1 - LIFT * (polygonOffset ? -polygonOffsetFactor : 0));
  };
  const [first, ...others] = solid.length > 0 ? solid : seen;
  return others.reduce((best, hit) => (lifted(hit) < lifted(best) ? hit : best), first);
}

/** Names a place that was hit: its mesh, the point in that, and the face and its values. */
export function placeOf(
  hit: Hit,
  models: Iterable<SceneModel>,
  fieldsOf: ReadonlyMap<MeshPart, readonly MeshField[]>
): Place | undefined {
  for (const { meshes, nodes } of models) {
    const mesh = meshes.get(hit.object);
    if (!mesh) {
      continue;
    }
    let part: NodePart | undefined;
    for (const node of nodes.values()) {
      const isCloser = !part || node.drawn.length <= part.drawn.length;
      part = isCloser && node.drawn.includes(mesh.mesh) ? node : part;
    }
    const face = hit.faceIndex!;
    const values: Record<string, number> = {};
    for (const field of fieldsOf.get(mesh) ?? []) {
      const value = valueAt(field, mesh.given, face, hit.barycoord!);
      if (value !== undefined) {
        values[field.name] = Number(value.toPrecision(6));
      }
    }
    const point = part!.inside.worldToLocal(hit.point.clone()).toArray();
    return {
      at : { node: part!.address, point: point.map((n) => Number(n.toPrecision(7))) as Vec3 },
      hit: { face, ...(Object.keys(values).length > 0 ? { values } : {}) },
    };
  }
  return undefined;
}

/** What a field holds at a point of a face, or undefined for nothing or for infinity. */
function valueAt(
  { on, values, faceOf }: MeshField,
  { index }: THREE.BufferGeometry,
  face: number,
  weights: THREE.Vector3
): number | undefined {
  const { scaled, extent, least } = values;
  if (on === "edge") {
    return undefined;
  }
  let value = 0;
  if (on === "face") {
    value = scaled[faceOf ? faceOf[face] : face];
  } else {
    for (const [k, weight] of weights.toArray().entries()) {
      const corner = face * 3 + k;
      const one = scaled[on === "vertex" && index ? index.getX(corner) : corner];
      value += Math.abs(one) === FAR ? NaN : one * weight;
    }
  }
  return Number.isNaN(value) || Math.abs(value) === FAR ? undefined : value * extent + least;
}
