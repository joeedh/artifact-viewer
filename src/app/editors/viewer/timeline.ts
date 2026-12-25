import { UIBase, type ContextLike, type IContextBase } from "path.ux";

import { ScrubOp } from "../../ops/scene_ops";
import type { SceneControls } from "../../scene/controls";
import { addStyle, el } from "../parts";

const CSS = `
:host { display: flex; flex-direction: column; justify-content: center; flex: 1 1 0; min-width: 0;
  padding: 4px 8px 2px; }
.caption { display: flex; gap: 10px; line-height: 1.3; white-space: nowrap; }
.count { flex: none; color: var(--ink-dim); font-variant-numeric: tabular-nums; }
.step { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
.track { display: block; width: 100%; height: 22px; cursor: pointer; touch-action: none; }
`;

const PAD = 6;
const LINE = 3;
/** Marks nearer together than this are left out, since they would merge into a line. */
const LEAST_GAP = 4;

/** A scene's steps along a line: what the step on screen says, and a track to drag along. */
export class Timeline<CTX extends IContextBase = IContextBase> extends UIBase<CTX> {
  private scene: SceneControls | undefined;
  private readonly count = el("span", "count");
  private readonly stepTitle = el("span", "step");
  private readonly track = el("canvas", "track");
  private readonly resized = new ResizeObserver(() => this.draw());

  static define() {
    return { tagname: "artifact-timeline-x", style: "viewer" };
  }

  constructor() {
    super();
    addStyle(this.shadow, CSS);
    const caption = el("div", "caption");
    caption.append(this.count, this.stepTitle);
    this.shadow.append(caption, this.track);
    this.track.setAttribute("role", "slider");
    this.track.setAttribute("aria-label", "Timeline");
    this.track.setAttribute("aria-valuemin", "1");
  }

  override init() {
    super.init();
    // raw-listener: a press on the track starts a scrub, which is a tool
    this.track.addEventListener("pointerdown", (e) => this.press(e));
    this.resized.observe(this.track);
  }

  override remove() {
    this.resized.disconnect();
    super.remove();
  }

  /** Shows where `scene` is. */
  show(scene: SceneControls | undefined) {
    this.scene = scene;
    if (!scene) {
      return;
    }
    const { step, steps, title } = scene;
    this.count.textContent = `${step} / ${steps}`;
    this.stepTitle.textContent = title;
    this.stepTitle.title = title;
    this.track.setAttribute("aria-valuemax", String(steps));
    this.track.setAttribute("aria-valuenow", String(step));
    this.track.setAttribute("aria-valuetext", `Step ${step} of ${steps}. ${title}`);
    this.draw();
  }

  private press(e: PointerEvent) {
    if (this.scene && this.scene.steps > 0 && e.button === 0) {
      e.preventDefault();
      const ctx = this.ctx as unknown as ContextLike;
      const op = ScrubOp.from(this.scene, (x) => this.timeAt(x), e);
      void ctx.toolstack.execTool(ctx, op as never, e);
    }
  }

  private timeAt(clientX: number): number {
    const { left, width } = this.track.getBoundingClientRect();
    return ((clientX - left - PAD) / Math.max(1, width - PAD * 2)) * (this.scene?.length ?? 0);
  }

  private draw() {
    const { scene, track } = this;
    const { clientWidth: width, clientHeight: height } = track;
    if (!scene || width === 0) {
      return;
    }
    const ratio = window.devicePixelRatio;
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (track.width !== w || track.height !== h) {
      track.width = w;
      track.height = h;
    }
    const g = track.getContext("2d")!;
    const style = getComputedStyle(this);
    const [mark, edge, ink] = ["--mark", "--edge", "--ink-dim"].map((name) =>
      style.getPropertyValue(name)
    );
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);

    const middle = height / 2;
    const xOf = (time: number) => PAD + (time / (scene.length || 1)) * (width - PAD * 2);
    const here = scene.length === 0 ? PAD : xOf(scene.time);
    g.fillStyle = edge;
    g.fillRect(PAD, middle - LINE / 2, width - PAD * 2, LINE);
    g.fillStyle = mark;
    g.fillRect(PAD, middle - LINE / 2, here - PAD, LINE);
    let last = -Infinity;
    for (const stop of scene.stops) {
      const x = xOf(stop);
      if (x - last >= LEAST_GAP) {
        g.fillStyle = x <= here ? mark : ink;
        g.fillRect(x - 1, middle - 5, 2, 10);
        last = x;
      }
    }
    if (scene.steps > 0) {
      g.fillStyle = mark;
      g.beginPath();
      g.arc(here, middle, PAD, 0, Math.PI * 2);
      g.fill();
    }
  }
}
UIBase.register(Timeline);
