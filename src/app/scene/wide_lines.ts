import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import { FIELD_END, FIELD_VALUE, type Tint } from "./shape";
import { Paint } from "./paint";

/** The least and most numbers that tell one set of see-through lines from another. */
const [FIRST_MARK, LAST_MARK] = [1, 255];
let lastMark = LAST_MARK;

/**
 * The lines of a file, drawn wider than the one pixel that WebGL makes of them. They are a child of
 * the file's own object, which then draws nothing itself.
 */
export class WideLines {
  private readonly object: LineSegments2;
  private readonly material = new LineMaterial();
  private readonly paint: Paint;
  private drawn: THREE.BufferGeometry | undefined;

  constructor(
    private readonly line: THREE.Line,
    /** Its place in the object's list of materials, where it has a list. */
    private readonly place: number | undefined
  ) {
    this.object = new LineSegments2(new LineSegmentsGeometry(), this.material);
    // the box of the file's own object is what counts
    this.object.frustumCulled = false;
    this.material.defines.TWO_ENDS = "";
    this.paint = new Paint(this.material);

    // the round ends of two segments lie over each other where they meet. Each pixel is marked, and
    // drawn once, so that they do not show as darker dots in see-through lines
    lastMark = lastMark === LAST_MARK ? FIRST_MARK : lastMark + 1;
    this.material.stencilRef = lastMark;
    this.material.stencilFunc = THREE.NotEqualStencilFunc;
    this.material.stencilZPass = THREE.ReplaceStencilOp;
  }

  /** Draws the lines as `own`, the file's kind of material, has them. */
  show(
    own: THREE.Material & { color?: THREE.Color },
    width: number,
    layer: number,
    tint: Tint | undefined,
    /** Whether the arrays change from one picture to the next. */
    moves: boolean
  ) {
    const { line, material, paint } = this;
    const geometry = line.geometry as THREE.BufferGeometry;
    if (geometry !== this.drawn || moves) {
      this.build(geometry);
    }
    material.color.copy(own.color ?? new THREE.Color(1, 1, 1));
    const vertexColors = own.vertexColors && geometry.attributes.color !== undefined;
    const isClear = own.transparent;
    if (material.vertexColors !== vertexColors || material.transparent !== isClear) {
      material.needsUpdate = true;
    }
    material.vertexColors = vertexColors;
    material.transparent = material.stencilWrite = isClear;
    material.opacity = own.opacity;
    material.depthWrite = own.depthWrite;
    material.depthTest = own.depthTest;
    material.linewidth = width;
    paint.setTint(tint);
    if (material.toneMapped !== own.toneMapped) {
      material.toneMapped = own.toneMapped;
      material.needsUpdate = true;
    }
    paint.setLayer(layer);
    line.add(this.object);
  }

  hide() {
    this.object.removeFromParent();
  }

  dispose() {
    this.hide();
    this.object.geometry.dispose();
    this.paint.dispose();
  }

  private build(geometry: THREE.BufferGeometry) {
    const ends = endsOf(this.line, geometry, this.place);
    const { position, color } = geometry.attributes;
    const values = geometry.attributes[FIELD_VALUE];
    const take = (attribute: typeof position, size: number, order: ArrayLike<number> = ends) => {
      const out = new Float32Array(order.length * size);
      for (let i = 0; i < out.length; i++) {
        out[i] = attribute.getComponent(order[Math.floor(i / size)], i % size);
      }
      return out;
    };
    const made = new LineSegmentsGeometry();
    made.setPositions(take(position, 3));
    if (color) {
      made.setColors(take(color, 3));
    }
    if (values) {
      for (const [name, end] of [
        [FIELD_VALUE, 0],
        [FIELD_END, 1],
      ] as const) {
        const order = ends.filter((_, i) => i % 2 === end);
        made.setAttribute(name, new THREE.InstancedBufferAttribute(take(values, 2, order), 2));
      }
    }
    this.object.geometry.dispose();
    this.object.geometry = made;
    this.drawn = geometry;
  }
}

/** The vertices at the two ends of each segment that `line` draws, one segment after another. */
function endsOf(line: THREE.Line, geometry: THREE.BufferGeometry, place?: number): Uint32Array {
  const { index, attributes, groups } = geometry;
  const total = (index ?? attributes.position).count;
  const runs =
    place === undefined
      ? [{ start: 0, count: total }]
      : groups.filter(({ materialIndex = 0 }) => materialIndex === place);
  const ends: number[] = [];
  for (const { start, count } of runs) {
    const length = Math.min(count, total - start);
    if (line instanceof THREE.LineSegments) {
      for (let i = 0; i + 1 < length; i += 2) {
        ends.push(start + i, start + i + 1);
      }
      continue;
    }
    for (let i = 0; i + 1 < length; i++) {
      ends.push(start + i, start + i + 1);
    }
    if (line instanceof THREE.LineLoop && length > 2) {
      ends.push(start + length - 1, start);
    }
  }
  return Uint32Array.from(index ? ends.map((i) => index.getX(i)) : ends);
}
