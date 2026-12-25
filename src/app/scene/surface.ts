import * as THREE from "three";

import type { Vec3 } from "../../shared/scene";
import type { MaterialLook, Part } from "./look";

/** How much nearer the camera one overlay layer draws a line or a point, as a share of its distance. */
const SHIFT = 0.002;

type AnyMaterial = THREE.Material & {
  color?: THREE.Color;
  emissive?: THREE.Color;
  metalness?: number;
  roughness?: number;
  wireframe?: boolean;
  map?: THREE.Texture | null;
};

type Style = "own" | "physical" | "unlit";

/** One material of one mesh, which the scene can change without changing the file's. */
export class Surface implements Part<MaterialLook> {
  readonly base: MaterialLook;
  private readonly own: AnyMaterial;
  private made: { style: Style; material: AnyMaterial; shift: { value: number } } | undefined;
  private shown: MaterialLook;

  constructor(
    readonly model: string,
    private readonly mesh: THREE.Mesh | THREE.Points | THREE.Line,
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
      map      : undefined,
      physical : false,
    };
  }

  isOf(mesh: THREE.Object3D): boolean {
    return this.mesh === mesh;
  }

  show(look: MaterialLook, textureOf: (asset: string) => THREE.Texture | undefined) {
    if (look === this.shown) {
      return;
    }
    this.shown = look;
    if (look === this.base) {
      this.put(this.own);
      return;
    }
    const style = this.styleOf(look);
    if (this.made?.style !== style) {
      this.made?.material.dispose();
      this.made = this.make(style);
    }
    const { material, shift } = this.made;
    this.put(material);

    material.color?.setRGB(...look.color);
    material.emissive?.setRGB(...look.emissive);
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
    shift.value = filled ? 0 : look.overlay * SHIFT;
  }

  dispose() {
    this.put(this.own);
    this.made?.material.dispose();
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
    return { style, material, shift: addShift(material) };
  }
}

// draws the material as if it were nearer the camera, in depth alone, by a share of the distance
function addShift(material: THREE.Material): { value: number } {
  const shift = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.overlayShift = shift;
    shader.vertexShader = `uniform float overlayShift;
${shader.vertexShader.replace(
  "#include <project_vertex>",
  `#include <project_vertex>
if (overlayShift > 0.0) {
  float nearer = gl_Position.w * (1.0 - overlayShift);
  gl_Position.z = (projectionMatrix[3][2] / nearer - projectionMatrix[2][2]) * gl_Position.w;
}`
)}`;
  };
  material.customProgramCacheKey = () => "overlay-shift";
  return shift;
}

/** A color as three.js works with it. */
export function linear(color: string): Vec3 {
  return new THREE.Color(color).toArray() as Vec3;
}
