import { encode } from "uqr";

/** The quiet zone a scanner needs around a code, in modules. */
const QUIET = 4;

/** Strips the access key from `url`, for showing it as text. */
export function withoutKey(url: string): string {
  const shown = new URL(url);
  shown.search = "";
  return shown.toString();
}

/**
 * A QR code of `text` as one SVG path, one unit per module, with the quiet zone inside `size`.
 * Level M survives a smudged or glary screen better than the default L.
 */
export function qrPath(text: string): { size: number; d: string } {
  const { data, size } = encode(text, { ecc: "M", border: QUIET });
  let d = "";
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) {
        d += `M${x} ${y}h1v1h-1z`;
      }
    })
  );
  return { size, d };
}
