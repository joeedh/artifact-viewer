import type { Point } from "./camera";
import { contains, nearest, NOTE, type Arranged, type Box, type Lettering } from "./notes";

/** The colors and the letters that notes are drawn in. */
export interface NoteStyle {
  readonly field: string;
  readonly ink: string;
  readonly inkDim: string;
  readonly edge: string;
  readonly font: string;
}

export interface DrawnNote {
  readonly id: string;
  /** Where its point is now, or undefined for one behind the camera. */
  readonly tip: Point | undefined;
  readonly opacity: number;
  /** Whether something covers its point. */
  readonly behind: boolean;
}

const RADIUS = 5;
const HEAD = 9;
const WEIGHT = 500;

type Context = CanvasRenderingContext2D;

export const fontOf = (style: NoteStyle, scale: number, weight = WEIGHT) =>
  `${weight} ${NOTE.font * scale}px ${style.font}`;

/** Measures text as `paintNotes` draws it. */
export function letteringOf(g: Context, style: NoteStyle, scale: number): Lettering {
  return {
    scale,
    measure: (text) => {
      g.font = fontOf(style, scale);
      return g.measureText(text).width;
    },
  };
}

export function paper(g: Context, box: Box, style: NoteStyle, scale: number) {
  g.beginPath();
  g.roundRect(box.x, box.y, box.width, box.height, RADIUS * scale);
  g.fillStyle = style.field;
  g.fill();
  g.lineWidth = scale;
  g.strokeStyle = style.edge;
  g.stroke();
}

function arrow(g: Context, from: Point, to: Point, style: NoteStyle, scale: number, dim: boolean) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const head = Math.min(HEAD * scale, length);
  const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const neck = { x: to.x - dx * head, y: to.y - dy * head };
  const half = head * 0.42;
  g.save();
  if (dim) {
    g.globalAlpha *= 0.5;
    g.setLineDash([4 * scale, 3 * scale]);
  }
  const line = () => {
    g.beginPath();
    g.moveTo(from.x, from.y);
    g.lineTo(neck.x, neck.y);
    g.stroke();
  };
  const tip = () => {
    g.beginPath();
    g.moveTo(to.x, to.y);
    g.lineTo(neck.x - dy * half, neck.y + dx * half);
    g.lineTo(neck.x + dy * half, neck.y - dx * half);
    g.closePath();
  };
  // a pale edge first, so that it reads over dark things and light ones
  g.lineJoin = "round";
  g.strokeStyle = style.field;
  g.lineWidth = 4 * scale;
  line();
  tip();
  g.stroke();
  g.strokeStyle = g.fillStyle = style.ink;
  g.lineWidth = 1.5 * scale;
  line();
  tip();
  g.fill();
  g.restore();
}

function dot(g: Context, at: Point, number: number, style: NoteStyle, scale: number) {
  g.beginPath();
  g.arc(at.x, at.y, NOTE.dot * scale, 0, Math.PI * 2);
  g.fillStyle = style.ink;
  g.fill();
  g.lineWidth = 1.5 * scale;
  g.strokeStyle = style.field;
  g.stroke();
  g.fillStyle = style.field;
  g.textAlign = "center";
  g.font = fontOf(style, scale * 0.92, 650);
  g.fillText(String(number), at.x, at.y);
  g.textAlign = "left";
}

/** Draws the notes where `arranged` has them, with their arrows to where their points are now. */
export function paintNotes(
  g: Context,
  arranged: Arranged,
  notes: readonly DrawnNote[],
  style: NoteStyle,
  scale: number
) {
  g.save();
  g.textBaseline = "middle";
  g.textAlign = "left";
  // every arrow under every bubble
  for (const { id, tip, opacity, behind } of notes) {
    const box = arranged.bubbles.get(id);
    if (box && tip && !contains(box, tip, 2 * scale)) {
      g.globalAlpha = opacity;
      arrow(g, nearest(box, tip, RADIUS * scale), tip, style, scale, behind);
    }
  }
  for (const { id, tip, opacity, behind } of notes) {
    g.globalAlpha = opacity;
    const box = arranged.bubbles.get(id);
    const number = arranged.numbers.get(id);
    if (box) {
      paper(g, box, style, scale);
      g.fillStyle = style.ink;
      g.font = fontOf(style, scale);
      box.lines.forEach((line, i) => {
        const middle = box.y + (NOTE.padY + NOTE.line * (i + 0.5)) * scale;
        g.fillText(line, box.x + NOTE.padX * scale, middle);
      });
    } else if (number !== undefined && tip) {
      g.globalAlpha = opacity * (behind ? 0.5 : 1);
      dot(g, tip, number, style, scale);
    }
  }
  const { caption } = arranged;
  if (caption) {
    g.globalAlpha = 1;
    paper(g, caption, style, scale);
    let y = caption.y + NOTE.padY * scale;
    for (const { number, lines } of caption.rows) {
      const x = caption.x + NOTE.padX * scale;
      const middle = y + (NOTE.line / 2) * scale;
      if (number !== undefined) {
        g.font = fontOf(style, scale, 650);
        g.fillStyle = style.ink;
        g.fillText(String(number), x, middle);
      }
      g.font = fontOf(style, scale);
      g.fillStyle = number === undefined ? style.inkDim : style.ink;
      for (const line of lines) {
        g.fillText(line, x + NOTE.numberRoom * scale, y + (NOTE.line / 2) * scale);
        y += NOTE.line * scale;
      }
    }
  }
  g.restore();
}
