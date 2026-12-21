import { simple } from "path.ux";

const TILE = 32;
const TILES_PER_ROW = 16;

// the library's check mark is white, for a dark box; this one is drawn in the theme's ink
const CHECK = 46;

/** Library icon names pointed at the viewer's own tiles. */
export const ICONS = { ...simple.Icons, LARGE_CHECK: CHECK };

/** The library's icon sheet with the viewer's tiles drawn into it. */
export function loadIconSheet(ink: string) {
  const base = simple.iconSvg;
  const text = atob(base.slice(base.indexOf("base64,") + 7));
  const end = text.lastIndexOf("</svg>");
  const x = (CHECK % TILES_PER_ROW) * TILE;
  const y = Math.floor(CHECK / TILES_PER_ROW) * TILE;
  const tile = `<path transform="translate(${x} ${y})" d="M7 17 L13.5 23.5 L25 9" fill="none" stroke="${ink}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  const img = document.createElement("img");
  img.src = "data:image/svg+xml;base64," + btoa(text.slice(0, end) + tile + text.slice(end));
  return img;
}
