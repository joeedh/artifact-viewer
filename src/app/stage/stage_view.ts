import {
  PanZoomTransform,
  PinchViewOp,
  UIBase,
  type ContextLike,
  type HandedPointer,
  type IContextBase,
  type PinchHost,
} from "path.ux";

import type { CommentView } from "../../shared/scene_comment";
import type { SceneControls } from "../scene/controls";
import type { DragKind } from "../ops/view_ops";
import { DragViewOp } from "../ops/view_ops";
import { Backdrops } from "../model/settings";
import { addStyle } from "../editors/parts";

const STEP = 1.25;
const WHEEL_RATE = 1.2;
const MARGIN = 16;
const MAX_ENLARGED = 4;

/** Something the stage shows and can zoom: a picture or a model. */
export interface StageBody {
  readonly element: HTMLElement;
  /** A picture's size in its own pixels. A model has none: it fills the stage at zoom 1. */
  readonly size?: { width: number; height: number };
  /** Draws itself moved and scaled by `t` in a stage of this size. */
  place(t: PanZoomTransform, width: number, height: number): void;
  /** Turns a model by a drag in CSS pixels. */
  turnBy?(dx: number, dy: number): void;
  /** Where a model is turned to, for a drag that is taken back. */
  turn?: unknown;
  /** Called before the person turns, moves or zooms it. */
  grab?(): void;
  /** Called before the person fits it. */
  frameAll?(): void;
  /** The scene it plays, where it is one. */
  readonly scene?: SceneControls;
  /** Called when what it shows of itself has changed without the stage's doing. */
  onchange?: () => void;
  /** What the status line says of it. */
  describe(): string;
  dispose(): void;
}

let active: StageView | undefined;

/** The stage on the screen that holds a picture or a model, if one does. */
export function activeStage(): StageView | undefined {
  return active?.body && active.isConnected ? active : undefined;
}

/**
 * The surface a picture or a model is looked at on. It takes the pointer and the wheel, holds one
 * pan and zoom for either, and leaves the drawing to its body.
 */
export class StageView<CTX extends IContextBase = IContextBase> extends UIBase<CTX> {
  body: StageBody | undefined;
  readonly transform = new PanZoomTransform();
  /** Called when the view has moved or zoomed. */
  onview: () => void = () => {};
  /** Called for a click on a scene, with its place on the stage in CSS pixels. */
  onclickscene: (at: { x: number; y: number }) => void = () => {};

  // true until the person moves the view, so that a resized stage fits again
  private fitted = true;
  private readonly touches = new Map<number, HandedPointer>();
  private readonly resized = new ResizeObserver(() => this.resize());

  static define() {
    return { tagname: "artifact-stage-x", style: "viewer" };
  }

  constructor() {
    super();
    addStyle(
      this.shadow,
      `
      :host { display: block; position: absolute; inset: 0; overflow: hidden; touch-action: none;
        cursor: grab; user-select: none; -webkit-user-select: none; }
      :host([hidden]) { display: none; }
      :host([data-aiming]) { cursor: crosshair; }
      `
    );
  }

  override init() {
    super.init();
    // raw-listener: a press on the stage starts a drag or a pinch, which are tools
    this.addEventListener("pointerdown", (e) => this.press(e));
    // raw-listener: the wheel zooms about the pointer, which no toolpath can name
    this.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    // raw-listener: a right drag moves the view, so its menu would be in the way
    this.addEventListener("contextmenu", (e) => e.preventDefault());
    for (const type of ["pointermove", "pointerup", "pointercancel"] as const) {
      // raw-listener: follows each touch while a drag may hold it, for a pinch's start
      window.addEventListener(type, this.followTouch, { capture: true, passive: true });
    }
    this.resized.observe(this);
  }

  override remove() {
    for (const type of ["pointermove", "pointerup", "pointercancel"] as const) {
      window.removeEventListener(type, this.followTouch, { capture: true });
    }
    this.resized.disconnect();
    this.show(undefined);
    super.remove();
  }

  /** Puts `body` on the stage in place of what it held, fitted. */
  show(body: StageBody | undefined) {
    this.body?.element.remove();
    this.body?.dispose();
    this.body = body;
    this.hidden = body === undefined;
    if (body) {
      body.onchange = () => this.onview();
      active = this as unknown as StageView;
      this.shadow.appendChild(body.element);
      this.fit();
    }
  }

  setBackdrop(backdrop: number) {
    const colors: Record<number, string> = {
      [Backdrops.GREY]   : "var(--stage)",
      [Backdrops.BLACK]  : "#000",
      [Backdrops.WHITE]  : "#fff",
      [Backdrops.CHECKER]: "repeating-conic-gradient(#9a9a9a 0 25%, #c4c4c4 0 50%) 0 0 / 20px 20px",
    };
    this.style.background = colors[backdrop];
  }

  fit() {
    const { width, height } = this.room;
    const size = this.body?.size;
    const t = this.transform;
    if (width === 0 || height === 0) {
      return;
    }
    if (size) {
      const inside = Math.min(
        (width - MARGIN * 2) / size.width,
        (height - MARGIN * 2) / size.height
      );
      // a picture smaller than the stage grows by whole steps only, which keep its pixels square
      const steps = Math.min(MAX_ENLARGED, Math.max(1, Math.floor(inside / this.ownScale)));
      const scale = Math.min(Math.max(inside, 1e-4), this.ownScale * steps);
      t.minScale = Math.min(scale, this.ownScale) / 4;
      t.maxScale = this.ownScale * 64;
      t.scale = scale;
      t.pan.loadXY((width - size.width * scale) / 2, (height - size.height * scale) / 2);
    } else {
      t.minScale = 0.2;
      t.maxScale = 64;
      t.scale = 1;
      t.pan.loadXY(0, 0);
    }
    this.fitted = true;
    this.moved();
  }

