import { IntProperty, type CanRunResult, type ContextLike } from "path.ux";

import type { SceneControls } from "../scene/controls";
import { activeStage } from "../stage/stage_view";
import { def, unless, viewerCtx, ViewerOp, type AvailabilityTable } from "./op_base";

const NO_STEPS = "Only a scene with steps can be played.";
/** What moving along the timeline changes. */
const MOVING = [
  "view.step",
  "view.hasStepBefore",
  "view.hasStepAfter",
  "view.playing",
  "view.live",
];

const needsSteps = (ctx: ContextLike) => unless(viewerCtx(ctx).view.hasSteps, NO_STEPS);

const scene = () => activeStage()?.body?.scene;

/** Plays a scene's steps, or stops where it is. */
export class PlayOp extends ViewerOp {
  static tooldef() {
    return { ...def("scene.play", "Play", "Play the steps, or pause"), inputs: {} };
  }

  static canRun = needsSteps;

  static readonly availability: AvailabilityTable = {
    "scene.play()": { requires: (p) => p.eq("view.hasSteps", true), writes: MOVING },
  };

  protected run() {
    scene()?.togglePlay();
  }
}

/** Moves to the next step (`dir` 1) or the one before (`dir` -1). */
export class StepOp extends ViewerOp<{ dir: IntProperty }> {
  static tooldef() {
    return {
      ...def("scene.step", "Step", "Move to the next step or the one before"),
      inputs: { dir: new IntProperty(1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: StepOp): CanRunResult {
    const { view } = viewerCtx(ctx);
    if (!view.hasSteps) {
      return { reason: NO_STEPS };
    }
    return op && op.inputs.dir.getValue() < 0
      ? unless(view.hasStepBefore, "This is the first step.")
      : unless(view.hasStepAfter, "This is the newest step.");
  }

  static readonly availability: AvailabilityTable = {
    "scene.step(dir=-1)": {
      requires: (p) => p.eq("view.hasStepBefore", true),
      writes  : MOVING,
    },
    "scene.step(dir=1)": {
      requires: (p) => p.eq("view.hasStepAfter", true),
      writes  : MOVING,
    },
  };

  protected run() {
    scene()?.stepBy(this.inputs.dir.getValue());
  }
}

/** Goes to the newest step, and follows new ones as they come. */
export class LiveOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("scene.live", "Live", "Go to the newest step and follow new ones"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    const { view } = viewerCtx(ctx);
    return view.hasSteps
      ? unless(!view.live, "The scene is live already: new steps show as they come.")
      : { reason: NO_STEPS };
  }

  static readonly availability: AvailabilityTable = {
    "scene.live()": {
      requires: (p) => p.and(p.eq("view.hasSteps", true), p.eq("view.live", false)),
      writes  : MOVING,
    },
  };

  protected run() {
    scene()?.goLive();
  }
}

/** Moves the camera back to where the agent has it at the step on screen. */
export class AgentCameraOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("scene.agent_camera", "Agent's camera", "Go back to the agent's view of this step"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).view.cameraFree, "This is the agent's camera already.");
  }

  static readonly availability: AvailabilityTable = {
    "scene.agent_camera()": {
      requires: (p) => p.eq("view.cameraFree", true),
      writes  : ["view.cameraFree", "view.zoom"],
      outside : "where the camera is",
    },
  };

  protected run() {
    activeStage()?.returnCamera();
  }
}

/** Drags along the timeline. Escape and a cancelled pointer go back to where it was. */
export class ScrubOp extends ViewerOp {
  private scene: SceneControls | undefined;
  private timeAt: (clientX: number) => number = () => 0;
  private start: unknown;

  static tooldef() {
    return {
      ...def("scene.scrub", "Scrub", "Drag along the timeline"),
      inputs  : {},
      is_modal: true,
    };
  }

  static canRun = needsSteps;

  static from(scene: SceneControls, timeAt: (clientX: number) => number, e: PointerEvent) {
    const op = new ScrubOp();
    op.scene = scene;
    op.timeAt = timeAt;
    op.start = scene.saveTime();
    scene.seek(timeAt(e.clientX));
    return op;
  }

  on_pointermove(e: PointerEvent) {
    if (this.isOwn(e)) {
      this.scene?.seek(this.timeAt(e.clientX));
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

  on_keydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      this.modalEnd(true);
    }
  }

  override modalEnd(wasCancelled?: boolean) {
    if (wasCancelled) {
      this.scene?.restoreTime(this.start);
    }
    this.scene = undefined;
    super.modalEnd(wasCancelled);
  }

  // all the work is done as the pointer moves
  protected run() {}

  private isOwn(e: PointerEvent) {
    return this._pointerId === undefined || e.pointerId === this._pointerId;
  }
}
