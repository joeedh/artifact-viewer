import * as THREE from "three";

import type { NumberArray, Numbers } from "./npy";

// turns arrays that an agent sent into what the drawing needs. Each is worked out once for an array,
// and every error is in words for the agent

/** One number for each element of something, ready to be looked up in a color map. */
export interface Values {
  /** From 0 at the least value to 1 at the greatest, and NaN where there is no value. */
  readonly scaled: Float32Array;
  readonly least: number;
  /** The greatest less the least, or 1 where they are the same. */
  readonly extent: number;
  readonly greatest: number;
  /** Whether some elements have no value. */
  readonly gaps: boolean;
  /** Whether every value there is, is a whole number. */
  readonly whole: boolean;
}

/** How far outside its range an infinite value is put. */
export const FAR = 1e6;

const values = new WeakMap<Numbers, Values>();
const whole = new WeakMap<NumberArray, Uint32Array>();
const attributes = new WeakMap<NumberArray, THREE.BufferAttribute>();
const tights = new WeakMap<object, Float32Array>();

function once<K extends object, T>(known: WeakMap<K, T>, key: K, make: () => T): T {
  let made = known.get(key);
  if (made === undefined) {
    made = make();
    known.set(key, made);
  }
  return made;
}

export function valuesOf(numbers: Numbers): Values {
  return once(values, numbers, () => {
    let [least, greatest, gaps, isWhole] = [Infinity, -Infinity, false, true];
    for (const n of numbers) {
      if (Number.isFinite(n)) {
        least = Math.min(least, n);
        greatest = Math.max(greatest, n);
        isWhole &&= n % 1 === 0;
      } else if (Number.isNaN(n)) {
        gaps = true;
      }
    }
    if (least > greatest) {
      [least, greatest] = [0, 0];
    }
    const extent = greatest - least || 1;
    const scaled = new Float32Array(numbers.length);
    for (let i = 0; i < scaled.length; i++) {
      const n = numbers[i];
      scaled[i] = Math.abs(n) === Infinity ? Math.sign(n) * FAR : (n - least) / extent;
    }
    return { scaled, least, extent, greatest, gaps, whole: isWhole };
  });
}

/** Which of the first so many categories are there, and whether there are later ones or none. */
export interface Categories {
  readonly there: readonly number[];
  readonly others: boolean;
  readonly gaps: boolean;
}

const categories = new WeakMap<Values, Categories>();

export function categoriesOf(field: Values, colored: number): Categories {
  return once(categories, field, () => {
    const there = new Set<number>();
    let [others, gaps] = [false, field.gaps];
    for (const n of field.scaled) {
      const category = Math.round(n * field.extent + field.least);
      if (category >= colored) {
        others = true;
      } else if (category >= 0) {
        there.add(category);
      } else {
        gaps = true;
      }
    }
    return { there: [...there].sort((a, b) => a - b), others, gaps };
  });
}

const sizeOf = ({ shape }: NumberArray) => shape.join(" by ") || "one number";

/** Checks that an array is rows of so many numbers, or all of them one after another. */
function widthOf(array: NumberArray, widths: readonly number[], name: string): number {
  const { shape } = array;
  const width = shape.length === 1 ? widths[0] : shape[1];
  if (shape.length < 1 || shape.length > 2 || !widths.includes(width)) {
    throw new Error(`"${name}" must be rows of ${widths.join(" or ")}, and is ${sizeOf(array)}.`);
  }
  if (array.values.length % width !== 0) {
    throw new Error(`"${name}" must be rows of ${width}, and has ${array.values.length} numbers.`);
  }
  return width;
}

export function listOf(array: NumberArray, name: string): Numbers {
  if (array.shape.length !== 1 && !(array.shape.length === 2 && array.shape[1] === 1)) {
    throw new Error(`"${name}" must be a list of single numbers, and is ${sizeOf(array)}.`);
  }
  return array.values;
}

/** The numbers of an array that names things by their place in a list of `count`. */
export function placesOf(
  array: NumberArray,
  width: number,
  name: string,
  count: number,
  things: string
): Uint32Array {
  if (width === 1) {
    listOf(array, name);
  } else {
    widthOf(array, [width], name);
  }
  const { least, greatest, gaps } = valuesOf(array.values);
  if (array.values.length > 0 && (least < 0 || greatest >= count || gaps)) {
    const wrong = gaps ? "one that is not a number" : least < 0 ? least : greatest;
    throw new Error(`"${name}" names ${things} ${wrong}, and there are ${count}, from 0.`);
  }
  return once(whole, array, () => {
    if (array.values.some((n) => n % 1 !== 0)) {
      throw new Error(`"${name}" must hold whole numbers.`);
    }
    return Uint32Array.from(array.values);
  });
}

const toLinear = (n: number) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);

/** One part of a mesh, as the graphics card takes it. */
export function attributeOf(
  array: NumberArray,
  name: "positions" | "normals" | "uvs" | "colors"
): THREE.BufferAttribute {
  return once(attributes, array, () => {
    const width = widthOf(array, name === "uvs" ? [2] : name === "colors" ? [3, 4] : [3], name);
    const numbers = array.values;
    if (numbers.some((n) => !Number.isFinite(n))) {
      throw new Error(`"${name}" holds something that is not a number.`);
    }
    if (name !== "colors") {
      const made = numbers instanceof Float32Array ? numbers : Float32Array.from(numbers);
      return new THREE.BufferAttribute(made, width);
    }
    // as colors are everywhere else in a step: from 0 to 255 as bytes, or else from 0 to 1
    const full = numbers instanceof Uint8Array ? 255 : 1;
    const made = Float32Array.from(numbers, (n, i) => (i % width === 3 ? n : toLinear(n / full)));
    for (let i = 3; width === 4 && i < made.length; i += 4) {
      made[i] /= full;
    }
    return new THREE.BufferAttribute(made, width);
  });
}

/** An attribute's numbers one after another, however the file packs them. */
export function tight(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
  if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array) {
    return attribute.array;
  }
  return once(tights, attribute, () => {
    const { count, itemSize } = attribute;
    const made = new Float32Array(count * itemSize);
    for (let i = 0; i < made.length; i++) {
      made[i] = attribute.getComponent(Math.floor(i / itemSize), i % itemSize);
    }
    return made;
  });
}
