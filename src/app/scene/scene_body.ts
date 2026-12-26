import type { PanZoomTransform } from "path.ux";

import type { VersionInfo } from "../../shared/protocol";
import type { CommentView } from "../../shared/scene_comment";
import { movedBy } from "../../shared/scene_edits";
import { prefersStillness } from "../core/shell";
import { el } from "../editors/parts";
import type { SceneFeed } from "../model/scene_feed";
import { TURN_RATE } from "../stage/model_body";
import type { StageBody } from "../stage/stage_view";
import {
  ease,
  lerp,
  lerpRatio,
  mixOrbits,
  NO_OFFSET,
  project,
  rayThrough,
  throughView,
  toScene,
  type Offset,
  type Orbit,
  type Point,
} from "./camera";
import type { Found, SceneControls, Subject } from "./controls";
import { mixLooks, type Look } from "./look";
import { NoteLayer, type Blend } from "./note_layer";
import { Player, type Frame } from "./player";
import { photograph } from "./shot";
import { History } from "./state";
import type { Sitter } from "./studio";
import { World } from "./world";

const RETURN_MS = 700;
const FADE_MS = 250;
/** How long the view must be left alone before the notes find new places, and the move there. */
const SETTLE_MS = 150;
const GLIDE_MS = 250;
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
export class SceneBody implements StageBody, SceneControls, Sitter {
  readonly element = el("div");
  readonly scene = this;
  onchange: () => void = () => {};

  readonly world: World;
  history: History;
  /** How many edits the steps in `history` have had. */
  revision = 0;
  disposed = false;
  private readonly player: Player;
  private readonly notes = new NoteLayer();
  private readonly looks = new Map<number, Look>();
  /** What was on screen as a glide began, by the glide. */
  private readonly starts = new WeakMap<object, Look>();
  /** The agent's picture as last drawn. Its camera is the agent's, wherever the person's is. */
  private current: Look | undefined;
  private blend: Blend | undefined;
  /** The person's camera, once they have moved it. */
  private held: Orbit | undefined;
  private swing: Swing | undefined;
  private offset = NO_OFFSET;
  /** Whether the person has left the view alone for a while. */
  private settled = true;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  width = 0;
  height = 0;
  private opened = false;
  private waiting = false;
  private frame = 0;
  private lastTime: number | undefined;
  private trimmedAt = -1;

  private thumbTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the newest thumbnail shows. */
  private thumb: { step: number; revision: number };

  constructor(
    version: VersionInfo,
    readonly feed: SceneFeed,
    /** Takes a picture of the newest step, once steps have stopped coming for a while. */
    private readonly onthumb: (
      at: { step: number; revision: number },
      canvas: HTMLCanvasElement
    ) => void = () => {}
  ) {
    this.thumb = { step: version.thumbStep ?? 0, revision: version.thumbRevision ?? 0 };
    const up = version.up ?? "y";
    this.history = new History(up);
    this.player = new Player(this.history);
    this.world = new World(version, up);
    Object.assign(this.element.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    this.element.append(this.world.renderer.domElement, this.notes.element);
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

  get stepsWait() {
    return this.player.stepsWait;
  }
  set stepsWait(wait: boolean) {
    this.player.stepsWait = wait;
    if (!wait) {
      this.takeSteps();
    }
  }

  settle(): boolean {
    this.player.finish();
    this.swing = undefined;
    const here = this.hasFiles(this.player.frame) && this.width > 0;
    if (here) {
      this.draw(this.player.frame);
    }
    this.changed();
    return here;
  }

  get seen(): CommentView {
    const { target, yaw, pitch, distance, fov } = this.orbit(this.current!);
    const { scale, x, y } = this.offset;
    return {
      target: toScene(target, this.history.up),
      yaw,
      pitch,
      distance,
      fov,
      size: [this.width, this.height],
      zoom: scale,
      pan : [x, y],
    };
  }

  findAt(point: Point): Found | undefined {
    const look = this.current!;
    const note = this.notes.at(point);
    if (note) {
      const words = `Reply to “${look.notes.get(note.id)!.text}”`;
      return { subject: { note: note.id }, words, box: note.box };
    }
    const ray = rayThrough(point, this.orbit(look), this, this.offset);
    const place = this.world.pick(ray, this.history.state(this.step));
    const box = { ...point, width: 0, height: 0 };
    return place && { subject: place, words: decodeURIComponent(place.at.node), box };
  }

  whereIs(at: NonNullable<Subject["at"]>): Point | undefined {
    const anchor = this.current && this.world.anchorAt(at, this.history.state(this.step));
    return anchor && project(anchor.now(), this.orbit(this.current!), this, this.drawnOffset);
  }

  noteAt(id: string) {
    return this.notes.boxOf(id);
  }

  holds(id: string, version: number, step: number) {
    const isIt = this.feed.id === id && this.feed.version === version;
    // comments have the numbers of the steps after the last edit, which may be waiting
    return (
      isIt &&
      this.revision === this.feed.revision &&
      this.opened &&
      this.steps >= step &&
      this.width > 0
    );
  }

  lookThrough(step: number, view: CommentView) {
    this.startSwing();
    const { orbit, offset } = throughView(view, this, this.history.up);
    this.held = orbit;
    this.seek(this.stops[step - 1]);
    return offset;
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
      this.viewMoved();
      this.redraw();
    }
  }

  // undefined while the camera is the agent's, so a drag that is taken back gives it back
  get turn(): unknown {
    return { held: this.held };
  }
  set turn(turn: unknown) {
    this.held = (turn as { held: Orbit | undefined }).held;
    this.viewMoved();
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
      this.notes.resize(width, height, ratio);
    }
    const { scale, x, y } = this.offset;
    this.offset = { scale: t.scale, x: t.pan[0], y: t.pan[1] };
    if (scale !== t.scale || x !== t.pan[0] || y !== t.pan[1]) {
      this.viewMoved();
    }
    this.redraw();
  }