  /** Fits it as the person asked, which a resized stage does not count as. */
  fitAll() {
    this.body?.frameAll?.();
    this.fit();
  }

  /** Gives a scene's camera back to the agent. */
  returnCamera() {
    this.body?.scene?.returnCamera();
    this.fit();
  }

  /** Shows a step of a scene as the person saw it when they wrote a comment. */
  lookThrough(step: number, view: CommentView) {
    // the bar under the stage may have only just taken its room, which the view depends on
    this.moved();
    const offset = this.body?.scene?.lookThrough(step, view);
    if (offset) {
      this.transform.scale = offset.scale;
      this.transform.pan.loadXY(offset.x, offset.y);
      this.fitted = false;
      this.moved();
    }
  }

  actualSize() {
    this.zoomTo(this.ownScale, this.middle);
  }

  zoomStep(dir: number) {
    this.zoomTo(this.transform.scale * Math.pow(STEP, dir), this.middle);
  }

  dragBy(kind: DragKind, dx: number, dy: number) {
    if (kind === "turn") {
      this.body?.turnBy?.(dx, dy);
    } else {
      this.body?.grab?.();
      this.transform.panBy(dx, dy);
      this.fitted = false;
    }
    this.moved();
  }

  clickAt(e: PointerEvent) {
    const { x, y } = this.getBoundingClientRect();
    this.onclickscene({ x: e.clientX - x, y: e.clientY - y });
  }

  saveView() {
    const { scale, pan } = this.transform;
    return { scale, x: pan[0], y: pan[1], turn: this.body?.turn, fitted: this.fitted };
  }

  restoreView(view: ReturnType<StageView["saveView"]>) {
    this.transform.scale = view.scale;
    this.transform.pan.loadXY(view.x, view.y);
    this.fitted = view.fitted;
    if (this.body && view.turn) {
      this.body.turn = view.turn;
    }
    this.moved();
  }

  /** The zoom as a person reads it: 1 is a picture's actual size, or a model that fits. */
  get zoom() {
    return this.transform.scale / (this.body?.size ? this.ownScale : 1);
  }

  /** The stage as the view that two fingers move. */
  get pinchHost(): PinchHost {
    return {
      getView: () => ({
        panX: this.transform.pan[0],
        panY: this.transform.pan[1],
        zoom: this.transform.scale,
      }),
      setView: (panX, panY, zoom) => {
        this.body?.grab?.();
        const t = this.transform;
        t.scale = Math.min(Math.max(zoom, t.minScale), t.maxScale);
        t.pan.loadXY(panX, panY);
        this.fitted = false;
        this.moved();
      },
      clientToView: (x, y) => {
        const r = this.getBoundingClientRect();
        return [x - r.x, y - r.y];
      },
    };
  }

  private get room() {
    return { width: this.clientWidth, height: this.clientHeight };
  }

  private get middle(): [number, number] {
    return [this.clientWidth / 2, this.clientHeight / 2];
  }

  // the scale that shows one picture pixel on one screen pixel
  private get ownScale() {
    return 1 / window.devicePixelRatio;
  }

  private zoomTo(scale: number, center: [number, number]) {
    this.body?.grab?.();
    this.transform.setScale(scale, center);
    this.fitted = false;
    this.moved();
  }

  private resize() {
    if (this.fitted) {
      this.fit();
    } else {
      this.moved();
    }
  }

  private moved() {
    const { width, height } = this.room;
    if (this.body && width > 0 && height > 0) {
      this.body.place(this.transform, width, height);
      this.onview();
    }
  }

  private press(e: PointerEvent) {
    const ctx = this.ctx as unknown as ContextLike;
    if (!this.body || (e.pointerType === "touch" && this.pinchFrom(e, ctx)) || e.button > 2) {
      return;
    }
    e.preventDefault();
    const pans = e.button !== 0 || e.shiftKey || !this.body.turnBy;
    const op = DragViewOp.from(this as unknown as StageView, pans ? "pan" : "turn", e);
    void ctx.toolstack.execTool(ctx, op as never, e);
  }

  // a second touch while the first is down, with no drag to hand it over, starts a pinch
  private pinchFrom(e: PointerEvent, ctx: ContextLike): boolean {
    const first = [...this.touches.values()][0];
    const { pointerId, pointerType } = e;
    this.touches.set(pointerId, { pointerId, pointerType, x: e.clientX, y: e.clientY });
    const busy = (ctx.toolstack as { modal_running?: boolean }).modal_running;
    if (first === undefined || busy) {
      return false;
    }
    void PinchViewOp.start(ctx, this.pinchHost, [first, this.touches.get(pointerId)!]);
    return true;
  }

  private readonly followTouch = (e: PointerEvent) => {
    const touch = this.touches.get(e.pointerId);
    if (touch && e.type === "pointermove") {
      touch.x = e.clientX;
      touch.y = e.clientY;
    } else if (touch) {
      this.touches.delete(e.pointerId);
    }
  };

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const r = this.getBoundingClientRect();
    // a mouse's notch is 100 or 120 pixels, or 3 lines
    const notches = e.deltaMode === 0 ? e.deltaY / 110 : e.deltaY / 3;
    const factor = Math.pow(WHEEL_RATE, -Math.max(-3, Math.min(3, notches)));
    this.zoomTo(this.transform.scale * factor, [e.clientX - r.x, e.clientY - r.y]);
  }
}
UIBase.register(StageView);
