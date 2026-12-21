import type { CanRunResult, ContextLike } from "path.ux";

import { showConnectPopup } from "../editors/connect/connect_popup";
import {
  def,
  unless,
  viewerCtx,
  ViewerOp,
  type AvailabilityTable,
  type ViewerCtx,
} from "./op_base";

/** Pops up a QR code that opens this viewer on another device over Tailscale. */
export class TailscaleQrOp extends ViewerOp {
  static tooldef() {
    return {
      ...def(
        "connection.tailscale_qr",
        "Connect over Tailscale",
        "Show a QR code that opens this viewer on a phone or another computer over Tailscale"
      ),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    const { reach } = viewerCtx(ctx).state;
    if (!reach.lan) {
      return { reason: "Start the viewer with --lan to reach it from other devices." };
    }
    return unless(
      reach.tailscale !== undefined,
      "This computer has no Tailscale address. Start Tailscale, then reload this page."
    );
  }

  static readonly availability: AvailabilityTable = {
    "connection.tailscale_qr()": {
      requires: (p) => p.eq("hasTailscale", true),
      writes  : [],
      outside : "a popup with a QR code",
    },
  };

  protected run(ctx: ViewerCtx) {
    showConnectPopup(ctx.state, ctx.state.reach.tailscale!);
  }
}
