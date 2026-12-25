import {
  CATEGORIES,
  colorTable,
  NO_VALUE,
  numberLabel,
  TABLE_SIZE,
  type ColorMap,
} from "./colormaps";
import { fontOf, paper, type NoteStyle } from "./note_paint";
import { NOTE, type Box, type Lettering, type Size } from "./notes";

// says what the colors in a picture mean. It stands in the top right corner

export interface LegendEntry {
  readonly title: string;
  readonly map: ColorMap;
  readonly least: number;
  readonly greatest: number;
  /** The categories that are there, for a map of categories. */
  readonly categories?: readonly number[];
  /** Whether some categories have no color of their own. */
  readonly others: boolean;
  /** Whether some places have no value. */
  readonly gaps: boolean;
}

interface Swatch {
  readonly color: string;
  readonly text: string;
}

interface Row extends LegendEntry {
  readonly name: string;
  readonly swatches: readonly Swatch[];
  readonly y: number;
}

export interface Legend extends Box {
  readonly rows: readonly Row[];
  /** How many entries there was no room for. */
  readonly leftOut: number;
}

const EDGE = 8;
const WIDTH = 176;
const BAR = 10;
const GAP = 10;
/** How many swatches stand side by side. */
const ACROSS = 4;
const LETTERS = 18;

function swatchesOf({ categories, others, gaps }: LegendEntry): Swatch[] {
  return [
    ...(categories ?? []).map((n) => ({ color: CATEGORIES[n], text: String(n) })),
    ...(others ? [{ color: NO_VALUE, text: "other" }] : []),
    ...(gaps ? [{ color: NO_VALUE, text: "no value" }] : []),
  ];
}

const linesOf = (count: number) => Math.ceil(count / ACROSS);

/** Places the entries in a picture, as many as take half its height, or nothing for none. */
export function layOutLegend(
  entries: readonly LegendEntry[],
  view: Size,
  { scale, measure }: Lettering
): Legend | undefined {
  const inner = (WIDTH - NOTE.padX * 2) * scale;
  const rows: Row[] = [];
  let height = NOTE.padY * scale;
  for (const entry of entries) {
    const swatches = swatchesOf(entry);
    const bar = entry.categories ? 0 : BAR + LETTERS;
    const tall = (LETTERS + bar + linesOf(swatches.length) * LETTERS) * scale;
    const top = height + (rows.length > 0 ? GAP * scale : 0);
    if (rows.length > 0 && top + tall > view.height / 2) {
      break;
    }
    let name = entry.title;
    while (name.length > 1 && measure(name) > inner) {
      name = `${name.replace(/…$/, "").slice(0, -1)}…`;
    }
    rows.push({ ...entry, name, swatches, y: top });
    height = top + tall;
  }
  if (rows.length === 0) {
    return undefined;
  }
  const width = WIDTH * scale;
  const leftOut = entries.length - rows.length;
  height += leftOut > 0 ? LETTERS * scale : 0;
  return {
    x: view.width - (EDGE + WIDTH) * scale,
    y: EDGE * scale,
    width,
    height: height + NOTE.padY * scale,
    rows,
    leftOut,
  };
}

function bar(
  g: CanvasRenderingContext2D,
  map: ColorMap,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const table = colorTable(map);
  const fill = g.createLinearGradient(x, 0, x + w, 0);
  for (let i = 0; i < TABLE_SIZE; i += 5) {
    const [r, g2, b] = table.subarray(i * 4);
    fill.addColorStop(i / (TABLE_SIZE - 1), `rgb(${r} ${g2} ${b})`);
  }
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
}

export function paintLegend(
  g: CanvasRenderingContext2D,
  legend: Legend,
  style: NoteStyle,
  scale: number
) {
  g.save();
  g.textBaseline = "middle";
  paper(g, legend, style, scale);
  const x = legend.x + NOTE.padX * scale;
  const width = legend.width - NOTE.padX * 2 * scale;
  const middle = (LETTERS / 2) * scale;
  for (const row of legend.rows) {
    let y = legend.y + row.y;
    g.textAlign = "left";
    g.fillStyle = style.ink;
    g.font = fontOf(style, scale, 650);
    g.fillText(row.name, x, y + middle);
    y += LETTERS * scale;
    g.font = fontOf(style, scale);
    if (!row.categories) {
      const { least, greatest } = row;
      bar(g, row.map, x, y, width, BAR * scale);
      y += BAR * scale;
      g.fillStyle = style.ink;
      g.fillText(numberLabel(least, greatest - least), x, y + middle);
      g.textAlign = "right";
      g.fillText(numberLabel(greatest, greatest - least), x + width, y + middle);
      g.textAlign = "left";
      y += LETTERS * scale;
    }
    const across = width / ACROSS;
    row.swatches.forEach(({ color, text }, i) => {
      const [left, line] = [
        x + (i % ACROSS) * across,
        y + Math.floor(i / ACROSS) * LETTERS * scale,
      ];
      const side = 10 * scale;
      g.fillStyle = color;
      g.fillRect(left, line + middle - side / 2, side, side);
      g.fillStyle = style.ink;
      g.fillText(text, left + side + 5 * scale, line + middle);
    });
  }
  if (legend.leftOut > 0) {
    g.font = fontOf(style, scale);
    g.fillStyle = style.inkDim;
    const bottom = legend.y + legend.height - NOTE.padY * scale;
    g.fillText(`and ${legend.leftOut} more`, x, bottom - middle);
  }
  g.restore();
}

/** The same in words, for a screen reader. */
export function legendWords({ title, categories, least, greatest }: LegendEntry): string {
  const span = greatest - least;
  return categories
    ? `Colors show ${title}, in categories ${categories.join(", ")}.`
    : `Colors show ${title}, from ${numberLabel(least, span)} to ${numberLabel(greatest, span)}.`;
}
