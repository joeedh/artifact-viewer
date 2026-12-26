import type { CanRunResult, ContextLike } from "path.ux";

import { activeStage } from "../stage/stage_view";
import {
  def,
  unless,
  viewerCtx,
  ViewerOp,
  type AvailabilityTable,
  type ViewerCtx,
} from "./op_base";

const FORM = ["comment.on", "comment.aiming", "comment.writing", "comment.canSend"];
/** An open form stops a scene from going on with new steps, and closing it lets them come. */
const TIMELINE = [
  "view.step",
  "view.hasStepBefore",
  "view.hasStepAfter",
  "view.playing",
  "view.artifact",
  "view.version",
];

/**
 * Starts taking clicks on a scene as places to comment on, or stops. It brings back a draft that was
 * put aside, and puts one aside that is open.
 */
export class CommentOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("scene.comment", "Comment", "Tell the agent something about a place in the scene"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).view.hasSteps, "Only a scene with steps takes comments.");
  }

  static readonly availability: AvailabilityTable = {
    "scene.comment()": {
      requires: (p) => p.eq("view.hasSteps", true),
      writes  : [...FORM, ...TIMELINE],
    },
  };

  protected run({ state, view }: ViewerCtx) {
    if (state.commenting.on) {
      state.commenting.stop();
    } else {
      // what is pointed at has to belong to one step
      activeStage()?.body?.scene?.settle();
      state.commenting.start(view.current!.id);
    }
  }
}

// the UX model has no route to these: keys and buttons that are there only while commenting run them

/** Opens the form for a comment on the view as a whole. */
export class CommentViewOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("scene.comment_view", "Comment on the view", "Write about the view as a whole"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).comment.aiming, "Choose Comment first.");
  }

  protected run({ state }: ViewerCtx) {
    state.writeAbout();
  }
}

/** Sends the comment in the form. */
export class SendCommentOp extends ViewerOp {
  static tooldef() {
    return { ...def("scene.send_comment", "Send", "Send the comment (Ctrl+Enter)"), inputs: {} };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    const { canSend, writing } = viewerCtx(ctx).comment;
    return unless(canSend, writing ? "Write something first." : "There is no comment to send.");
  }

  protected run({ state }: ViewerCtx) {
    state.commenting.submit();
  }
}

/** Throws away the comment in the form. */
export class DropCommentOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("scene.drop_comment", "Cancel", "Throw the comment away (Escape keeps it)"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).comment.writing, "There is no comment to throw away.");
  }

  protected run({ state }: ViewerCtx) {
    state.commenting.drop();
  }
}
