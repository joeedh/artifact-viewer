/** Where one picture lies in the library. */
export interface RampCell {
  index: number;
  x: number;
  width: number;
}

export interface RampRow {
  y: number;
  /** The height of the row's pictures, without their captions. */
  height: number;
  cells: RampCell[];
}

export interface RampOptions {
  /** The room across. */
  width: number;
  /** The most the first row's picture may be tall, and the least any row's may. */
  first: number;
  floor: number;
  gap: number;
  caption: number;
}

// each row reaches this share of the way from the row above down to the floor
const SHRINK = 0.6;
const NARROWEST = 0.7;
const WIDEST = 2.4;
const NEAR_FLOOR = 1.25;

/**
 * Lays out pictures of the given width-to-height ratios, the newest first, so that size tells how
 * recent each is: the newest has the first row to itself, and the rows shrink down the page to a
 * floor. Every row but the last fills the width.
 */
export function layoutRamp(ratios: readonly number[], options: RampOptions): RampRow[] {
  const { width, first, floor, gap, caption } = options;
  if (ratios.length === 0 || width <= 0) {
    return [];
  }
  const ratio = (i: number) => Math.min(Math.max(ratios[i], NARROWEST), WIDEST);
  const top = Math.max(floor, Math.min(first, width / ratio(0)));
  const rows: RampRow[] = [{ y: 0, height: top, cells: [{ index: 0, x: 0, width }] }];

  for (let i = 1; i < ratios.length;) {
    const above = rows[rows.length - 1];
    // no row is taller than the one above, except near the floor, where rows that fill the width
    // must vary a little either way or else ratchet down
    const limit = Math.max(above.height, floor * NEAR_FLOOR);
    const target = floor + (Math.max(floor, top * 0.62) - floor) * SHRINK ** (rows.length - 1);
    const wanted = Math.min(target, limit);
    let sum = 0;
    let end = i;
    while (end < ratios.length && sum * wanted + gap * (end - i - 1) < width) {
      sum += ratio(end++);
    }
    const fill = (count: number, total: number) => (width - gap * (count - 1)) / total;
    const full = sum * wanted + gap * (end - i - 1) >= width;
    let filled = fill(end - i, sum);
    // the last picture may make the row much shorter than wanted; then it starts the next row
    const without = end - i > 1 ? fill(end - i - 1, sum - ratio(end - 1)) : Infinity;
    if (full && without <= limit && without - wanted < wanted - filled) {
      end--;
      sum -= ratio(end);
      filled = without;
    }
    const height = Math.round(full ? filled : wanted);
    const cells: RampCell[] = [];
    let x = 0;
    for (let index = i; index < end; index++) {
      const cell = { index, x: Math.round(x), width: Math.round(ratio(index) * height) };
      cells.push(cell);
      x += ratio(index) * height + gap;
    }
    rows.push({ y: above.y + above.height + caption + gap, height, cells });
    i = end;
  }
  return rows;
}

/** The rows any part of which lies between `from` and `to`. */
export function rowsBetween(rows: readonly RampRow[], from: number, to: number, caption: number) {
  return rows.filter((row) => row.y + row.height + caption >= from && row.y <= to);
}
