import type { PanZoomTransform } from "path.ux";

import type { VersionInfo } from "../../shared/protocol";
import { prefersStillness } from "../core/shell";
import { el } from "../editors/parts";
import type { SceneFeed } from "../model/scene_feed";
import { TURN_RATE } from "../stage/model_body";
import type { StageBody } from "../stage/stage_view";
import { ease, lerp, lerpRatio, mixOrbits, type Orbit } from "./camera";
import type { SceneControls } from "./controls";
import { mixLooks, type Look } from "./look";
import { Player, type Frame } from "./player";
import { History } from "./state";
import { World, type Offset } from "./world";

const RETURN_MS = 700;
const FADE_MS = 250;
/** The longest time one drawing may move the clock by, so that a stall does not skip a move. */
const LONGEST_TICK = 100;
const THUMB_WAIT = 5000;
const THUMB_SIZE = { width: 640, height: 480 };
const DEGREE = Math.PI / 180;

/** A move of the camera between the person's place for it and the agent's. */
interface Swing {
  readonly orbit: Orbit;
  readonly offset: Offset;
  done: number;
}

/** A scene on the stage. It draws only while something moves. */
export class SceneBody implements StageBody, SceneControls {
  readonly element = el("div");
  readonly scene = this;
  onchange: () => void = () => {};

  private readonly world: World;
  private readonly history: History;
  private readonly player: Player;
  private readonly looks = new Map<number, Look>();
  /** What was on screen as a glide began, by the glide. */
  private readonly starts = new WeakMap<object, Look>();
  /** The agent's picture as last drawn. Its camera is the agent's, wherever the person's is. */
  private current: Look | undefined;
  /** The person's camera, once they have moved it. */
  private held: Orbit | undefined;
  private swing: Swing | undefined;
  private offset: Offset = { scale: 1, x: 0, y: 0 };
  private width = 0;
  private height = 0;
  private opened = false;
  private waiting = false;
  private frame = 0;
  private lastTime: number | undefined;
  private trimmedAt = -1;

  private thumbTimer: ReturnType<typeof setTimeout> | undefined;
  private thumbStep: number;

