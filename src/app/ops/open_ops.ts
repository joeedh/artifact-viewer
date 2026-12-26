import { IntProperty, type CanRunResult, type ContextLike } from "path.ux";

import type { Artifact } from "../model/library";
import {
  def,
  OPENING,
  unless,
  viewerCtx,
  ViewerOp,
  type AvailabilityTable,
  type ViewerCtx,
} from "./op_base";

const FOLLOWING = [...OPENING, "settings.follow"];

// opening anything but the newest means the person is looking back, so arrivals stop taking over
function openAndFollow(ctx: ViewerCtx, artifact: Artifact) {
  ctx.state.open(artifact);
  ctx.settings.follow = ctx.settings.follow && ctx.view.isNewest;
}

/** Opens one artifact at its newest version. */
export class OpenArtifactOp extends ViewerOp<{ id: IntProperty }> {
  static tooldef() {
    return {
      ...def("artifact.open", "Open", "Show this artifact"),
      inputs: { id: new IntProperty(-1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: OpenArtifactOp): CanRunResult {
    const id = op?.inputs.id.getValue();
    return unless(
      id === undefined || viewerCtx(ctx).library.find(id) !== undefined,
      "That artifact is not in the library."
    );
  }

  protected run(ctx: ViewerCtx) {
    openAndFollow(ctx, ctx.library.find(this.inputs.id.getValue())!);
  }
}

/** Opens the next newer artifact of those the library shows. */
export class NewerOp extends ViewerOp {
  static tooldef() {
    return { ...def("artifact.newer", "Newer", "Show the next newer artifact"), inputs: {} };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).view.hasNewer, "This is the newest artifact.");
  }

  static readonly availability: AvailabilityTable = {
    "artifact.newer()": { requires: (p) => p.eq("view.hasNewer", true), writes: FOLLOWING },
  };

  protected run(ctx: ViewerCtx) {
    openAndFollow(ctx, ctx.view.neighbour(-1)!);
  }
}

/** Opens the next older artifact of those the library shows. */
export class OlderOp extends ViewerOp {
  static tooldef() {
    return { ...def("artifact.older", "Older", "Show the next older artifact"), inputs: {} };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).view.hasOlder, "This is the oldest artifact.");
  }

  static readonly availability: AvailabilityTable = {
    "artifact.older()": { requires: (p) => p.eq("view.hasOlder", true), writes: FOLLOWING },
  };

  protected run(ctx: ViewerCtx) {
    openAndFollow(ctx, ctx.view.neighbour(1)!);
  }
}

/** Opens the newest artifact and follows new ones again. */
export class NewestOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("artifact.newest", "Newest", "Show the newest artifact, and follow new ones"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).library.shown.length > 0, "The library shows no artifacts.");
  }

  static readonly availability: AvailabilityTable = {
    "artifact.newest()": { requires: (p) => p.nonEmpty("library.shown"), writes: FOLLOWING },
  };

  protected run(ctx: ViewerCtx) {
    ctx.state.open(ctx.library.shown[0]);
    ctx.settings.follow = true;
  }
}

/** Opens one version of the open artifact. */
export class ShowVersionOp extends ViewerOp<{ version: IntProperty }> {
  static tooldef() {
    return {
      ...def("artifact.show_version", "Show version", "Show this version"),
      inputs: { version: new IntProperty(1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: ShowVersionOp): CanRunResult {
    const version = op?.inputs.version.getValue();
    return unless(
      version === undefined || viewerCtx(ctx).view.versions.includes(version),
      "The open artifact has no such version."
    );
  }

  protected run(ctx: ViewerCtx) {
    showVersion(ctx, this.inputs.version.getValue());
  }
}

/** Opens the version before or after the open one. */
export class StepVersionOp extends ViewerOp<{ dir: IntProperty }> {
  static tooldef() {
    return {
      ...def("artifact.step_version", "Step version", "Show the version before or after this one"),
      inputs: { dir: new IntProperty(-1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: StepVersionOp): CanRunResult {
    const { view } = viewerCtx(ctx);
    return (op?.inputs.dir.getValue() ?? -1) < 0
      ? unless(view.hasEarlierVersion, "This is the first version.")
      : unless(view.hasLaterVersion, "This is the latest version.");
  }

  static readonly availability: AvailabilityTable = {
    "artifact.step_version(dir=-1)": {
      requires: (p) => p.eq("view.hasEarlierVersion", true),
      writes  : FOLLOWING,
    },
    "artifact.step_version(dir=1)": {
      requires: (p) => p.eq("view.hasLaterVersion", true),
      writes  : FOLLOWING,
    },
  };

  protected run(ctx: ViewerCtx) {
    const { view } = ctx;
    const later = this.inputs.dir.getValue() > 0;
    // newest first, so the last one above and the first one below are the neighbours
    const next = later
      ? view.versions.findLast((v) => v > view.version)
      : view.versions.find((v) => v < view.version);
    showVersion(ctx, next!);
  }
}

/** Opens a version of the open artifact. */
export function showVersion(ctx: ViewerCtx, version: number) {
  ctx.state.open(ctx.view.current!, version);
  followIfNewest(ctx);
}

/** Has new artifacts take over only if nothing newer than what is open is here. */
export function followIfNewest({ settings, view }: ViewerCtx) {
  settings.follow = settings.follow && view.isNewest && !view.hasLaterVersion;
}

/** Shows one project's artifacts alone. */
export class ShowProjectOp extends ViewerOp<{ id: IntProperty }> {
  static tooldef() {
    return {
      ...def("library.show_project", "Show project", "Show only this project's artifacts"),
      inputs: { id: new IntProperty(-1).ignoreLastValue() },
    };
  }

  static canRun(ctx: ContextLike, op?: ShowProjectOp): CanRunResult {
    const id = op?.inputs.id.getValue();
    return unless(
      id === undefined || viewerCtx(ctx).library.projects.some((p) => p.uid === id),
      "That project is not in the library."
    );
  }

  protected run(ctx: ViewerCtx) {
    ctx.library.project = this.inputs.id.getValue();
  }
}

/** Shows every project's artifacts again. */
export class AllProjectsOp extends ViewerOp {
  static tooldef() {
    return {
      ...def("library.all_projects", "All projects", "Show the artifacts of every project"),
      inputs: {},
    };
  }

  static canRun(ctx: ContextLike): CanRunResult {
    return unless(viewerCtx(ctx).library.project !== -1, "Every project is already shown.");
  }

  static readonly availability: AvailabilityTable = {
    "library.all_projects()": {
      requires: (p) => p.nonEmpty("library.project"),
      writes: [
        "library.project",
        "library.shown",
        "view.hasNewer",
        "view.hasOlder",
        "view.isNewest",
      ],
    },
  };

  protected run(ctx: ViewerCtx) {
    ctx.library.project = -1;
  }
}
