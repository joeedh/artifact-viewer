import * as THREE from "three";

import { colorTable, mapKey, NO_VALUE, TABLE_SIZE } from "./colormaps";
import type { Tint } from "./shape";

/** How much nearer the camera one overlay layer draws a line or a point, as a share of its distance. */
const SHIFT = 0.002;

const VERTEX_HEAD = `uniform float overlayShift;
#ifdef SHOWS_FIELD
attribute vec2 fieldValue;
#ifdef TWO_ENDS
attribute vec2 fieldEnd;
#endif
varying vec2 vField;
#endif
`;

const VERTEX = `
if (overlayShift > 0.0) {
  float nearer = gl_Position.w * (1.0 - overlayShift);
  gl_Position.z = (projectionMatrix[3][2] / nearer - projectionMatrix[2][2]) * gl_Position.w;
}
#ifdef SHOWS_FIELD
vField = fieldValue;
#endif
`;

// three.js cuts a wide line off just before the camera, but leaves its colors as at its ends
const WIDE_LINE = `
#ifdef TWO_ENDS
float along = position.y < 0.5 ? 0.0 : 1.0;
float fromZ = (modelViewMatrix * vec4(instanceStart, 1.0)).z;
float toZ = (modelViewMatrix * vec4(instanceEnd, 1.0)).z;
if (perspective && (fromZ < 0.0) != (toZ < 0.0)) {
  along = clamp((mvPosition.z - fromZ) / (toZ - fromZ), 0.0, 1.0);
}
#ifdef USE_COLOR
vColor.xyz = mix(instanceColorStart, instanceColorEnd, along);
#endif
#ifdef SHOWS_FIELD
vField = mix(fieldValue, fieldEnd, along);
#endif
#endif
`;

const FRAGMENT_HEAD = `#ifdef SHOWS_FIELD
uniform sampler2D fieldColors;
uniform vec2 fieldScale;
uniform bool fieldSteps;
uniform vec3 fieldGap;
varying vec2 vField;
#endif
`;

// the table is read at the middles of its colors
const FRAGMENT = `
#ifdef SHOWS_FIELD
{
  const float last = ${TABLE_SIZE - 1}.0;
  float at = vField.x * fieldScale.x + fieldScale.y;
  if (fieldSteps) {
    at = floor(at * last + 0.5) / last;
  }
  bool isGap = vField.y < 0.999 || (fieldSteps && at < 0.0);
  vec2 place = vec2((clamp(at, 0.0, 1.0) * last + 0.5) / (last + 1.0), 0.5);
  diffuseColor.rgb = isGap ? fieldGap : texture2D(fieldColors, place).rgb;
}
#endif
`;

/**
 * How bright a color for a value stays where its surface is seen edge on. It is darkest there and
 * nowhere brighter than in the legend, and no light changes its hue, so the values can be read.
 */
const EDGE_ON = 0.4;

const SHADE = `
#ifdef SHOWS_FIELD
outgoingLight = diffuseColor.rgb *
  mix(${EDGE_ON}, 1.0, abs(dot(normalize(normal), normalize(vViewPosition))));
#endif
`;

/**
 * What the viewer adds to a material's shader: a shift in depth, as if the material were nearer the
 * camera, and the colors of a field, looked up for each pixel.
 */
export class Paint {
  private readonly shift = { value: 0 };
  private readonly colors: { value: THREE.DataTexture | null } = { value: null };
  private readonly scale = { value: new THREE.Vector2() };
  private readonly steps = { value: false };
  private readonly toneMapped: boolean;
  private map: string | undefined;

  constructor(private readonly material: THREE.Material) {
    this.toneMapped = material.toneMapped;
    const gap = { value: new THREE.Color(NO_VALUE) };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        overlayShift: this.shift,
        fieldColors : this.colors,
        fieldScale  : this.scale,
        fieldSteps  : this.steps,
        fieldGap    : gap,
      });
      // a wide line's shader places its points itself
      const after = shader.vertexShader.includes("#include <project_vertex>")
        ? "#include <project_vertex>"
        : "gl_Position = clip;";
      const cut = "#include <fog_vertex>";
      shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace(after, after + VERTEX);
      if (after !== "#include <project_vertex>") {
        shader.vertexShader = shader.vertexShader.replace(cut, WIDE_LINE + cut);
      }
      const colored = "#include <color_fragment>";
      shader.fragmentShader =
        FRAGMENT_HEAD + shader.fragmentShader.replace(colored, colored + FRAGMENT);
      // an unlit material has no normals, and draws the color as it is
      if (shader.fragmentShader.includes("#include <normal_fragment_begin>")) {
        const last = "#include <opaque_fragment>";
        shader.fragmentShader = shader.fragmentShader.replace(last, SHADE + last);
      }
    };
    material.customProgramCacheKey = () => "viewer-paint";
  }

  /** Draws the material nearer the camera by so many overlay layers. */
  setLayer(layer: number) {
    this.shift.value = layer * SHIFT;
  }

  setTint(tint: Tint | undefined) {
    const { material } = this;
    const isOn = material.defines?.SHOWS_FIELD !== undefined;
    if (isOn !== (tint !== undefined)) {
      material.defines = { ...material.defines };
      if (tint) {
        material.defines.SHOWS_FIELD = "";
      } else {
        delete material.defines.SHOWS_FIELD;
      }
      material.toneMapped = tint ? false : this.toneMapped;
      material.needsUpdate = true;
    }
    if (!tint) {
      return;
    }
    const { field, map, range } = tint;
    const { least, extent } = field.values;
    this.steps.value = map === "categories";
    const [from, to] = this.steps.value ? [0, TABLE_SIZE - 1] : range;
    this.scale.value.set(extent / (to - from), (least - from) / (to - from));
    if (this.map !== mapKey(map)) {
      this.map = mapKey(map);
      this.colors.value?.dispose();
      const table = new THREE.DataTexture(colorTable(map), TABLE_SIZE, 1);
      table.colorSpace = THREE.SRGBColorSpace;
      table.minFilter = table.magFilter = THREE.LinearFilter;
      table.needsUpdate = true;
      this.colors.value = table;
    }
  }

  dispose() {
    this.colors.value?.dispose();
    this.material.dispose();
  }
}
