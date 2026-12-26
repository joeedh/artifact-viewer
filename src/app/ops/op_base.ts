import { ToolOp, ToolRefusedError, UndoFlags, type CanRunResult, type ContextLike } from "path.ux";
import type { PropertySlots } from "path.ux";
import type { Availability } from "path.ux/uxadapter";

import type { ViewerState } from "../core/appstate";
import type { Commenting } from "../model/commenting";
import type { Library } from "../model/library";
import type { Settings } from "../model/settings";
import type { View } from "../model/view";

/** The context a command receives: the library's, with the viewer's own members. */
export type ViewerCtx = ContextLike & {
  state: ViewerState;
  library: Library;
  view: View;
  comment: Commenting;
  settings: Settings;
  hasDesktopShell: boolean;
  viewerOpen: boolean;
};

export function viewerCtx(ctx: unknown): ViewerCtx {
  return ctx as ViewerCtx;
}

/** Each command id with when it may run and what it changes, for the UX model. */
export type AvailabilityTable = Record<string, Availability>;

/** What a command that opens another artifact or version changes. */
export const OPENING = [
  "view.artifact",
  "view.version",
  "view.versions",
  "view.zoom",
  "view.hasNewer",
  "view.hasOlder",
  "view.isNewest",
  "view.hasEarlierVersion",
  "view.hasLaterVersion",
  "view.hasFile",
  "view.zoomable",
  "view.turnable",
  "view.hasActualSize",
  "view.step",
  "view.steps",
  "view.hasSteps",
  "view.hasStepBefore",
  "view.hasStepAfter",
  "view.playing",
  "view.live",
  "view.cameraFree",
  "comment.on",
  "comment.aiming",
  "comment.writing",
  "comment.canSend",
  "viewerOpen",
];

/**
 * The base of every command. The viewer edits nothing, so none is on the undo stack. `exec`
 * asks `canRun` again, so a run that skipped the check is refused for the same reason.
 */
export abstract class ViewerOp<Inputs extends PropertySlots = {}> extends ToolOp<
  Inputs,
  {},
  ContextLike
> {
  exec(ctx: ContextLike): void | Promise<void> {
    const cls = this.constructor as unknown as {
      canRun(ctx: ContextLike, op: unknown): CanRunResult;
    };
    const answer = cls.canRun(ctx, this);
    if (answer !== true) {
      throw new ToolRefusedError(
        answer === false ? "This command cannot run now." : answer.reason,
        this as never
      );
    }
    const viewer = viewerCtx(ctx);
    viewer.state.clearRefusal();
    const done = this.run(viewer);
    ctx.api.notifyChange();
    return done;
  }

  /** Does the command's work. */
  protected abstract run(ctx: ViewerCtx): void | Promise<void>;
}

export function def(toolpath: string, uiname: string, description: string) {
  return { toolpath, uiname, description, undoflag: UndoFlags.NO_UNDO, outputs: {} };
}

/** Answers true when `ok`, and otherwise a refusal with `reason`. */
export function unless(ok: boolean, reason: string): CanRunResult {
  return ok ? true : { reason };
}
