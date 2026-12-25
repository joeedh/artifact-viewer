// reads NumPy's .npy files: one array each, with its type and shape written at the start

export type Numbers =
  | Float32Array
  | Float64Array
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

export interface NumberArray {
  readonly shape: readonly number[];
  /** Row by row, whichever way the file has them. */
  readonly values: Numbers;
}

const MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];
const LOW = 2 ** 32;

type Reader = { size: number; read(bytes: ArrayBuffer): Numbers };

function halves(bytes: ArrayBuffer): Float32Array {
  return Float32Array.from(new Uint16Array(bytes), (bits) => {
    const sign = bits & 0x8000 ? -1 : 1;
    const power = (bits >> 10) & 31;
    const part = bits & 1023;
    if (power === 31) {
      return part ? NaN : sign * Infinity;
    }
    return sign * (power ? (1 + part / 1024) * 2 ** (power - 15) : part * 2 ** -24);
  });
}

// as pairs of 32 bits, which is far quicker than through BigInt. Whole numbers are exact to 2^53
function longs(bytes: ArrayBuffer, signed: boolean): Float64Array {
  const low = new Uint32Array(bytes);
  const high = signed ? new Int32Array(bytes) : low;
  const values = new Float64Array(low.length / 2);
  for (let i = 0; i < values.length; i++) {
    values[i] = high[i * 2 + 1] * LOW + low[i * 2];
  }
  return values;
}

const READERS: Record<string, Reader> = {
  f2: { size: 2, read: halves },
  f4: { size: 4, read: (bytes) => new Float32Array(bytes) },
  f8: { size: 8, read: (bytes) => new Float64Array(bytes) },
  i1: { size: 1, read: (bytes) => new Int8Array(bytes) },
  i2: { size: 2, read: (bytes) => new Int16Array(bytes) },
  i4: { size: 4, read: (bytes) => new Int32Array(bytes) },
  i8: { size: 8, read: (bytes) => longs(bytes, true) },
  u1: { size: 1, read: (bytes) => new Uint8Array(bytes) },
  u2: { size: 2, read: (bytes) => new Uint16Array(bytes) },
  u4: { size: 4, read: (bytes) => new Uint32Array(bytes) },
  u8: { size: 8, read: (bytes) => longs(bytes, false) },
  b1: { size: 1, read: (bytes) => new Uint8Array(bytes) },
};

function byRows(values: Numbers, [rows, columns]: readonly number[]): Numbers {
  const turned = values.slice();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      turned[row * columns + column] = values[column * rows + row];
    }
  }
  return turned;
}

/** Reads a whole file. Throws an error in words when it is not one this can read. */
export function parseNpy(file: ArrayBuffer): NumberArray {
  const bytes = new Uint8Array(file);
  if (bytes.length < 10 || MAGIC.some((byte, i) => bytes[i] !== byte)) {
    throw new Error("It is not a NumPy .npy file.");
  }
  const view = new DataView(file);
  const isFirst = bytes[6] === 1;
  const start = isFirst ? 10 : 12;
  const end = start + (isFirst ? view.getUint16(8, true) : view.getUint32(8, true));
  const header = new TextDecoder("latin1").decode(bytes.subarray(start, end));
  const type = /'descr'\s*:\s*'([<>|=])([a-zA-Z]\d*)'/.exec(header);
  const order = /'fortran_order'\s*:\s*(True|False)/.exec(header);
  const sizes = /'shape'\s*:\s*\(([\d,\s]*)\)/.exec(header);
  if (type?.[1] === ">") {
    throw new Error(
      "Its numbers are big-endian. Save it with array.astype(array.dtype.newbyteorder('<'))."
    );
  }
  const reader = type ? READERS[type[2]] : undefined;
  if (!reader || !order || !sizes) {
    const kind = type?.[2] ?? "of a type that is not plain numbers";
    throw new Error(
      `Its numbers are ${kind}. The viewer takes floats and integers of up to 64 bits.`
    );
  }
  const shape = sizes[1].split(",").flatMap((n) => (n.trim() === "" ? [] : [Number(n)]));
  const length = shape.reduce((product, n) => product * n, 1) * reader.size;
  if (end + length > bytes.length) {
    throw new Error("It ends before all its numbers.");
  }
  let values = reader.read(file.slice(end, end + length));
  if (order[1] === "True" && shape.length > 1) {
    if (shape.length > 2) {
      throw new Error("It has more than two dimensions, in Fortran order.");
    }
    values = byRows(values, shape);
  }
  return { shape, values };
}
