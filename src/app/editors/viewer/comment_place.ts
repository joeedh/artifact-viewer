import type { Box, Size } from "../../scene/notes";

/** Between the form and what it is about. */
const GAP = 20;
/** Between the form and the edge of the stage. */
const EDGE = 8;

/**
 * Where a form goes that is about `box`: beside it where there is room, and otherwise under it or
 * over it. Without a box it stands in the middle near the bottom.
 */
export function placeBeside(box: Box | undefined, form: Size, room: Size) {
  const within = (n: number, size: number, most: number) =>
    Math.max(EDGE, Math.min(most - size - EDGE, n));
  if (!box) {
    const left = (room.width - form.width) / 2;
    return { left, top: within(room.height, form.height, room.height) };
  }
  const right = box.x + box.width + GAP;
  const left = box.x - GAP - form.width;
  const fits = right + form.width + EDGE <= room.width ? right : left >= EDGE ? left : undefined;
  if (fits !== undefined) {
    const top = box.y + box.height / 2 - form.height / 3;
    return { left: fits, top: within(top, form.height, room.height) };
  }
  const under = box.y + box.height + GAP;
  const top = under + form.height + EDGE <= room.height ? under : box.y - GAP - form.height;
  return {
    left: within(box.x + (box.width - form.width) / 2, form.width, room.width),
    top : within(top, form.height, room.height),
  };
}
