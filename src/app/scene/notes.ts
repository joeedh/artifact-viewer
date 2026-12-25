import { lerp, type Point } from "./camera";

// where the notes of a scene go in a picture: a bubble near its point, or, when there is no room
// for one, a number at the point and the text in a list. Everything here is plain numbers, in the
// picture's pixels, so that the screen and a screenshot come out the same

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Box extends Size, Point {}

export interface Bubble extends Box {
  readonly lines: readonly string[];
}

/** The texts of the notes that are only numbers in the picture. */
export interface Caption extends Box {
  readonly rows: readonly { readonly number: number | undefined; readonly lines: string[] }[];
}

export interface Arranged {
  readonly bubbles: ReadonlyMap<string, Bubble>;
  readonly numbers: ReadonlyMap<string, number>;
  readonly caption: Caption | undefined;
}

export const NOTHING: Arranged = { bubbles: new Map(), numbers: new Map(), caption: undefined };

/** A note, and where its point falls in the picture if it does. */
export interface Pinned {
  readonly id: string;
  readonly text: string;
  readonly tip: Point | undefined;
}

export interface Lettering {
  /** How many times larger than on a screen everything is. */
  readonly scale: number;
  /** How wide a text is, at that scale. */
  readonly measure: (text: string) => number;
}

/** Sizes at scale 1. */
export const NOTE = { font: 13, line: 18, padX: 9, padY: 6, dot: 10, numberRoom: 26 } as const;

const EDGE = 8;
const WIDEST = 260;
const CAPTION_WIDEST = 460;
/** How far from its point a bubble may stand. */
const GAPS = [26, 56, 100, 150];
/** More bubbles than this cannot be read. The oldest notes become numbers first. */
const MOST_BUBBLES = 20;
const DIAGONAL = Math.SQRT1_2;
const PLACES: Point[] = [
  { x: DIAGONAL, y: -DIAGONAL },
  { x: -DIAGONAL, y: -DIAGONAL },
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: DIAGONAL, y: DIAGONAL },
  { x: -DIAGONAL, y: DIAGONAL },
  { x: 0, y: -1 },
  { x: 0, y: 1 },
];

/** Breaks a text into lines no wider than `most`. A word that is wider is cut. */
export function wrap(text: string, most: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const longer = line === "" ? word : `${line} ${word}`;
      if (measure(longer) <= most) {
        line = longer;
        continue;
      }
      if (line !== "") {
        lines.push(line);
      }
      line = "";
      // by whole characters, so that an emoji is not cut in two
      for (const letter of word) {
        if (line !== "" && measure(line + letter) > most) {
          lines.push(line);
          line = "";
        }
        line += letter;
      }
    }
    lines.push(line);
  }
  return lines;
}

function overlap(a: Box, b: Box): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, across) * Math.max(0, down);
}

export function contains(box: Box, { x, y }: Point, margin = 0): boolean {
  return (
    x > box.x - margin &&
    x < box.x + box.width + margin &&
    y > box.y - margin &&
    y < box.y + box.height + margin
  );
}

/** The point of a box that is nearest to `to`, where its arrow starts. */
export function nearest(box: Box, to: Point, inset = 0): Point {
  const within = (n: number, start: number, size: number) =>
    Math.max(start + inset, Math.min(start + size - inset, n));
  const x = within(to.x, box.x, box.width);
  const y = within(to.y, box.y, box.height);
  // the inset keeps the arrow off the round corners, and must not pull it inside
  return {
    x: to.x < box.x ? box.x : to.x > box.x + box.width ? box.x + box.width : x,
    y: to.y < box.y ? box.y : to.y > box.y + box.height ? box.y + box.height : y,
  };
}

// whether the arrow from one box to its point runs under another box
function crosses(from: Box, tip: Point, other: Box): boolean {
  const start = nearest(from, tip);
  const steps = 12;
  for (let i = 1; i < steps; i++) {
    const at = { x: lerp(start.x, tip.x, i / steps), y: lerp(start.y, tip.y, i / steps) };
    if (contains(other, at)) {
      return true;
    }
  }
  return false;
}

