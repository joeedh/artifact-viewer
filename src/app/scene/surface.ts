import * as THREE from "three";

import type { Vec3 } from "../../shared/scene";
import type { MaterialLook, Part } from "./look";
import { Paint } from "./paint";
import type { ShapeLook } from "./shape";
import { WideLines } from "./wide_lines";

type AnyMaterial = THREE.Material & {
  color?: THREE.Color;
  emissive?: THREE.Color;
  metalness?: number;
  roughness?: number;
  wireframe?: boolean;
  map?: THREE.Texture | null;
};

type Style = "own" | "physical" | "unlit";

const WHITE: Vec3 = [1, 1, 1];

/** One material of one mesh, which the scene can change without changing the file's. */
export class Surface implements Part<MaterialLook> {
  readonly base: MaterialLook;
  private readonly own: AnyMaterial;
  private made: { style: Style; material: AnyMaterial; paint: Paint } | undefined;
  private wide: WideLines | undefined;
  private shown: MaterialLook;
  private shownShape: ShapeLook | undefined;

  constructor(
    readonly model: string,
    readonly mesh: THREE.Mesh | THREE.Points | THREE.Line,
    /** Its place in the mesh's list of materials, where it has a list. */
    private readonly place: number | undefined,
    /** The address of its material, where the file names materials. */
    readonly materialAddress: string | undefined,
    /** The addresses of the nodes it is in, from the outermost in. */
    readonly nodeAddresses: readonly string[]
  ) {
    const { material } = mesh;
    this.own = Array.isArray(material) ? material[place!] : material;
    this.shown = this.base = {
      color    : (this.own.color?.toArray() as Vec3 | undefined) ?? [1, 1, 1],
      emissive : (this.own.emissive?.toArray() as Vec3 | undefined) ?? [0, 0, 0],
      opacity  : this.own.opacity,
      metalness: this.own.metalness ?? 0,
      roughness: this.own.roughness ?? 0.55,
      wireframe: this.own.wireframe ?? false,
      unlit    : false,
      overlay  : 0,
      width    : undefined,
      map      : undefined,
      physical : false,
    };
  }

  /** `shape` is the look of the mesh's arrays, where that is not the file's. */
  show(
    look: MaterialLook,
    textureOf: (asset: string) => THREE.Texture | undefined,
    shape?: ShapeLook
  ) {
    if (look === this.shown && shape === this.shownShape) {
      return;
    }
    this.shown = look;
    this.shownShape = shape;
    const tint = shape?.surface;
    const hasNewColors = shape?.shape.hasNewColors ?? false;
    const vertexColors =
      hasNewColors ||
      (this.own.vertexColors && (!shape || "color" in shape.shape.given.attributes));
    if (look === this.base && !tint && vertexColors === this.own.vertexColors) {
      this.wide?.hide();
      this.put(this.own);
      return;
    }
    const style = this.styleOf(look);
    if (this.made?.style !== style) {
      this.made?.paint.dispose();
      this.made = this.make(style);
    }
    const { material, paint } = this.made;
    this.put(material);

    // the file's own color would tint the colors that a step gives the vertices
    const isPlain = look.color.every((n, i) => n === this.base.color[i]);
    material.color?.setRGB(...(hasNewColors && isPlain ? WHITE : look.color));
    material.emissive?.setRGB(...look.emissive);
    paint.setTint(tint);
    if (material.vertexColors !== vertexColors) {
      material.vertexColors = vertexColors;
      material.needsUpdate = true;
    }
    if (material.metalness !== undefined) {
      material.metalness = look.metalness;
      material.roughness = look.roughness;
    }
    const map = (look.map === undefined ? undefined : textureOf(look.map)) ?? this.own.map ?? null;
    const transparent = this.own.transparent || look.opacity < 1;
    // these three are built into the shader
    if (material.transparent !== transparent || !material.map !== !map) {
      material.needsUpdate = true;
    }
    if (material.map !== undefined) {
      material.map = map;
    }
    material.transparent = transparent;
    material.opacity = look.opacity;
    // what lies behind a see-through surface, or inside it, has to be drawn too
    material.depthWrite = this.own.depthWrite && look.opacity >= 1;

    const filled = this.mesh instanceof THREE.Mesh && !look.wireframe;
    if (material.wireframe !== undefined) {
      material.wireframe = look.wireframe;
    }
    // WebGL's own offset does nothing for lines and points
    material.polygonOffset = filled && look.overlay > 0;
    material.polygonOffsetFactor = material.polygonOffsetUnits = -look.overlay;
    paint.setLayer(filled ? 0 : look.overlay);

    const isWide = this.mesh instanceof THREE.Line && look.width !== undefined;
    material.visible = this.own.visible && !isWide;
    if (isWide && this.own.visible) {
      this.wide ??= new WideLines(this.mesh as THREE.Line, this.place);
      this.wide.show(material, look.width!, look.overlay, tint, shape?.from !== undefined);
    } else {
      this.wide?.hide();
    }
  }

  dispose() {
    this.put(this.own);
    this.wide?.dispose();
    this.made?.paint.dispose();
  }

  private put(material: THREE.Material) {
    if (Array.isArray(this.mesh.material)) {
      this.mesh.material[this.place!] = material;
    } else {
      this.mesh.material = material;
    }
  }

  private styleOf(look: MaterialLook): Style {
    if (look.unlit) {
      return "unlit";
    }
    const isMesh = this.mesh instanceof THREE.Mesh;
    return look.physical && isMesh && this.own.metalness === undefined ? "physical" : "own";
  }

  private make(style: Style) {
    const { own } = this;
    let material: AnyMaterial;
    if (style === "own" || !(this.mesh instanceof THREE.Mesh)) {
      material = own.clone();
    } else {
      material =
        style === "unlit" ? new THREE.MeshBasicMaterial() : new THREE.MeshStandardMaterial();
      const { side, vertexColors, alphaTest, map = null } = own;
      Object.assign(material, { side, vertexColors, alphaTest, map });
    }
    if (style === "unlit") {
      // a color to be read against a legend must reach the screen as it is
      material.toneMapped = false;
    }
    return { style, material, paint: new Paint(material) };
  }
}

/** A color as three.js works with it. */
export function linear(color: string): Vec3 {
  return new THREE.Color(color).toArray() as Vec3;
}
