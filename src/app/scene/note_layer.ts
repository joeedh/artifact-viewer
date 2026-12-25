import { el } from "../editors/parts";
import { ease, eyeOf, project, type Offset, type Orbit } from "./camera";
import { layOutLegend, legendWords, paintLegend } from "./legend";
import type { Look } from "./look";
import { letteringOf, paintNotes, type NoteStyle } from "./note_paint";
import { arrange, mixArranged, NOTHING, type Arranged, type Size } from "./notes";
import { legendOf } from "./shape_looks";

/** Two looks and how far the picture is from one to the other. */
export interface Blend {
  readonly from?: Look;
  readonly to: Look;
  readonly t: number;
}

/** The camera that a look is seen through. */
export interface Aim {
  readonly orbit: Orbit;
  readonly offset: Offset;
}

const VARIABLES = {
  field : "--field",
  ink   : "--ink",
  inkDim: "--ink-dim",
  edge  : "--edge",
  font  : "--font",
} as const;

/** The notes and the legend over a scene on the screen. Bubbles keep their places while the view is moved. */
export class NoteLayer {
  readonly element = el("div");
  private readonly canvas = el("canvas");
  /** The same texts for a screen reader. */
  private readonly list = el("ul");
  private listed: Look | undefined;
  private size: Size = { width: 0, height: 0 };
  private ratio = 1;
  private places = new WeakMap<Look, Arranged>();
  private shown = NOTHING;
  private glide: { from: Arranged; length: number; done: number } | undefined;
  private painted = false;

  /** The notes whose points are covered, as far as they have been looked at. */
  private readonly behind = new Set<string>();
  private unchecked: string[] = [];
  private checked: { look: Look; orbit: Orbit } | undefined;

  constructor() {
    Object.assign(this.canvas.style, { position: "absolute", inset: "0" });
    this.list.setAttribute("aria-label", "Notes");
    Object.assign(this.list.style, {
      position: "absolute",
      width   : "1px",
      height  : "1px",
      margin  : "0",
      overflow: "hidden",
      clipPath: "inset(50%)",
    });
    this.element.append(this.canvas, this.list);
  }

  get gliding() {
    return this.glide !== undefined;
  }

  resize(width: number, height: number, ratio: number) {
    this.size = { width, height };
    this.ratio = ratio;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
    this.places = new WeakMap();
    this.glide = undefined;
  }

  /** Finds new places for the view as it is now, and takes `ms` to move the bubbles there. */
  rearrange(ms: number) {
    this.places = new WeakMap();
    if (this.shown.bubbles.size > 0) {
      this.glide = { from: this.shown, length: ms, done: 0 };
    }
  }

  /** Has `look` begin with the bubbles where they are on the screen now. */
  keep(look: Look) {
    this.places.set(look, this.shown);
  }

  tick(passed: number) {
    if (this.glide && (this.glide.done += passed) >= this.glide.length) {
      this.glide = undefined;
    }
  }

  /** Draws the notes of `look`, which has just been drawn as `now`. `goalOf` is without glides. */
  draw(look: Look, blend: Blend, now: Aim, goalOf: (look: Look) => Aim) {
    this.tell(blend.to);
    const isEmpty = look.notes.size === 0 && look.tints.length === 0;
    if (isEmpty && !this.painted) {
      this.shown = NOTHING;
      return;
    }
    const g = this.canvas.getContext("2d")!;
    const style = this.style();
    const legendFor = (one: Look) =>
      layOutLegend(legendOf(one), this.size, letteringOf(g, style, 1));
    const placesOf = (one: Look) => {
      const known = this.places.get(one);
      if (known) {
        return known;
      }
      const { orbit, offset } = goalOf(one);
      const pinned = [...one.notes].map(([id, { text, anchor }]) => ({
        id,
        text,
        tip: project(anchor.rest, orbit, this.size, offset),
      }));
      const made = arrange(pinned, this.size, letteringOf(g, style, 1), legendFor(one));
      this.places.set(one, made);
      return made;
    };
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.clearRect(0, 0, this.size.width, this.size.height);
    const { from, to, t } = blend;
    this.shown = from && t < 1 ? mixArranged(placesOf(from), placesOf(to), t) : placesOf(to);
    if (this.glide) {
      const { from: before, done, length } = this.glide;
      this.shown = mixArranged(before, this.shown, ease(done / length));
    }
    const notes = [...look.notes].map(([id, { anchor, opacity }]) => ({
      id,
      opacity,
      tip   : project(anchor.now(), now.orbit, this.size, now.offset),
      behind: this.behind.has(id),
    }));
    paintNotes(g, this.shown, notes, style, 1);
    const legend = legendFor(look);
    if (legend) {
      paintLegend(g, legend, style, 1);
    }
    this.painted = !isEmpty;
  }

  /**
   * Looks whether one more note's point is covered, now that nothing moves. A large model makes
   * this slow, so it is one note a frame. Answers whether to call it again after drawing.
   */
  check(look: Look, orbit: Orbit): boolean {
    if (this.checked?.look !== look || this.checked.orbit !== orbit) {
      this.checked = { look, orbit };
      this.unchecked = [...look.notes.keys()];
      for (const id of [...this.behind]) {
        if (!look.notes.has(id)) {
          this.behind.delete(id);
        }
      }
    }
    const id = this.unchecked.pop();
    if (id === undefined) {
      return false;
    }
    const before = this.behind.has(id);
    const behind = look.notes.get(id)!.anchor.isBehind(eyeOf(orbit));
    if (behind) {
      this.behind.add(id);
    } else {
      this.behind.delete(id);
    }
    return this.unchecked.length > 0 || behind !== before;
  }

  private tell(look: Look) {
    if (look !== this.listed) {
      this.listed = look;
      const words = [
        ...[...look.notes.values()].map(({ text }) => text),
        ...legendOf(look).map(legendWords),
      ];
      this.list.replaceChildren(...words.map((text) => el("li", "", text)));
      this.list.hidden = words.length === 0;
    }
  }

  private style(): NoteStyle {
    const css = getComputedStyle(this.element);
    const read = (name: string) => css.getPropertyValue(name).trim();
    return Object.fromEntries(
      Object.entries(VARIABLES).map(([key, name]) => [key, read(name)])
    ) as unknown as NoteStyle;
  }
}