interface Sized extends Pinned {
  readonly tip: Point;
  readonly size: Size;
  readonly lines: string[];
}

/** Finds the best of the places round a note's point in `room`, given where the others are. */
function place(
  note: Sized,
  notes: readonly Sized[],
  boxes: ReadonlyMap<string, Box>,
  room: Box,
  taken: Box | undefined,
  scale: number
): Box {
  const { tip, size } = note;
  const edge = EDGE * scale;
  const outward = {
    x: tip.x - (room.x + room.width / 2),
    y: tip.y - (room.y + room.height / 2),
  };
  const far = Math.hypot(outward.x, outward.y) || 1;
  let best: Box | undefined;
  let least = Infinity;
  for (const [ring, gap] of GAPS.entries()) {
    for (const [i, way] of PLACES.entries()) {
      const beside = (toward: number, at: number, length: number) =>
        at + toward * gap * scale - (toward > 0 ? 0 : toward < 0 ? length : length / 2);
      const wanted = {
        x: beside(way.x, tip.x, size.width),
        y: beside(way.y, tip.y, size.height),
      };
      const box = {
        ...size,
        x: Math.max(room.x + edge, Math.min(room.x + room.width - edge - size.width, wanted.x)),
        y: Math.max(room.y + edge, Math.min(room.y + room.height - edge - size.height, wanted.y)),
      };
      const pushed = Math.hypot(box.x - wanted.x, box.y - wanted.y) / scale;
      // away from the middle, where the thing itself is likely to be
      const inward = 1 - (way.x * outward.x + way.y * outward.y) / far;
      let cost = ring * 0.6 + i * 0.01 + pushed / 60 + inward * 0.5;
      if (contains(box, tip, NOTE.dot * scale)) {
        cost += 30;
      }
      if (taken && overlap(box, taken) > 0) {
        cost += 20;
      }
      for (const other of notes) {
        const its = other === note ? undefined : boxes.get(other.id);
        if (other !== note && contains(box, other.tip, NOTE.dot * scale)) {
          cost += 4;
        }
        if (its) {
          cost += (overlap(box, its) / (size.width * size.height)) * 40;
          cost += overlap(box, its) > 0 ? 10 : 0;
          cost += crosses(box, tip, its) || crosses(its, other.tip, box) ? 3 : 0;
        }
      }
      if (cost < least) {
        [best, least] = [box, cost];
      }
    }
  }
  return best!;
}

function captionOf(
  listed: readonly Pinned[],
  notes: readonly Sized[],
  view: Size,
  taken: Box | undefined,
  { scale, measure }: Lettering
): Caption {
  const edge = EDGE * scale;
  const room = NOTE.numberRoom * scale;
  const pad = NOTE.padX * scale;
  const widest = Math.min(CAPTION_WIDEST * scale, view.width - edge * 2) - pad * 2 - room;
  const rows: { number: number | undefined; lines: string[] }[] = listed.map(({ text }, i) => ({
    number: i + 1,
    lines : wrap(text, widest, measure),
  }));
  // a list that would hide the scene ends early, and says so
  const most = Math.max(2, Math.floor((view.height * 0.4) / (NOTE.line * scale)));
  const total = () => rows.reduce((sum, { lines }) => sum + lines.length, 0);
  if (total() > most) {
    let left = 0;
    while (rows.length > 1 && total() > most - 1) {
      rows.pop();
      left++;
    }
    if (left > 0) {
      rows.push({ number: undefined, lines: [`and ${left} more`] });
    }
  }
  const longest = Math.max(...rows.flatMap(({ lines }) => lines.map(measure)));
  const height = total() * NOTE.line * scale + NOTE.padY * 2 * scale;
  const width = longest + pad * 2 + room;
  // at the bottom, unless it hides fewer of the points at the top
  const start = taken ? taken.y + taken.height : 0;
  const [bottom, top] = [view.height - edge - height, start + edge].map((y) => {
    const box = { x: edge, y, width, height };
    return { box, hidden: notes.filter(({ tip }) => contains(box, tip)).length };
  });
  return { ...(top.hidden < bottom.hidden ? top : bottom).box, rows };
}

