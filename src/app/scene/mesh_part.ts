import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";

import type { Part } from "./look";
import { Paint } from "./paint";
import { Moving, Shape, type ShapeLook } from "./shape";

export type Drawn = THREE.Mesh | THREE.Points | THREE.Line;

/** Whether an object draws something of a model's own, and not the values on its edges. */
export function isDrawn(object: THREE.Object3D): object is Drawn {
  return (
    (object instanceof THREE.Mesh && !(object instanceof LineSegments2)) ||
    object instanceof THREE.Points ||
    object instanceof THREE.Line
  );
}

/** All that `object` and what is in it draw. */
export function drawnIn(object: THREE.Object3D): Drawn[] {
  const drawn: Drawn[] = [];
  object.traverse((inner) => {
    if (isDrawn(inner)) {
      drawn.push(inner);
    }
  });
  return drawn;
}

/** Lines over a mesh's edges, as many pixels wide as a step asks. Their colors take no light. */
class EdgeLines {
  readonly object: LineSegments2;
  private readonly paint: Paint;
  private readonly material = new LineMaterial({ toneMapped: false });

  constructor() {
    this.object = new LineSegments2(undefined, this.material);
    this.paint = new Paint(this.material);
  }

  show(tint: NonNullable<ShapeLook["lines"]>, geometry: THREE.BufferGeometry, layer: number) {
    this.object.geometry = geometry as LineSegments2["geometry"];
    this.material.linewidth = tint.width;
    this.paint.setTint(tint);
    this.paint.setLayer(layer);
  }

  dispose() {
    this.object.removeFromParent();
    this.paint.dispose();
  }
}

/** One mesh, or cloud of points, of a model, whose arrays a scene can change. */
export class MeshPart implements Part<ShapeLook> {
  readonly base: ShapeLook;
  private shown: ShapeLook;
  private moving: Moving | undefined;
  private lines: EdgeLines | undefined;

  constructor(
    readonly model: string,
    /** Names it among all the meshes of the scene. */
    readonly key: string,
    readonly mesh: Drawn
  ) {
    const shape = new Shape(key, mesh.geometry as THREE.BufferGeometry);
    this.shown = this.base = { shape, t: 1 };
  }

  /** What was last shown, in the numbering that steps use. */
  get given(): THREE.BufferGeometry {
    return this.shown.shape.given;
  }

  get triangles(): number {
    return this.mesh instanceof THREE.Mesh ? this.shown.shape.triangles : 0;
  }

  /** Answers whether anything changed. */
  show(look: ShapeLook): boolean {
    if (look === this.shown) {
      return false;
    }
    this.shown = look;
    const { mesh, moving } = this;
    if (!moving || moving.from !== look.from || moving.shape !== look.shape) {
      this.moving = Moving.of(look);
      moving?.dispose();
    }
    this.moving?.show(look.t);
    mesh.geometry = this.moving?.drawn ?? look.shape.drawn;
    if (mesh instanceof THREE.SkinnedMesh || mesh instanceof THREE.InstancedMesh) {
      // worked out from the arrays it had before
      mesh.boundingBox = mesh.boundingSphere = null;
    }

    const lines = this.moving?.lines ?? look.shape.lines;
    if (look.lines && lines) {
      this.lines ??= new EdgeLines();
      mesh.add(this.lines.object);
      this.lines.show(look.lines, lines, 1);
    } else {
      // kept, since making it again would build its shader again
      this.lines?.object.removeFromParent();
    }
    return true;
  }

  /** The place of a vertex in the mesh's own coordinates, by its number in the mesh as given. */
  vertexAt(index: number): THREE.Vector3 {
    const { mesh, given } = this;
    const vertex = new THREE.Vector3();
    if (!(mesh instanceof THREE.Mesh)) {
      return vertex.fromBufferAttribute(given.attributes.position, index);
    }
    const drawn = mesh.geometry as THREE.BufferGeometry;
    mesh.geometry = given;
    mesh.getVertexPosition(index, vertex);
    mesh.geometry = drawn;
    return vertex;
  }

  /** The middle of a triangle in the mesh's own coordinates, by its number in the mesh as given. */
  middleOf(face: number): THREE.Vector3 {
    const { index } = this.given;
    const middle = new THREE.Vector3();
    for (const corner of [0, 1, 2].map((k) => face * 3 + k)) {
      middle.add(this.vertexAt(index ? index.getX(corner) : corner));
    }
    return middle.divideScalar(3);
  }

  dispose() {
    this.moving?.dispose();
    this.lines?.dispose();
    this.mesh.geometry = this.base.shape.given;
  }
}
