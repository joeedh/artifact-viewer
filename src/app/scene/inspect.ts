import * as THREE from "three";

import type { UpAxis } from "../../shared/protocol";
import type { Vec3 } from "../../shared/scene";
import type {
  Bounds,
  FieldReport,
  ModelReport,
  PartReport,
  SceneReport,
} from "../../shared/scene_report";
import { isShown } from "./anchors";
import { eyeOf, toScene } from "./camera";
import type { NodePart, SceneModel } from "./model";
import type { MeshField } from "./shape";
import type { SceneState } from "./state";
import type { World } from "./world";

/** The most parts listed of one model, which keeps the answer to a few megabytes. */
const MOST_PARTS = 5000;

const short = (n: number) => Number(n.toPrecision(6));

const describeField = ({ on, values }: MeshField): FieldReport => ({
  on,
  count   : values.scaled.length,
  least   : short(values.least),
  greatest: short(values.greatest),
  ...(values.gaps ? { gaps: true } : {}),
});

/** Lists what a state holds. It leaves the world with the state's nodes in place, but not shown. */
export function inspectScene(
  world: World,
  state: SceneState,
  step: number,
  up: UpAxis,
  aspect: number
): SceneReport {
  const { orbit, problems } = world.look(state, aspect);
  const fieldsOf = world.fieldsOf(state);
  const inScene = (point: Vec3) => toScene(point, up).map(short) as Vec3;
  const boundsOf = (object?: THREE.Object3D): { bounds?: Bounds } => {
    const box = world.boundsOf(object);
    if (!box) {
      return {};
    }
    // turning the axes can swap which corner is the least
    const [a, b] = [inScene(box.min.toArray()), inScene(box.max.toArray())];
    // turning also leaves something next to nothing where there was a 0
    const most = Math.max(...[...a, ...b].map(Math.abs));
    const exact = (n: number) => (Math.abs(n) < most * 1e-12 ? 0 : n);
    const least = a.map((n, i) => exact(Math.min(n, b[i]))) as Vec3;
    return { bounds: [least, a.map((n, i) => exact(Math.max(n, b[i]))) as Vec3] };
  };

  const describePart = (model: SceneModel, part: NodePart): PartReport => {
    const { position, quaternion, scale } = part.object;
    const isTurned = Math.abs(quaternion.w) < 1 - 1e-9;
    const report: PartReport = {
      address : part.address,
      position: position.toArray().map(short) as Vec3,
      ...(isTurned ? { rotation: quaternion.toArray().map(short) as PartReport["rotation"] } : {}),
      ...(scale.toArray().every((n) => n === 1)
        ? {}
        : { scale: scale.toArray().map(short) as Vec3 }),
      ...boundsOf(part.object),
      ...(isShown(part.object) ? {} : { visible: false }),
    };
    if (part.drawn.length > 1) {
      return { ...report, meshes: part.drawn.length };
    }
    const [mesh] = part.drawn;
    if (!mesh) {
      return report;
    }
    // in the numbering that steps use, whatever is drawn
    const meshPart = model.meshes.get(mesh)!;
    const { given } = meshPart;
    const fields = fieldsOf.get(meshPart) ?? [];
    const material = model.surfaces.find((surface) => surface.mesh === mesh)?.materialAddress;
    return {
      ...report,
      vertices: given.attributes.position.count,
      ...(mesh instanceof THREE.Mesh ? { triangles: meshPart.triangles } : {}),
      attributes: Object.keys(given.attributes),
      ...(fields.length > 0
        ? { fields: Object.fromEntries(fields.map((field) => [field.name, describeField(field)])) }
        : {}),
      ...(material === undefined ? {} : { material }),
    };
  };

  const models: Record<string, ModelReport> = {};
  for (const [id, model] of world.modelsOf(state)) {
    const source = state.models[id];
    const parts = [...model.nodes.values()];
    models[id] = {
      // without the digest of the upload, which says nothing
      file:
        "asset" in source ? source.asset.slice(source.asset.indexOf("/") + 1) : "made from arrays",
      ...boundsOf(model.object),
      materials: [...model.materials],
      parts    : parts.slice(0, MOST_PARTS).map((part) => describePart(model, part)),
      ...(parts.length > MOST_PARTS ? { leftOut: parts.length - MOST_PARTS } : {}),
    };
  }
  return {
    step,
    up,
    ...boundsOf(),
    camera: {
      position: inScene(eyeOf(orbit)),
      target  : inScene(orbit.target),
      fov     : orbit.fov,
    },
    models,
    problems: [...problems],
  };
}
