/** A small glTF file, whole in one string: a plate with a box, a flat decal and a line on it. */
export function sampleGltf(): string {
  const chunks: Buffer[] = [];
  const views: object[] = [];
  const accessors: object[] = [];
  const add = (data: Float32Array | Uint16Array, type: "VEC3" | "SCALAR", bounds?: object) => {
    const bytes = Buffer.from(data.buffer);
    const byteOffset = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    // each view has to start at a multiple of four bytes
    chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    views.push({ buffer: 0, byteOffset, byteLength: bytes.length });
    accessors.push({
      bufferView   : views.length - 1,
      componentType: data instanceof Float32Array ? 5126 : 5123,
      count        : data.length / (type === "VEC3" ? 3 : 1),
      type,
      ...bounds,
    });
    return accessors.length - 1;
  };
  const box = (x: number, y: number, z: number, material: number) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    for (let axis = 0; axis < 3; axis++) {
      for (const side of [-1, 1]) {
        const start = positions.length / 3;
        for (const [u, v] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          const p = [0, 0, 0];
          p[axis] = side;
          p[(axis + 1) % 3] = u * side;
          p[(axis + 2) % 3] = v;
          positions.push((p[0] * x) / 2, (p[1] * y) / 2, (p[2] * z) / 2);
          normals.push(...[0, 1, 2].map((i) => (i === axis ? side : 0)));
        }
        indices.push(...[0, 1, 2, 0, 2, 3].map((i) => i + start));
      }
    }
    const half = [x / 2, y / 2, z / 2];
    return {
      attributes: {
        POSITION: add(new Float32Array(positions), "VEC3", { min: half.map((n) => -n), max: half }),
        NORMAL  : add(new Float32Array(normals), "VEC3"),
      },
      indices   : add(new Uint16Array(indices), "SCALAR"),
      material,
    };
  };
  const flat = [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5];
  const decal = {
    attributes: {
      POSITION: add(new Float32Array(flat), "VEC3", { min: [-0.5, 0, -0.5], max: [0.5, 0, 0.5] }),
      NORMAL  : add(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), "VEC3"),
    },
    indices   : add(new Uint16Array([0, 1, 2, 0, 2, 3]), "SCALAR"),
    material  : 2,
  };
  const line = {
    attributes: {
      POSITION: add(new Float32Array([-1.8, 0, 1.2, 1.8, 0, 1.2]), "VEC3", {
        min: [-1.8, 0, 1.2],
        max: [1.8, 0, 1.2],
      }),
    },
    mode      : 1,
    material  : 2,
  };
  const meshes = [
    [box(4, 0.2, 3, 0)],
    [box(0.6, 0.6, 0.6, 1)],
    [decal],
    [line],
    [box(0.4, 1, 0.4, 1), box(0.8, 0.1, 0.8, 0)],
  ].map((primitives) => ({ primitives }));
  const color = (name: string, baseColorFactor: number[]) => ({
    name,
    pbrMetallicRoughness: { baseColorFactor, metallicFactor: 0, roughnessFactor: 0.6 },
  });
  return JSON.stringify({
    asset : { version: "2.0" },
    scene : 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: "Plate", mesh: 0, children: [1, 2, 3, 4, 5] },
      { name: "Box", mesh: 1, translation: [1.2, 0.4, 0] },
      // the decal and the line lie exactly in the plate's top
      { name: "Decal", mesh: 2, translation: [-0.8, 0.1, 0] },
      { name: "Weld", mesh: 3, translation: [0, 0.1, 0] },
      { name: "Box", mesh: 1, translation: [0, 0.4, -0.9] },
      { name: "Post", mesh: 4, translation: [1.2, 0.6, 1] },
    ],
    meshes,
    materials: [
      color("Steel", [0.35, 0.4, 0.45, 1]),
      color("Paint", [0.1, 0.35, 0.5, 1]),
      color("Mark", [0.9, 0.6, 0.05, 1]),
    ],
    accessors,
    bufferViews: views,
    buffers: [
      {
        byteLength: chunks.reduce((sum, chunk) => sum + chunk.length, 0),
        uri: `data:application/octet-stream;base64,${Buffer.concat(chunks).toString("base64")}`,
      },
    ],
  });
}