/** The part of the picture above or below the list. */
function besideCaption(caption: Caption | undefined, view: Size): Box {
  if (!caption) {
    return { x: 0, y: 0, ...view };
  }
  const end = caption.y + caption.height;
  const isAtTop = caption.y < view.height - end;
  return {
    x    : 0,
    width: view.width,
    ...(isAtTop ? { y: end, height: view.height - end } : { y: 0, height: caption.y }),
  };
}

/** Gives every note whose point is in the picture a place, off the part that is `taken`. */
export function arrange(
  pinned: readonly Pinned[],
  view: Size,
  lettering: Lettering,
  taken?: Box
): Arranged {
  const { scale, measure } = lettering;
  const notes = pinned.flatMap((note): Sized[] => {
    const { tip } = note;
    if (!tip || !contains({ x: 0, y: 0, ...view }, tip)) {
      return [];
    }
    const lines = wrap(note.text, Math.min(WIDEST * scale, view.width * 0.6), measure);
    const width = Math.max(...lines.map(measure)) + NOTE.padX * 2 * scale;
    const height = (lines.length * NOTE.line + NOTE.padY * 2) * scale;
    return [{ ...note, tip, lines, size: { width: Math.ceil(width), height } }];
  });
  const tooLarge = ({ size }: Sized) =>
    size.width > view.width - EDGE * 2 * scale || size.height > view.height * 0.6;
  const numbered = new Set(notes.filter(tooLarge));
  const spare = notes.filter((note) => !numbered.has(note));
  spare.slice(0, -MOST_BUBBLES).forEach((note) => numbered.add(note));

  for (;;) {
    const listed = notes.filter((note) => numbered.has(note));
    const caption =
      listed.length > 0 ? captionOf(listed, notes, view, taken, lettering) : undefined;
    const room = besideCaption(caption, view);
    const open = notes.filter((note) => !numbered.has(note));
    const boxes = new Map<string, Box>();
    // each in turn, and then again now that the others have places
    for (let round = 0; round < 3; round++) {
      for (const note of open) {
        boxes.set(note.id, place(note, notes, boxes, room, taken, scale));
      }
    }
    const covered = (note: Sized) => {
      const box = boxes.get(note.id)!;
      const others = open.filter((other) => other !== note);
      const hidden = others.reduce((sum, { id }) => sum + overlap(box, boxes.get(id)!), 0);
      const outside = box.y < room.y || box.y + box.height > room.y + room.height;
      const onPoint = notes.some(({ tip }) => contains(box, tip));
      const onTaken = taken !== undefined && overlap(box, taken) > 0;
      return hidden / (box.width * box.height) + (outside || onPoint || onTaken ? 1 : 0);
    };
    let [worst, most] = [undefined as Sized | undefined, 0];
    for (const note of open) {
      const share = covered(note);
      if (share > most) {
        [worst, most] = [note, share];
      }
    }
    if (!worst) {
      const lines = new Map(open.map((note) => [note.id, note.lines]));
      return {
        bubbles: new Map([...boxes].map(([id, box]) => [id, { ...box, lines: lines.get(id)! }])),
        numbers: new Map(listed.map((note, i) => [note.id, i + 1])),
        caption,
      };
    }
    numbered.add(worst);
  }
}

/** The places `t` of the way from `a` to `b`. A bubble that is in both glides. */
export function mixArranged(a: Arranged, b: Arranged, t: number): Arranged {
  if (t >= 1) {
    return b;
  }
  const bubbles = new Map(a.bubbles);
  for (const [id, to] of b.bubbles) {
    const from = a.bubbles.get(id);
    bubbles.set(id, from ? { ...to, x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) } : to);
  }
  // one that turns into a number, or back, does so at once
  b.numbers.forEach((_, id) => bubbles.delete(id));
  const numbers = new Map([...a.numbers].filter(([id]) => !b.bubbles.has(id)));
  b.numbers.forEach((number, id) => numbers.set(id, number));
  return { bubbles, numbers, caption: b.caption ?? (b.bubbles.size > 0 ? undefined : a.caption) };
}
