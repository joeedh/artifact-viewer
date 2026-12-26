import type { SceneComment } from "../../shared/scene_comment";
import type { NoteReport, ShotReport } from "../../shared/scene_report";
import { SHOT_STYLE } from "../core/theme";
import { el } from "../editors/parts";
import { ease, eyeOf, NO_OFFSET, project, throughView, type Offset, type Orbit } from "./camera";
import { layOutLegend, paintLegend } from "./legend";
import { mixLooks, type Look } from "./look";
import { letteringOf, paintNotes, type DrawnNote } from "./note_paint";
import { arrange, mixArranged, NOTE, type Size } from "./notes";
import { legendOf } from "./shape_looks";
import type { SceneState } from "./state";
import type { World } from "./world";

/** The shorter side of a picture whose notes are as large as on a screen, in pixels. */
const USUAL_SIDE = 800;

/** The width of the ring round what a comment is about, and of the line beside it. */
const RING = { size: 18, line: 3, halo: 1.5 };

/** The state before a step, and how much of the time from it to the step has passed. */
export interface Partway {
  readonly from: SceneState;
  readonly at: number;
}

interface Photograph {
  readonly canvas: HTMLCanvasElement;
  readonly look: Look;
  /** The looks at the two ends of a transition, or the one look. */
  readonly ends: readonly Look[];
  readonly orbit: Orbit;
  readonly offset: Offset;
}

/**
 * Draws a state whose files are here, through its own camera or the one given. It leaves the world showing that
 * state at that size. The caller puts both back in the same task, so nobody sees it.
 */
export function photograph(
  world: World,
  state: SceneState,
  { width, height }: Size,
  background?: string,
  through?: { orbit: Orbit; offset: Offset },
  partway?: Partway
): Photograph {
  const { renderer } = world;
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  const states = partway && partway.at < 1 ? [partway.from, state] : [state];
  const ends = states.map((one) => world.look(one, width / height));
  const look = ends.length > 1 ? mixLooks(ends[0], ends[1], ease(partway!.at)) : ends[0];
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
  return { canvas, look, ends, orbit, offset };
}

export interface ShotOptions {
  readonly notes: boolean;
  /** Draws what the person saw as they wrote it, with a ring round what it is about. */
  readonly comment?: SceneComment;
  /** Draws a moment of the step's transition, as it is when the scene is played. */
  readonly partway?: Partway;
}

/** Draws a state for an agent, and says what became of its notes. */
export function takeShot(
  world: World,
  state: SceneState,
  step: number,
  size: Size,
  { notes: withNotes, comment, partway }: ShotOptions
): { canvas: HTMLCanvasElement; report: ShotReport } {
  const through = comment && throughView(comment.view, size, world.up);
  const { stage } = SHOT_STYLE;
  const { canvas, look, ends, orbit, offset } = photograph(
    world,
    state,
    size,
    stage,
    through,
    partway
  );
  const g = canvas.getContext("2d")!;
  const scale = Math.max(1, Math.min(size.width, size.height) / USUAL_SIDE);
  const eye = eyeOf(orbit);
  const drawn = [...look.notes].map(([id, { anchor, opacity }]): DrawnNote => ({
    id,
    opacity,
    tip   : project(anchor.now(), orbit, size, offset),
    behind: anchor.isBehind(eye),
  }));
  const lettering = letteringOf(g, SHOT_STYLE, scale);
  const legend = layOutLegend(legendOf(look), size, lettering);
  // on the way, a bubble is between its places at the two ends, as on the screen
  const places = ends.map((one) => {
    const pinned = [...one.notes].map(([id, { text, anchor }]) => ({
      id,
      text,
      tip: project(anchor.rest, through?.orbit ?? one.orbit, size, offset),
    }));
    return arrange(pinned, size, lettering, layOutLegend(legendOf(one), size, lettering));
  });
  const arranged =
    places.length > 1 ? mixArranged(places[0], places[1], ease(partway!.at)) : places[0];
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
  const notes = drawn.map(({ id, behind, opacity }): NoteReport => {
    const as = arranged.bubbles.has(id)
      ? "bubble"
      : arranged.numbers.has(id)
        ? "number"
        : undefined;
    const faint = opacity < 1 ? { opacity: Number(opacity.toFixed(2)) } : {};
    if (as === undefined) {
      return { id, status: "off-screen", ...faint };
    }
    const status = behind ? "behind" : "shown";
    return { id, status, ...(withNotes ? { drawn: as } : {}), ...faint };
  });
  const problems = [...look.problems];
  if (comment?.changed) {
    problems.push(
      "The scene has been changed since this comment was written, so the person saw something else."
    );
  }
  if (!through && look.spot?.isBehind(eye)) {
    problems.push(
      "Something covers the spot that the camera frames. Look from another side, or fade what covers it."
    );
  }
  return {
    canvas,
    report: {
      step,
      ...(partway ? { at: partway.at } : {}),
      ...size,
      notes,
      problems,
      ...(comment ? { comment: comment.number } : {}),
    },
  };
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
