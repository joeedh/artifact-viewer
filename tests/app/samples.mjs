import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as THREE from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";

// files of each kind the viewer shows, made by code so that the tests need nothing from outside

/** A glTF box beside its buffer, as an exporter writes the two. */
function boxGltf() {
  const box = new THREE.BoxGeometry(2, 1, 3);
  const position = Buffer.from(new Float32Array(box.attributes.position.array).buffer);
  const normal = Buffer.from(new Float32Array(box.attributes.normal.array).buffer);
  const index = Buffer.from(new Uint16Array(box.index.array).buffer);
  const bin = Buffer.concat([position, normal, index]);
  const view = (byteOffset, byteLength) => ({ buffer: 0, byteOffset, byteLength });
  const gltf = {
    asset      : { version: "2.0" },
    scene      : 0,
    scenes     : [{ nodes: [0] }],
    nodes      : [{ mesh: 0 }],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.25, 0.1, 1], metallicFactor: 0 } },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    buffers    : [{ uri: "box.bin", byteLength: bin.length }],
    bufferViews: [
      view(0, position.length),
      view(position.length, normal.length),
      view(position.length + normal.length, index.length),
    ],
    accessors: [
      {
        bufferView   : 0,
        componentType: 5126,
        count        : 24,
        type         : "VEC3",
        min          : [-1, -0.5, -1.5],
        max          : [1, 0.5, 1.5],
      },
      { bufferView: 1, componentType: 5126, count: 24, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: 36, type: "SCALAR" },
    ],
  };
  return { gltf: JSON.stringify(gltf), bin };
}

const svg = (w, h, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 3}" fill="white"/></svg>`;

/** Writes the samples into `dir`. */
export async function writeSamples(dir) {
  await mkdir(dir, { recursive: true });
  const { gltf, bin } = boxGltf();
  const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(10, 3, 160, 24));
  const files = {
    "box.gltf" : gltf,
    "box.bin"  : bin,
    "knot.stl" : Buffer.from(new STLExporter().parse(knot, { binary: true }).buffer),
    "wide.svg" : svg(1600, 600, "#3d7d8c"),
    "tall.svg" : svg(600, 1000, "#a8552f"),
    "notes.md":
      "# Lighting pass\n\nThe key light moved **up and left**. Compare with ![before](tall.svg)\n\n- shadows are softer\n- the rim is gone\n\n| Light | Power |\n| --- | --- |\n| Key | 1.6 |\n| Fill | 0.4 |\n",
    "build.log":
      Array.from(
        { length: 400 },
        (_, i) => `[${i}] compiled module_${i}.cpp in ${(i * 37) % 900} ms`
      ).join("\n") + "\n",
    "page.html":
      '<!doctype html><link rel="stylesheet" href="page.css"><h1>Report</h1><img src="wide.svg" width="300"><p id="out"></p><script>let r; try { r = String(parent.document.title) } catch (e) { r = "blocked" } document.getElementById("out").textContent = "parent: " + r</script>',
    "page.css" : "body { font: 18px sans-serif; margin: 2em; color: #234 }",
    "data.xyz" : "unknown",
  };
  await Promise.all(Object.entries(files).map(([name, data]) => writeFile(join(dir, name), data)));
  return Object.keys(files);
}
