import type { CanRunResult, ContextLike } from "path.ux";

import { def, unless, viewerCtx, ViewerOp, type ViewerCtx } from "./op_base";

// these have no route on the desktop, whose window shows the library and the details at once

/** Goes back from an artifact to the library. */
export class BackOp extends ViewerOp {
  static tooldef() {
    return { ...def("phone.back", "Library", "Go back to the library"), inputs: {} };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).viewerOpen, "The library is already shown.");
  }

  protected run(ctx: ViewerCtx) {
    ctx.state.phone?.back();
  }
}

/** Raises or lowers the sheet with the artifact's details. */
export class DetailsOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("phone.details", "Details", "Show the note, the versions and the files"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).viewerOpen, "Open an artifact first.");
  }

  protected run(ctx: ViewerCtx) {
    ctx.state.phone?.toggleDetails();
  }
}
