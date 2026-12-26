import type { History } from "./state";

/** More steps than this waiting to be shown are taken in one move. */
const MOST_WAITING = 5;
const JUMP_MS = 700;

/** A move to a step from whatever is on screen, which playing and scrubbing do not make. */
interface Glide {
  readonly to: number;
  readonly ms: number;
  /** The place on the timeline it started from. */
  readonly start: number;
  done: number;
}

/** What to draw: `fraction` of the way from one step to another. */
export interface Frame {
  /** A step's number, or the glide that starts from what was on screen as it began. */
  readonly from: number | Glide;
  readonly to: number;
  readonly fraction: number;
}

/**
 * The clock of a scene. It is live while it shows each new step as it comes. Playing, stepping and
 * scrubbing leave that, and `goLive`, or playing to the end, returns to it.
 */
export class Player {
  live = true;
  playing = false;
  /** While true, steps that come wait, and a live scene goes on with them after. */
  stepsWait = false;
  private at = 0;
  private glide: Glide | undefined;

  constructor(private history: History) {}

  /** The place on the timeline, in milliseconds. */
  get time(): number {
    if (!this.glide) {
      return this.at;
    }
    const { start, done, ms, to } = this.glide;
    return start + (this.endOf(to) - start) * Math.min(1, done / ms);
  }

  get length(): number {
    return this.history.ends.at(-1) ?? 0;
  }

  /** The step shown, or being moved to. */
  get step(): number {
    return this.frame.to;
  }

  get moving(): boolean {
    return this.playing || this.glide !== undefined || this.follows;
  }

  get frame(): Frame {
    if (this.glide) {
      const { to, done, ms } = this.glide;
      return { from: this.glide, to, fraction: Math.min(1, done / ms) };
    }
    const { begins, ends } = this.history;
    const to = lastAtMost(begins, this.at) + 1;
    if (to === 0) {
      return { from: 0, to: 0, fraction: 1 };
    }
    const [begin, end] = [begins[to - 1], ends[to - 1]];
    return { from: to - 1, to, fraction: Math.min(1, (this.at - begin) / (end - begin)) };
  }

  /** Lets `ms` pass. */
  tick(ms: number) {
    if (this.glide) {
      this.glide.done += ms;
      if (this.glide.done < this.glide.ms) {
        return;
      }
      this.at = this.endOf(this.glide.to);
      this.glide = undefined;
    } else if (this.playing) {
      this.at = Math.min(this.at + ms, this.length);
      if (this.at >= this.length) {
        this.playing = false;
        this.live = true;
      }
    }
    if (this.follows) {
      const to = this.behind > MOST_WAITING ? this.history.count : this.step + 1;
      this.glideTo(to, this.behind > MOST_WAITING ? JUMP_MS : this.lengthOf(to));
    }
  }

  /**
   * Goes on with a scene that has been edited. `step` is the number that the step shown has now. If it
   * has changed, or one before it has, the picture moves to it from what is on the screen.
   */
  retell(history: History, { step, changed }: { step: number; changed: boolean }) {
    const { time } = this;
    this.history = history;
    this.at = Math.min(this.at, this.length);
    if (changed && history.count > 0) {
      this.at = Math.min(time, this.length);
      this.glide = undefined;
      this.glideTo(Math.max(1, Math.min(history.count, step)), JUMP_MS);
    }
  }

  /** Shows the newest step at once, as when a scene opens. */
  toEnd() {
    this.at = this.length;
    this.glide = undefined;
  }

  /** Moves to the newest step in one go, for a page that was hidden while steps came. */
  catchUp() {
    if (this.follows) {
      this.glideTo(this.history.count, JUMP_MS);
    }
  }

  /** Plays on from here, or from the first step when at the last. */
  play() {
    this.at = this.time >= this.length ? 0 : this.time;
    this.glide = undefined;
    this.live = false;
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  /** Comes to rest at once, at the step shown or being moved to. */
  finish() {
    this.at = this.endOf(this.step);
    this.playing = false;
    this.glide = undefined;
  }

  stepBy(dir: number) {
    const to = Math.max(1, Math.min(this.history.count, this.step + dir));
    this.live = this.playing = false;
    this.glideTo(to, this.lengthOf(Math.max(to, this.step)));
  }

  goLive() {
    this.live = true;
    this.playing = false;
    if (this.time < this.length) {
      this.glideTo(this.history.count, JUMP_MS);
    }
  }

  seek(time: number) {
    this.at = Math.max(0, Math.min(this.length, time));
    this.live = this.playing = false;
    this.glide = undefined;
  }

  /** Where the clock is, for a scrub that is taken back. */
  save() {
    return { at: this.time, live: this.live, playing: this.playing };
  }

  restore({ at, live, playing }: ReturnType<Player["save"]>) {
    // the scene may have become shorter meanwhile
    Object.assign(this, { at: Math.min(at, this.length), live, playing, glide: undefined });
  }

  private get follows() {
    return this.live && !this.stepsWait && this.behind > 0;
  }

  private get behind() {
    return this.history.count - this.step;
  }

  private glideTo(to: number, ms: number) {
    this.glide = { to, ms, start: this.time, done: 0 };
  }

  private endOf(step: number) {
    return this.history.ends[step - 1] ?? 0;
  }

  private lengthOf(step: number) {
    return this.endOf(step) - (this.history.begins[step - 1] ?? 0);
  }
}

/** The place of the last number in `sorted` that is at most `value`, or -1. */
function lastAtMost(sorted: readonly number[], value: number): number {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] <= value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}
