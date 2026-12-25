/** The bytes of a NumPy file, as `np.save` writes them. */
export function npy(
  numbers: readonly number[],
  shape: readonly number[],
  type = "<f4",
  inColumns = false
): Buffer {
  const bytes = Buffer.alloc(numbers.length * Number(type.slice(2)));
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  numbers.forEach((n, i) => {
    const at = i * Number(type.slice(2));
    switch (type.slice(1)) {
      case "f4":
        return view.setFloat32(at, n, true);
      case "f8":
        return view.setFloat64(at, n, true);
      case "i8":
        return view.setBigInt64(at, BigInt(n), true);
      case "u8":
        return view.setBigUint64(at, BigInt(n), true);
      case "i4":
        return view.setInt32(at, n, true);
      case "u2":
        return view.setUint16(at, n, true);
      case "u1":
        return view.setUint8(at, n);
      default:
        throw new Error(`no ${type} here`);
    }
  });
  const sizes = shape.length === 1 ? `${shape[0]},` : shape.join(", ");
  const text = `{'descr': '${type}', 'fortran_order': ${inColumns ? "True" : "False"}, 'shape': (${sizes}), }`;
  // the numbers start at a multiple of 64
  const header = `${text.padEnd(64 * Math.ceil((text.length + 11) / 64) - 11)}\n`;
  const start = Buffer.from([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, 0, 0]);
  start.writeUInt16LE(header.length, 8);
  return Buffer.concat([start, Buffer.from(header, "latin1"), bytes]);
}

/** A sheet of `n` by `n` squares from 0 to 1 in X and Y, facing Z, each cut into two triangles. */
export function sheet(n: number, height: (x: number, y: number) => number = () => 0) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      positions.push(i / n, j / n, height(i / n, j / n));
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  }
  return { positions, indices, vertices: (n + 1) ** 2, triangles: 2 * n * n };
}
