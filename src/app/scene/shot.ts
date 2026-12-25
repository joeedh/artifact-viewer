import type { NoteReport, ShotReport } from "../../shared/scene_report";
import { SHOT_STYLE } from "../core/theme";
import { el } from "../editors/parts";
import { eyeOf, project } from "./camera";
import { layOutLegend, paintLegend } from "./legend";
import type { Look } from "./look";
import { letteringOf, paintNotes, type DrawnNote } from "./note_paint";
import { arrange, type Size } from "./notes";
import { legendOf } from "./shape_looks";
import type { SceneState } from "./state";
import type { World } from "./world";

/** The shorter side of a picture whose notes are as large as on a screen, in pixels. */
const USUAL_SIDE = 800;

/**
 * Draws a state whose files are here, through its own camera. It leaves the world showing that
 * state at that size. The caller puts both back in the same task, so nobody sees it.
 */
export function photograph(
  world: World,
  state: SceneState,
  { width, height }: Size,
  background?: string
): { canvas: HTMLCanvasElement; look: Look } {
  const { renderer } = world;
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  const look = world.look(state, width / height);
  world.show(look);
  world.draw(look.orbit, width, height);
  const canvas = el("canvas");
  Object.assign(canvas, { width, height });
  const g = canvas.getContext("2d")!;
  if (background !== undefined) {
    g.fillStyle = background;
    g.fillRect(0, 0, width, height);
  }
  g.drawImage(renderer.domElement, 0, 0, width, height);
  return { canvas, look };
}

/** Draws a state for an agent, and says what became of its notes. */
export function takeShot(
  world: World,
  state: SceneState,
  step: number,
  size: Size,
  withNotes: boolean
): { canvas: HTMLCanvasElement; report: ShotReport } {
  const { canvas, look } = photograph(world, state, size, SHOT_STYLE.stage);
  const g = canvas.getContext("2d")!;
  const scale = Math.max(1, Math.min(size.width, size.height) / USUAL_SIDE);
  const eye = eyeOf(look.orbit);
  const drawn = [...look.notes].map(([id, { anchor, opacity }]): DrawnNote => ({
    id,
    opacity,
    tip   : project(anchor.now(), look.orbit, size),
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
  return { canvas, report: { step, ...size, notes, problems: [...look.problems] } };
}
