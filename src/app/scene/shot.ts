import type { SceneComment } from "../../shared/scene_comment";
import type { NoteReport, ShotReport } from "../../shared/scene_report";
import { SHOT_STYLE } from "../core/theme";
import { el } from "../editors/parts";
import { eyeOf, NO_OFFSET, project, throughView, type Offset, type Orbit } from "./camera";
import { layOutLegend, paintLegend } from "./legend";
import type { Look } from "./look";
import { letteringOf, paintNotes, type DrawnNote } from "./note_paint";
import { arrange, NOTE, type Size } from "./notes";
import { legendOf } from "./shape_looks";
import type { SceneState } from "./state";
import type { World } from "./world";

/** The shorter side of a picture whose notes are as large as on a screen, in pixels. */
const USUAL_SIDE = 800;

/** The width of the ring round what a comment is about, and of the line beside it. */
const RING = { size: 18, line: 3, halo: 1.5 };

/**
 * Draws a state whose files are here, through its own camera or the one given. It leaves the world showing that
 * state at that size. The caller puts both back in the same task, so nobody sees it.
 */
export function photograph(
  world: World,
  state: SceneState,
  { width, height }: Size,
  background?: string,
  through?: { orbit: Orbit; offset: Offset }
): { canvas: HTMLCanvasElement; look: Look; orbit: Orbit; offset: Offset } {
  const { renderer } = world;
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  const look = world.look(state, width / height);
  world.show(look);
  const { orbit, offset } = through ?? { orbit: look.orbit, offset: NO_OFFSET };
  world.draw(orbit, width, height, offset);
  const canvas = el("canvas");
  Object.assign(canvas, { width, height });
  const g = canvas.getContext("2d")!;
  if (background !== undefined) {
    g.fillStyle = background;
    g.fillRect(0, 0, width, height);
  }
  g.drawImage(renderer.domElement, 0, 0, width, height);
  return { canvas, look, orbit, offset };
}

/**
 * Draws a state for an agent, and says what became of its notes. With a comment it is what the person
 * saw as they wrote it, with a ring round what it is about.
 */
export function takeShot(
  world: World,
  state: SceneState,
  step: number,
  size: Size,
  withNotes: boolean,
  comment?: SceneComment
): { canvas: HTMLCanvasElement; report: ShotReport } {
  const through = comment && throughView(comment.view, size, world.up);
  const { stage } = SHOT_STYLE;
  const { canvas, look, orbit, offset } = photograph(world, state, size, stage, through);
  const g = canvas.getContext("2d")!;
  const scale = Math.max(1, Math.min(size.width, size.height) / USUAL_SIDE);
  const eye = eyeOf(orbit);
  const drawn = [...look.notes].map(([id, { anchor, opacity }]): DrawnNote => ({
    id,
    opacity,
    tip   : project(anchor.now(), orbit, size, offset),
    behind: anchor.isBehind(eye),
  }));
  const pinned = drawn.map(({ id, tip }) => ({ id, tip, text: look.notes.get(id)!.text }));
  const lettering = letteringOf(g, SHOT_STYLE, scale);
  const legend = layOutLegend(legendOf(look), size, lettering);
  const arranged = arrange(pinned, size, lettering, legend);
  if (withNotes) {
    paintNotes(g, arranged, drawn, SHOT_STYLE, scale);
  }
  if (legend) {
    paintLegend(g, legend, SHOT_STYLE, scale);
  }
  const place = comment?.at && world.anchorAt(comment.at, state);
  const point = place && project(place.now(), orbit, size, offset);
  const note = withNotes ? drawn.find(({ id }) => id === comment?.note) : undefined;
  const bubble = note && arranged.bubbles.get(note.id);
  if (point) {
    ring(g, scale, () => g.arc(point.x, point.y, (RING.size / 2) * scale, 0, Math.PI * 2));
  } else if (bubble) {
    const { x, y, width, height } = bubble;
    ring(g, scale, () => g.roundRect(x, y, width, height, 5 * scale));
  } else if (note?.tip) {
    const { x, y } = note.tip;
    ring(g, scale, () => g.arc(x, y, (NOTE.dot + RING.line) * scale, 0, Math.PI * 2));
  }
  const notes = drawn.map(({ id, behind }): NoteReport => {
    const as = arranged.bubbles.has(id)
      ? "bubble"
      : arranged.numbers.has(id)
        ? "number"
        : undefined;
    if (as === undefined) {
      return { id, status: "off-screen" };
    }
    return { id, status: behind ? "behind" : "shown", ...(withNotes ? { drawn: as } : {}) };
  });
  const report = { step, ...size, notes, problems: [...look.problems] };
  return { canvas, report: comment ? { ...report, comment: comment.number } : report };
}

// a line that shows on anything, since it has a light one on either side
function ring(g: CanvasRenderingContext2D, scale: number, path: () => void) {
  for (const [color, width] of [
    [SHOT_STYLE.field, RING.line + RING.halo * 2],
    [SHOT_STYLE.mark, RING.line],
  ] as const) {
    g.beginPath();
    path();
    g.strokeStyle = color;
    g.lineWidth = width * scale;
    g.stroke();
  }
}
