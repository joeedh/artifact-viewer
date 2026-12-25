import type { CanRunResult, ContextLike } from "path.ux";

import { fileUrl } from "../../shared/protocol";
import { desktopShell } from "../core/shell";
import {
  def,
  unless,
  viewerCtx,
  ViewerOp,
  type AvailabilityTable,
  type ViewerCtx,
} from "./op_base";

function needsArtifact(ctx: ContextLike): CanRunResult {
  return unless(viewerCtx(ctx).view.currentVersion !== undefined, "No artifact is open.");
}

function needsFile(ctx: ContextLike): CanRunResult {
  const artifact = needsArtifact(ctx);
  return artifact === true
    ? unless(viewerCtx(ctx).view.hasFile, "A scene is made of steps, and has no one file.")
    : artifact;
}

/** Saves the open version's main file through the browser. */
export class DownloadOp extends ViewerOp {
  static tooldef() {
    return { ...def("artifact.download", "Download", "Save a copy of this file"), inputs: {} };
  }

  static canRun = needsFile;

  static readonly availability: AvailabilityTable = {
    "artifact.download()": {
      requires: (p) => p.and(p.nonEmpty("view.artifact"), p.eq("view.hasFile", true)),
      writes  : [],
      outside : "a file in the browser's downloads",
    },
  };

  protected run(ctx: ViewerCtx) {
    const version = ctx.view.currentVersion!;
    const link = document.createElement("a");
    link.href = fileUrl(version);
    link.download = version.entry.split("/").pop()!;
    link.click();
  }
}

/** Opens the open version's main file in a browser tab of its own. */
export class OpenInBrowserOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("artifact.open_in_browser", "Open in browser", "Open this file in a browser tab"),
      inputs: {},
    };
  }

  static canRun = needsFile;

  static readonly availability: AvailabilityTable = {
    "artifact.open_in_browser()": {
      requires: (p) => p.and(p.nonEmpty("view.artifact"), p.eq("view.hasFile", true)),
      writes  : [],
      outside : "a new browser tab",
    },
  };

  protected run(ctx: ViewerCtx) {
    window.open(fileUrl(ctx.view.currentVersion!), "_blank", "noopener");
  }
}

/** Copies the artifact's full name, to paste into a session. */
export class CopyNameOp extends ViewerOp {
  static tooldef() {
    return {
      ...def(
        "artifact.copy_name",
        "Copy name",
        "Copy this artifact's full name, to tell a session which one you mean"
      ),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    // a browser gives the clipboard only to a secure page, which plain http on a network is not
    return navigator.clipboard === undefined
      ? { reason: "This browser lets a page copy only over https or on the same machine." }
      : needsArtifact(ctx);
  }

  static readonly availability: AvailabilityTable = {
    "artifact.copy_name()": {
      opaque : "reads whether the browser gives the page a clipboard, which no term holds",
      reads  : ["view.artifact"],
      writes : [],
      outside: "the clipboard",
    },
  };

  protected async run(ctx: ViewerCtx) {
    const { current, version } = ctx.view;
    await navigator.clipboard.writeText(`${current!.id} version ${version}`);
  }
}

/** Shows the open version's files in the system's file browser. */
export class ShowInFolderOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("artifact.show_in_folder", "Show in folder", "Show the stored files on this computer"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return viewerCtx(ctx).hasDesktopShell
      ? needsArtifact(ctx)
      : { reason: "Only the desktop app can show files in a folder." };
  }

  static readonly availability: AvailabilityTable = {
    "artifact.show_in_folder()": {
      requires: (p) => p.and(p.eq("hasDesktopShell", true), p.nonEmpty("view.artifact")),
      writes  : [],
      outside : "a window of the system's file browser",
    },
  };

  protected run(ctx: ViewerCtx) {
    return desktopShell()!.showInFolder(ctx.view.current!.id, ctx.view.version);
  }
}
