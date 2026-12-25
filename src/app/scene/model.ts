import * as THREE from "three";

import type { UpAxis } from "../../shared/protocol";
import { disposeAll, materialsOf, type LoadedFile } from "../stage/model_load";
import { addressesFor } from "./addresses";
import type { NodeLook, Part } from "./look";
import { isDrawn, MeshPart, type Drawn } from "./mesh_part";
import { Surface } from "./surface";

/** A thing in the scene that has a place of its own: a model, a node of one, or part of a node. */
export class NodePart implements Part<NodeLook> {
  readonly base: NodeLook;
  private shown: NodeLook;

  constructor(
    readonly model: string,
    readonly address: string,
    readonly object: THREE.Object3D,
    /** What a note's point is measured in: the file's own coordinates, for a whole model. */
    readonly inside = object,
    /** The meshes, lines and points it draws itself, and not those of the nodes in it. */
    readonly drawn: readonly Drawn[] = []
  ) {
    const { visible, position, quaternion, scale } = object;
    this.shown = this.base = {
      visible,
      position  : position.toArray(),
      quaternion: quaternion.toArray(),
      scale     : scale.toArray(),
    };
  }

  /** Moves the object to where `look` has it. Answers whether anything changed. */
  show(look: NodeLook): boolean {
    if (look === this.shown) {
      return false;
    }
    this.shown = look;
    const { object } = this;
    object.visible = look.visible;
    object.position.fromArray(look.position);
    object.quaternion.fromArray(look.quaternion);
    object.scale.fromArray(look.scale);
    return true;
  }
}

/** A model file in a scene, with its parts under the addresses that steps use. */
export class SceneModel {
  /** What a step moves. Its child stands the model upright in the scene. */
  readonly object = new THREE.Group();
  readonly nodes = new Map<string, NodePart>();
  readonly surfaces: Surface[] = [];
  readonly meshes = new Map<THREE.Object3D, MeshPart>();
  readonly materials: ReadonlySet<string>;
  /** About how much memory it takes. */
  readonly bytes: number;

  constructor(
    readonly key: string,
    id: string,
    file: LoadedFile
  ) {
    const upright = new THREE.Group();
    upright.add(file.root);
    this.object.add(upright);

    const nodeNames = addressesFor(id, file.nodes.names);
    const materialNames = addressesFor(id, file.materials.names);
    this.materials = new Set(materialNames);
    this.addNode(id, this.object, drawnBy(this.object, file.nodes.of), upright);
    for (const [object, index] of file.nodes.of) {
      // the loader makes a mesh of its own for each primitive
      const meshes = drawnBy(object, file.nodes.of);
      this.addNode(nodeNames[index], object, meshes);
      if (meshes.length > 1) {
        meshes.forEach((mesh, i) => this.addNode(`${nodeNames[index]}:${i}`, mesh, [mesh]));
      }
    }

    const addressOf = new Map([...this.nodes.values()].map((node) => [node.object, node.address]));
    let bytes = 0;
    const counted = new Set<unknown>();
    this.object.traverse((object) => {
      if (!isDrawn(object)) {
        return;
      }
      const geometry = object.geometry as THREE.BufferGeometry;
      this.meshes.set(object, new MeshPart(key, `${key} ${this.meshes.size}`, object));
      if (!counted.has(geometry)) {
        counted.add(geometry);
        for (const attribute of [geometry.index, ...Object.values(geometry.attributes)]) {
          bytes += attribute?.array.byteLength ?? 0;
        }
      }
      const nodes: string[] = [];
      for (let up: THREE.Object3D | null = object; up; up = up.parent) {
        const address = addressOf.get(up);
        if (address !== undefined) {
          nodes.unshift(address);
        }
      }
      materialsOf(object).forEach((material, i) => {
        const index = file.materials.of.get(material);
        const address = index === undefined ? undefined : materialNames[index];
        const place = Array.isArray(object.material) ? i : undefined;
        this.surfaces.push(new Surface(key, object, place, address, nodes));
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture && !counted.has(value)) {
            counted.add(value);
            const { width = 0, height = 0 } = (value.image ?? {}) as Partial<ImageBitmap>;
            // four bytes a pixel, and a third more for the smaller copies
            bytes += (width * height * 16) / 3;
          }
        }
      });
    });
    this.bytes = bytes;
  }

  get triangles(): number {
    return [...this.meshes.values()].reduce((sum, mesh) => sum + mesh.triangles, 0);
  }

  dispose() {
    this.object.removeFromParent();
    this.surfaces.forEach((surface) => surface.dispose());
    this.meshes.forEach((mesh) => mesh.dispose());
    disposeAll(this.object);
  }

  /** Turns the file from its own up axis to the scene's. */
  stand(up: UpAxis, sceneUp: UpAxis) {
    const quarter = up === sceneUp ? 0 : up === "z" ? -1 : 1;
    this.object.children[0].rotation.x = (quarter * Math.PI) / 2;
  }

  private addNode(
    address: string,
    object: THREE.Object3D,
    drawn: readonly Drawn[],
    inside = object
  ) {
    this.nodes.set(address, new NodePart(this.key, address, object, inside, drawn));
  }
}

// the meshes a node draws itself, and not those of the nodes under it
function drawnBy(node: THREE.Object3D, nodes: ReadonlyMap<THREE.Object3D, number>): Drawn[] {
  const inner = node.children.flatMap((child) => (nodes.has(child) ? [] : drawnBy(child, nodes)));
  return isDrawn(node) ? [node, ...inner] : inner;
}