  /** Puts back what the person sees, after a picture for somebody else. */
  restore() {
    this.fitRenderer();
    if (this.current) {
      this.render(this.current);
    }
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
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.settleTimer);
    clearTimeout(this.thumbTimer);
    document.removeEventListener("visibilitychange", this.wake);
    this.feed.onsteps = () => {};
    this.world.dispose();
  }

  private takeSteps() {
    if (this.revision !== this.feed.revision) {
      if (this.stepsWait) {
        return;
      }
      this.takeEdits();
    }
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

  private takeEdits() {
    const { edits, revision, steps } = this.feed;
    const history = new History(this.history.up);
    steps.forEach((step) => history.add(step));
    this.player.retell(history, movedBy(this.step, edits.slice(this.revision)));
    this.history = history;
    this.revision = revision;
    this.looks.clear();
    this.trimmedAt = -1;
  }

  private planThumb() {
    clearTimeout(this.thumbTimer);
    const { step, revision } = this.thumb;
    if (this.opened && (revision !== this.revision || step < this.steps)) {
      this.thumbTimer = setTimeout(() => this.makeThumb(), THUMB_WAIT);
    }
  }

  private makeThumb() {
    const state = this.history.state(this.steps);
    if (!this.world.load(state) || this.width === 0) {
      this.planThumb();
      return;
    }
    const { canvas } = photograph(this.world, state, THUMB_SIZE);
    this.restore();
    this.thumb = { step: this.steps, revision: this.revision };
    this.onthumb(this.thumb, canvas);
  }

  private fitRenderer() {
    const { renderer } = this.world;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(this.width, this.height);
  }

  // the notes keep their places while the view moves, and find better ones after
  private viewMoved() {
    this.settled = false;
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settled = true;
      if (!this.swing) {
        this.notes.rearrange(prefersStillness() ? 0 : GLIDE_MS);
      }
      this.redraw();
    }, SETTLE_MS);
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
      this.notes.tick(passed);
      this.waiting = !this.hasFiles(this.player.frame);
    }
    if (!this.waiting) {
      this.draw(this.player.frame);
      this.trim();
    } else if (this.current) {
      // the person may still turn it
      this.paint(this.current);
    }
    const moving =
      !this.waiting && (this.player.moving || this.swing !== undefined || this.notes.gliding);
    this.lastTime = moving ? time : undefined;
    const { current } = this;
    const isAtRest = !moving && !this.waiting && this.settled && current !== undefined;
    if (moving || (isAtRest && this.notes.check(current, this.orbit(current)))) {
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
    this.render(look);
    if (this.blend) {
      const now = { orbit: this.orbit(look), offset: this.drawnOffset };
      this.notes.draw(look, this.blend, now, ({ orbit }) => ({
        orbit : this.held ?? orbit,
        offset: this.offset,
      }));
    }
  }

  private render(look: Look) {
    this.world.show(look);
    this.world.draw(this.orbit(look), this.width, this.height, this.drawnOffset);
  }

  private lookAt({ from, to, fraction }: Frame): Look {
    const goal = this.lookOf(to);
    if (fraction >= 1 || prefersStillness()) {
      this.blend = { to: goal, t: 1 };
      return goal;
    }
    let start: Look;
    if (typeof from === "number") {
      start = this.lookOf(from);
    } else {
      const known = this.starts.get(from);
      start = known ?? this.current ?? this.lookOf(to - 1);
      if (!known) {
        this.starts.set(from, start);
        this.notes.keep(start);
      }
    }
    this.blend = { from: start, to: goal, t: ease(fraction) };
    return mixLooks(start, goal, this.blend.t);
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
      this.notes.rearrange(RETURN_MS);
    }
  }

  /** Leaves a copy of `look` over the picture, which fades away. */
  private fadeFrom(look: Look) {
    const { domElement } = this.world.renderer;
    const copy = el("canvas");
    copy.width = domElement.width;
    copy.height = domElement.height;
    Object.assign(copy.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    this.render(look);
    copy.getContext("2d")!.drawImage(domElement, 0, 0);
    this.notes.element.before(copy);
    copy.animate({ opacity: [1, 0] }, FADE_MS).finished.then(
      () => copy.remove(),
      () => copy.remove()
    );
  }
}
