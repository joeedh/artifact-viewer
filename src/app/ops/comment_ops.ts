import { IntProperty, type CanRunResult, type ContextLike } from "path.ux";

import { activeStage } from "../stage/stage_view";
import {
  def,
  unless,
  viewerCtx,
  ViewerOp,
  type AvailabilityTable,
  type ViewerCtx,
} from "./op_base";
import { followIfNewest, showVersion } from "./open_ops";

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

const commentOf = ({ state, view }: ViewerCtx, number: number) =>
  state.comments.on(view.current?.id).find((comment) => comment.number === number);
const NO_COMMENT = "The open scene has no such comment.";

/** Goes to where a comment was written: its version, its step and what the person saw then. */
export class GoToCommentOp extends ViewerOp<{ comment: IntProperty }> {
  static tooldef() {
    return {
      ...def("scene.go_to_comment", "Go to comment", "Show what you saw as you wrote it"),
      inputs: { comment: new IntProperty(1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: GoToCommentOp): CanRunResult {
    const viewer = viewerCtx(ctx);
    return unless(!op || commentOf(viewer, op.inputs.comment.getValue()) !== undefined, NO_COMMENT);
  }

  protected run(ctx: ViewerCtx) {
    const comment = commentOf(ctx, this.inputs.comment.getValue())!;
    if (comment.version !== ctx.view.version) {
      showVersion(ctx, comment.version);
    }
    // what came while the form was open would be opened as it closes
    followIfNewest(ctx);
    ctx.state.goTo(comment);
  }
}

/** Shows the text of a comment at its mark on the stage. With 0 it puts the text away. */
export class ReadCommentOp extends ViewerOp<{ comment: IntProperty }> {
  static tooldef() {
    return {
      ...def("scene.read_comment", "Read comment", "Show what the comment says"),
      inputs: { comment: new IntProperty(0).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: ReadCommentOp): CanRunResult {
    const number = op?.inputs.comment.getValue() ?? 0;
    return unless(number === 0 || commentOf(viewerCtx(ctx), number) !== undefined, NO_COMMENT);
  }

  protected run({ state }: ViewerCtx) {
    state.comments.shown = this.inputs.comment.getValue();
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
