import { IntProperty, PinchViewOp, type CanRunResult, type ContextLike } from "path.ux";

import { activeStage, type StageView } from "../stage/stage_view";
import { def, unless, viewerCtx, ViewerOp, type AvailabilityTable } from "./op_base";

const NOTHING_TO_ZOOM = "Only pictures, models and scenes can be zoomed.";

function needsZoom(ctx: ContextLike): CanRunResult {
  return unless(viewerCtx(ctx).view.zoomable, NOTHING_TO_ZOOM);
}

const ZOOMS: AvailabilityTable[string] = {
  requires: (p) => p.eq("view.zoomable", true),
  writes  : ["view.zoom"],
  outside : "where the picture lies in the stage",
};
// moving a scene's view takes its camera from the agent
const MOVES = { ...ZOOMS, writes: [...ZOOMS.writes!, "view.cameraFree"] };

/** Zooms in (`dir` 1) or out (`dir` -1) by a step, about the middle of the stage. */
export class ZoomOp extends ViewerOp<{ dir: IntProperty }> {
  static tooldef() {
    return {
      ...def("view.zoom", "Zoom", "Zoom in or out"),
      inputs: { dir: new IntProperty(1).ignoreLastValue() },
    };
  }

  static canRun = needsZoom;

  static readonly availability: AvailabilityTable = {
    "view.zoom(dir=1)" : MOVES,
    "view.zoom(dir=-1)": MOVES,
  };

  protected run() {
    activeStage()?.zoomStep(this.inputs.dir.getValue());
  }
}

/** Fits the whole picture or model in the stage. */
export class FitOp extends ViewerOp {
  static tooldef() {
    return { ...def("view.fit", "Fit", "Fit the whole thing in view"), inputs: {} };
  }

  static canRun = needsZoom;

  static readonly availability: AvailabilityTable = { "view.fit()": MOVES };

  protected run() {
    activeStage()?.fitAll();
  }
}

/** Shows one pixel of a picture on each pixel of the screen. */
export class ActualSizeOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("view.actual_size", "Actual size", "Show one picture pixel on each screen pixel"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).view.hasActualSize, "Only a picture has an actual size.");
  }

  static readonly availability: AvailabilityTable = {
    "view.actual_size()": {
      requires: (p) => p.eq("view.hasActualSize", true),
      writes  : ZOOMS.writes,
      outside : ZOOMS.outside,
    },
  };

  protected run() {
    activeStage()?.actualSize();
  }
}

/** What a drag on the stage does. */
export type DragKind = "pan" | "turn";

/**
 * Drags the stage: moves the picture, or turns the model. Escape and a cancelled pointer put the
 * view back. A second finger ends the drag the same way and pinches instead.
 */
export class DragViewOp extends ViewerOp {
  private stage: StageView | undefined;
  private kind: DragKind = "pan";
  private start: ReturnType<StageView["saveView"]> | undefined;
  private readonly last = { x: 0, y: 0 };

  static tooldef() {
    return {
      ...def("view.drag", "Drag", "Drag to move the picture or turn the model"),
      inputs  : {},
      is_modal: true,
    };
  }

  static canRun = needsZoom;

  static from(stage: StageView, kind: DragKind, e: PointerEvent) {
    const op = new DragViewOp();
    op.stage = stage;
    op.kind = kind;
    op.start = stage.saveView();
    op.follow(e);
    return op;
  }

  on_pointermove(e: PointerEvent) {
    if (this.isOwn(e)) {
      this.stage?.dragBy(this.kind, e.clientX - this.last.x, e.clientY - this.last.y);
      this.follow(e);
    }
  }

  on_pointerup(e: PointerEvent) {
    if (this.isOwn(e)) {
      this.modalEnd(false);
    }
  }

  on_pointercancel(e: PointerEvent) {
    if (this.isOwn(e)) {
      this.modalEnd(true);
    }
  }

  on_extrapointerdown(e: PointerEvent) {
    return PinchViewOp.claimSecondTouch(this as never, this.last, e, this.stage?.pinchHost);
  }

  on_keydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      this.modalEnd(true);
    }
  }

  override modalEnd(wasCancelled?: boolean) {
    if (wasCancelled && this.start) {
      this.stage?.restoreView(this.start);
    }
    this.stage = this.start = undefined;
    super.modalEnd(wasCancelled);
  }

  // all the work is done as the pointer moves
  protected run() {}

  private follow(e: PointerEvent) {
    this.last.x = e.clientX;
    this.last.y = e.clientY;
  }

  private isOwn(e: PointerEvent) {
    return this._pointerId === undefined || e.pointerId === this._pointerId;
  }
}