  constructor(
    version: VersionInfo,
    private readonly feed: SceneFeed,
    /** Takes a picture of the newest step, once steps have stopped coming for a while. */
    private readonly onthumb: (step: number, canvas: HTMLCanvasElement) => void = () => {}
  ) {
    this.thumbStep = version.thumbStep ?? 0;
    const up = version.up ?? "y";
    this.history = new History(up);
    this.player = new Player(this.history);
    this.world = new World(version, up);
    Object.assign(this.element.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    this.element.append(this.world.renderer.domElement);
    this.world.onload = () => {
      this.looks.clear();
      this.redraw();
    };
    document.addEventListener("visibilitychange", this.wake);
    feed.onsteps = () => this.takeSteps();
    this.takeSteps();
    feed.ask();
  }

  get step() {
    return this.player.step;
  }
  get steps() {
    return this.history.count;
  }
  get title() {
    return this.history.steps[this.step - 1]?.title ?? "";
  }
  get playing() {
    return this.player.playing;
  }
  get live() {
    return this.player.live;
  }
  get cameraFree() {
    return this.held !== undefined;
  }
  get time() {
    return this.player.time;
  }
  get length() {
    return this.player.length;
  }
  get stops() {
    return this.history.ends;
  }

  togglePlay() {
    this.player.playing ? this.player.pause() : this.player.play();
    this.changed();
  }

  stepBy(dir: number) {
    this.player.stepBy(dir);
    this.changed();
  }

  goLive() {
    this.player.goLive();
    this.changed();
  }

  seek(time: number) {
    this.player.seek(time);
    this.changed();
  }

  saveTime() {
    return this.player.save();
  }

  restoreTime(saved: unknown) {
    this.player.restore(saved as ReturnType<Player["save"]>);
    this.changed();
  }

  /** The caller also fits the stage, which this eases into. */
  returnCamera() {
    this.startSwing();
    this.held = undefined;
    this.changed();
  }

  grab() {
    if (!this.held && this.current) {
      this.held = this.orbit(this.current);
      this.swing = undefined;
      this.onchange();
    }
  }

  /** The caller also fits the stage, which this eases into. */
  frameAll() {
    if (this.current) {
      this.startSwing();
      const { yaw, pitch } = this.swing?.orbit ?? this.held ?? this.current.orbit;
      this.held = this.world.frameAll([yaw / DEGREE, pitch / DEGREE], this.width / this.height);
      this.changed();
    }
  }

  turnBy(dx: number, dy: number) {
    this.grab();
    if (this.held) {
      const pitch = this.held.pitch + dy * TURN_RATE;
      this.held = {
        ...this.held,
        yaw  : this.held.yaw - dx * TURN_RATE,
        pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch)),
      };
      this.redraw();
    }
  }

  // undefined while the camera is the agent's, so a drag that is taken back gives it back
  get turn(): unknown {
    return { held: this.held };
  }
  set turn(turn: unknown) {
    this.held = (turn as { held: Orbit | undefined }).held;
    this.changed();
  }

  place(t: PanZoomTransform, width: number, height: number) {
    const ratio = Math.min(window.devicePixelRatio, 2);
    const { renderer } = this.world;
    if (renderer.getPixelRatio() !== ratio || width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.fitRenderer();
      // the agent's cameras frame things for the shape of the picture
      this.looks.clear();
    }
    this.offset = { scale: t.scale, x: t.pan[0], y: t.pan[1] };
    this.redraw();
  }

  describe() {
    const [problem, ...more] = this.current?.problems ?? [];
    if (this.waiting || !this.feed.loaded) {
      return "Loading";
    }
    if (problem !== undefined) {
      return more.length > 0 ? `${problem} (and ${more.length} more)` : problem;
    }
    if (this.steps === 0) {
      return "No steps yet";
    }
    return `${this.world.triangles.toLocaleString()} triangles`;
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.thumbTimer);
    document.removeEventListener("visibilitychange", this.wake);
    this.feed.onsteps = () => {};
    this.world.dispose();
  }

  private takeSteps() {
    for (const step of this.feed.steps.slice(this.history.count)) {
      this.history.add(step);
    }
    if (this.feed.loaded && !this.opened) {
      this.opened = true;
      this.player.toEnd();
    }
    this.planThumb();
    this.changed();
  }

  private planThumb() {
    clearTimeout(this.thumbTimer);
    if (this.opened && this.thumbStep < this.steps) {
      this.thumbTimer = setTimeout(() => this.makeThumb(), THUMB_WAIT);
    }
  }

  private makeThumb() {
    const state = this.history.state(this.steps);
    if (!this.world.load(state) || this.width === 0) {
      this.planThumb();
      return;
    }
    const { renderer } = this.world;
    const { width, height } = THUMB_SIZE;
    const canvas = el("canvas");
    Object.assign(canvas, THUMB_SIZE);
    // all in one task, so that the screen never shows the other size
    renderer.setPixelRatio(1);
    renderer.setSize(width, height);
    const look = this.world.look(state, width / height);
    this.world.show(look);
    this.world.draw(look.orbit, width, height);
    canvas.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
    this.fitRenderer();
    if (this.current) {
      this.paint(this.current);
    }
    this.thumbStep = this.steps;
    this.onthumb(this.steps, canvas);
  }

  private fitRenderer() {
    const { renderer } = this.world;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(this.width, this.height);
  }

  private readonly wake = () => {
    if (!document.hidden) {
      this.player.catchUp();
      this.changed();
    }
  };

  private changed() {
    this.redraw();
    this.onchange();
  }

  private redraw() {
    if (this.frame === 0 && this.width > 0 && this.opened) {
      this.frame = requestAnimationFrame((time) => this.tick(time));
    }
  }

  private tick(time: number) {
    this.frame = 0;
    // the clock waits for the files, and the last picture stays until they come
    this.waiting = !this.hasFiles(this.player.frame);
    if (!this.waiting) {
      const passed = Math.min(LONGEST_TICK, time - (this.lastTime ?? time));
      this.player.tick(passed);
      if (this.swing && (this.swing.done += passed) >= RETURN_MS) {
        this.swing = undefined;
      }
      this.waiting = !this.hasFiles(this.player.frame);
    }
    if (!this.waiting) {
      this.draw(this.player.frame);
      this.trim();
    } else if (this.current) {
      // the person may still turn it
      this.paint(this.current);
    }
    const moving = !this.waiting && (this.player.moving || this.swing !== undefined);
    this.lastTime = moving ? time : undefined;
    if (moving) {
      this.redraw();
    }
    this.onchange();
  }

  /** Drops files that no step near this one uses, when there are too many. */
  private trim() {
    if (this.step !== this.trimmedAt) {
      this.trimmedAt = this.step;
      const near = [this.step - 1, this.step, this.step + 1];
      const real = near.filter((step) => step >= 0 && step <= this.history.count);
      if (this.world.trim(real.map((step) => this.history.state(step))) || this.looks.size > 100) {
        this.looks.clear();
      }
    }
  }

  private hasFiles({ from, to }: Frame): boolean {
    const states = [to, ...(typeof from === "number" ? [from] : [])];
    const here = states.map((step) => this.world.load(this.history.state(step))).every(Boolean);
    if (here && to < this.history.count) {
      this.world.load(this.history.state(to + 1));
    }
    return here;
  }

  private draw(frame: Frame) {
    const look = this.lookAt(frame);
    const still = prefersStillness();
    if (still && this.current && this.current !== look && !this.held) {
      this.fadeFrom(this.current);
    }
    this.current = look;
    if (still) {
      this.swing = undefined;
    }
    this.paint(look);
  }

  private paint(look: Look) {
    this.world.show(look);
    this.world.draw(this.orbit(look), this.width, this.height, this.drawnOffset);
  }

  private lookAt({ from, to, fraction }: Frame): Look {
    const goal = this.lookOf(to);
    if (fraction >= 1 || prefersStillness()) {
      return goal;
    }
    let start: Look;
    if (typeof from === "number") {
      start = this.lookOf(from);
    } else {
      start = this.starts.get(from) ?? this.current ?? this.lookOf(to - 1);
      this.starts.set(from, start);
    }
    return mixLooks(start, goal, ease(fraction));
  }

  private lookOf(step: number): Look {
    const look =
      this.looks.get(step) ?? this.world.look(this.history.state(step), this.width / this.height);
    this.looks.set(step, look);
    return look;
  }

  /** The camera to draw a look with. */
  private orbit(look: Look): Orbit {
    const orbit = this.held ?? look.orbit;
    return this.swing ? mixOrbits(this.swing.orbit, orbit, this.swung) : orbit;
  }

  private get drawnOffset(): Offset {
    if (!this.swing) {
      return this.offset;
    }
    const [from, to] = [this.swing.offset, this.offset];
    return {
      scale: lerpRatio(from.scale, to.scale, this.swung),
      x    : lerp(from.x, to.x, this.swung),
      y    : lerp(from.y, to.y, this.swung),
    };
  }

  private get swung() {
    return ease(Math.min(1, this.swing!.done / RETURN_MS));
  }

  private startSwing() {
    if (this.current) {
      this.swing = { orbit: this.orbit(this.current), offset: this.drawnOffset, done: 0 };
    }
  }

  /** Leaves a copy of `look` over the picture, which fades away. */
  private fadeFrom(look: Look) {
    const { domElement } = this.world.renderer;
    const copy = el("canvas");
    copy.width = domElement.width;
    copy.height = domElement.height;
    Object.assign(copy.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    this.paint(look);
    copy.getContext("2d")!.drawImage(domElement, 0, 0);
    this.element.append(copy);
    copy.animate({ opacity: [1, 0] }, FADE_MS).finished.then(
      () => copy.remove(),
      () => copy.remove()
    );
  }
}
