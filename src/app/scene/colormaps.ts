import type { ColorBy } from "../../shared/scene";

// colors for numbers. A map is a table of 256 colors, which the graphics card looks up for meshes
// and the legend paints

export type ColorMap = ColorBy["map"];

// viridis and magma follow matplotlib's, at 17 places, and coolwarm is Kenneth Moreland's
const STOPS: Record<Exclude<ColorMap & string, "categories">, readonly string[]> = {
  viridis: [
    "#440154",
    "#47186a",
    "#472d7b",
    "#424086",
    "#3b528b",
    "#34628e",
    "#2c728e",
    "#25828d",
    "#21918c",
    "#21a088",
    "#28ae80",
    "#3ebc74",
    "#5ec962",
    "#82d44a",
    "#addc30",
    "#d9e21f",
    "#fde725",
  ],
  magma: [
    "#000004",
    "#0a0a27",
    "#1d1147",
    "#361166",
    "#51127c",
    "#691b83",
    "#822681",
    "#9d2d7f",
    "#b73779",
    "#d1436d",
    "#e75263",
    "#f56b5e",
    "#fc8961",
    "#fea470",
    "#fec287",
    "#f9e4a3",
    "#fcfdbf",
  ],
  coolwarm: [
    "#3b4cc0",
    "#4e68d7",
    "#6282ea",
    "#779af7",
    "#8db0fe",
    "#a3c2ff",
    "#b8d0f9",
    "#ccd9ee",
    "#dddddd",
    "#ecd3c6",
    "#f5c4ad",
    "#f7b194",
    "#f49a7b",
    "#ec7f63",
    "#de614c",
    "#cb3e38",
    "#b40426",
  ],
  gray    : ["#000000", "#ffffff"],
};

/**
 * The colors of categories 0 to 7. Only the first three can all be told apart by everybody, side by
 * side in any order. No eight colors can, so there are no more than these, and none is used twice.
 */
export const CATEGORIES: readonly string[] = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
];

/** What has no value, and every category after the last that has a color. */
export const NO_VALUE = "#707070";

export const TABLE_SIZE = 256;

type Rgb = [number, number, number];

function bytesOf(color: string): Rgb {
  const digits = color.slice(1);
  const pairs = digits.length === 3 ? [...digits].map((d) => d + d) : digits.match(/../g)!;
  return pairs.map((pair) => parseInt(pair, 16)) as Rgb;
}

/** The colors of a map from its least value to its greatest, as four bytes of sRGB each. */
export function colorTable(map: ColorMap): Uint8Array {
  const table = new Uint8Array(TABLE_SIZE * 4).fill(255);
  const stops = (Array.isArray(map) ? map : map === "categories" ? CATEGORIES : STOPS[map]).map(
    bytesOf
  );
  for (let i = 0; i < TABLE_SIZE; i++) {
    let color: readonly number[];
    if (map === "categories") {
      color = stops[i] ?? bytesOf(NO_VALUE);
    } else {
      const at = (i / (TABLE_SIZE - 1)) * (stops.length - 1);
      const [from, to] = [stops[Math.floor(at)], stops[Math.ceil(at)]];
      color = from.map((n, k) => Math.round(n + (to[k] - n) * (at % 1)));
    }
    table.set(color, i * 4);
  }
  return table;
}

export function mapKey(map: ColorMap): string {
  return Array.isArray(map) ? map.join() : map;
}

/** Writes a number with as many digits as a range of width `span` makes worth reading. */
export function numberLabel(n: number, span: number): string {
  if (n === 0) {
    return "0";
  }
  const size = Math.abs(n);
  const digits = span > 0 ? Math.floor(Math.log10(size)) - Math.floor(Math.log10(span)) + 4 : 4;
  if (size >= 1e6 || size < 1e-3) {
    return n.toExponential(Math.max(0, Math.min(8, digits - 1))).replace(/\.?0+e/, "e");
  }
  return String(Number(n.toPrecision(Math.max(1, Math.min(12, digits)))));
}
