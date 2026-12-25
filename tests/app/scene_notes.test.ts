import { describe, expect, test } from "vitest";

import { eyeOf, orbitOf, project, toDrawing, toScene } from "../../src/app/scene/camera";
import { mixLooks, type Look, type NoteLook } from "../../src/app/scene/look";
import {
  arrange,
  contains,
  mixArranged,
  nearest,
  wrap,
  type Box,
  type Pinned,
} from "../../src/app/scene/notes";

// every letter is 7 wide, which is about right at 13 pixels
const measure = (text: string) => text.length * 7;
const lettering = { scale: 1, measure };
const view = { width: 1000, height: 700 };

const covers = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("wrapping", () => {
  test("breaks at spaces and new lines, and cuts a word that is too long", () => {
    expect(wrap("one two three", 7 * 7, measure)).toEqual(["one two", "three"]);
    expect(wrap("one\ntwo", 700, measure)).toEqual(["one", "two"]);
    expect(wrap("abcdefgh ij", 7 * 3, measure)).toEqual(["abc", "def", "gh", "ij"]);
    expect(wrap("  spaced   out ", 700, measure)).toEqual(["spaced out"]);
  });
});

describe("arranging", () => {
  const note = (id: string, x: number, y: number, text = "0.4 mm overlap"): Pinned => ({
    id,
    text,
    tip: { x, y },
  });

  test("a bubble stands near its point, inside the picture, and not over it", () => {
    for (const [x, y] of [
      [500, 350],
      [2, 2],
      [998, 698],
      [500, 4],
      [3, 690],
    ]) {
      const { bubbles, caption } = arrange([note("a", x, y)], view, lettering);
      const box = bubbles.get("a")!;
      expect(contains(box, { x, y })).toBe(false);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(view.width);
      expect(box.y + box.height).toBeLessThanOrEqual(view.height);
      const start = nearest(box, { x, y });
      expect(Math.hypot(start.x - x, start.y - y)).toBeLessThan(120);
      expect(caption).toBeUndefined();
    }
  });

  test("bubbles whose points are close together do not cover each other", () => {
    const notes = [0, 1, 2, 3, 4].map((i) => note(`n${i}`, 480 + i * 12, 350 + (i % 2) * 10));
    const { bubbles } = arrange(notes, view, lettering);
    const boxes = [...bubbles.values()];
    expect(boxes).toHaveLength(5);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(covers(a, b)).toBe(false)));
  });

  test("notes with no room become numbers, with their texts in a list", () => {
    const long = "A longer note that takes several lines when the picture is as narrow as a phone";
    const notes = Array.from({ length: 12 }, (_, i) => note(`n${i}`, 190 + i, 300 + i, long));
    const { bubbles, numbers, caption } = arrange(notes, { width: 390, height: 600 }, lettering);
    expect(bubbles.size + numbers.size).toBe(12);
    expect(numbers.size).toBeGreaterThan(0);
    expect([...numbers.values()]).toEqual([...numbers].map((_, i) => i + 1));
    expect(caption!.y + caption!.height).toBeLessThanOrEqual(600);
    expect(caption!.height).toBeLessThan(300);
    expect(caption!.rows.at(-1)!.lines[0]).toMatch(/^and \d+ more$/);
    for (const box of bubbles.values()) {
      expect(covers(box, caption!)).toBe(false);
    }
  });

  test("the list goes where it hides fewer points", () => {
    const text = "A longer note that takes several lines when there is little room for any";
    const crowd = (y: number) =>
      Array.from({ length: 12 }, (_, i) => note(`n${i}`, 190 + i, y + i, text));
    const small = { width: 640, height: 480 };
    expect(arrange(crowd(400), small, lettering).caption!.y).toBe(8);
    const { caption, bubbles } = arrange(crowd(60), small, lettering);
    expect(caption!.y + caption!.height).toBe(472);
    bubbles.forEach((box) => expect(covers(box, caption!)).toBe(false));
  });

  test("a point outside the picture or behind the camera gets nothing", () => {
    const { bubbles, numbers } = arrange(
      [note("a", -5, 100), { ...note("b", 0, 0), tip: undefined }, note("c", 100, 100)],
      view,
      lettering
    );
    expect([[...bubbles.keys()], numbers.size]).toEqual([["c"], 0]);
  });

  test("many notes are arranged quickly", () => {
    const notes = Array.from({ length: 200 }, (_, i) =>
      note(`n${i}`, (i * 97) % 1000, (i * 61) % 700)
    );
    const start = performance.now();
    arrange(notes, view, lettering);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  test("a bubble in both places glides", () => {
    const a = arrange([note("a", 200, 200), note("gone", 700, 300)], view, lettering);
    const b = arrange([note("a", 600, 500), note("new", 300, 300)], view, lettering);
    const half = mixArranged(a, b, 0.5);
    const middle = (a.bubbles.get("a")!.x + b.bubbles.get("a")!.x) / 2;
    expect(half.bubbles.get("a")!.x).toBeCloseTo(middle);
    expect(half.bubbles.get("gone")).toBe(a.bubbles.get("gone"));
    expect(half.bubbles.get("new")).toBe(b.bubbles.get("new"));
    expect(mixArranged(a, b, 1)).toBe(b);
  });
});

test("a point falls where the camera sees it", () => {
  const orbit = orbitOf({ position: [0, 0, 10], target: [0, 0, 0], fov: 90 }, "y");
  const square = { width: 200, height: 200 };
  const wide = { width: 400, height: 200 };
  expect(project([0, 0, 0], orbit, square)).toEqual({ x: 100, y: 100 });
  // at 90 degrees, 10 away reaches 10 to each side of the shorter way
  expect(project([10, 0, 0], orbit, square)!.x).toBeCloseTo(200);
  expect(project([10, 10, 0], orbit, wide)!.x).toBeCloseTo(300);
  expect(project([10, 10, 0], orbit, wide)!.y).toBeCloseTo(0);
  expect(project([0, 0, 11], orbit, square)).toBeUndefined();
  expect(project([0, 0, 0], orbit, square, { scale: 2, x: -50, y: 5 })).toEqual({ x: 150, y: 205 });
  expect(eyeOf(orbit).map(Math.round)).toEqual([0, 0, 10]);
  expect(toScene(toDrawing([1, 2, 3], "z"), "z")).toEqual([1, 2, 3]);
});

test("notes fade, and one that is in both looks follows its point", () => {
  const note = (x: number): NoteLook => ({
    text   : "a",
    opacity: 1,
    anchor : { now: () => [x, 0, 0], rest: [x, 0, 0], isBehind: () => false },
  });
  const look = (notes: Record<string, NoteLook>) =>
    ({
      models  : new Set(["m"]),
      nodes   : new Map(),
      surfaces: new Map(),
      shapes  : new Map(),
      tints   : [],
      render  : { background: [0, 0, 0], backgroundAlpha: 0, key: [0, 1, 0] },
      orbit   : { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1, fov: 32 },
      notes   : new Map(Object.entries(notes)),
      problems: [],
    }) as unknown as Look;
  const { notes } = mixLooks(
    look({ a: note(0), old: note(5) }),
    look({ a: note(4), b: note(1) }),
    0.25
  );
  expect(notes.get("a")!.anchor.now()).toEqual([1, 0, 0]);
  expect([...notes].map(([id, { opacity }]) => [id, opacity])).toEqual([
    ["a", 1],
    ["b", 0.25],
    ["old", 0.75],
  ]);
});
