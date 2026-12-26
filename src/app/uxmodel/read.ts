import {
  readApp,
  type AdapterContext,
  type AdapterOutput,
  type AppStateDef,
} from "path.ux/uxadapter";

import type { Artifact } from "../model/library";
import { viewerDeclarations } from "./declarations";

type ViewerAdapterContext = AdapterContext & {
  readonly api: { execTool(ctx: unknown, path: string): Promise<unknown> };
  readonly view: { hasSteps: boolean };
  readonly library: { artifacts: Artifact[]; projects: { uid: number }[] };
};

async function run(ctx: ViewerAdapterContext, path: string) {
  await ctx.api.execTool(ctx, path);
}

/** Opens the newest artifact of a kind, which the test's store must hold. */
function openKind(kind: string) {
  return async (ctx: ViewerAdapterContext) => {
    const found = ctx.library.artifacts.find((a) => a.newest.kind === kind);
    if (!found) {
      throw new Error(`the store holds no artifact of kind ${kind}`);
    }
    await run(ctx, `artifact.open(id=${found.uid})`);
  };
}

/** Opens a scene and waits for its steps, which come after it. */
async function openScene(ctx: ViewerAdapterContext) {
  await openKind("scene")(ctx);
  while (!ctx.view.hasSteps) {
    await new Promise((done) => setTimeout(done, 50));
  }
}

/**
 * The states the viewer's controls are read in, in order. The stage is built only for a picture
 * or a model, and the zoom commands may run only then.
 */
export const viewerStates: readonly AppStateDef<ViewerAdapterContext>[] = [
  { name: "a picture open", enter: openKind("image") },
  { name: "a model open", enter: openKind("model") },
  { name: "a document open", enter: openKind("markdown") },
  { name: "a scene open", enter: openScene },
  { name: "a scene at its first step", enter: (ctx) => run(ctx, "scene.step(dir=-1)") },
  { name: "a comment begun", enter: (ctx) => run(ctx, "scene.comment()") },
  { name: "a comment being written", enter: (ctx) => run(ctx, "scene.comment_view()") },
  { name: "the comment thrown away", enter: (ctx) => run(ctx, "scene.drop_comment()") },
  { name: "a scene's camera moved", enter: (ctx) => run(ctx, "view.fit()") },
  {
    name : "one project shown",
    enter: (ctx) => run(ctx, `library.show_project(id=${ctx.library.projects[0].uid})`),
  },
];

/** Reads the running viewer into the UX model's JSON form. It leaves the viewer changed. */
export function readViewerModel(ctx: object): Promise<AdapterOutput> {
  return readApp(ctx as ViewerAdapterContext, {
    states      : viewerStates,
    declare     : viewerDeclarations,
    // the library's own tools' remembered inputs, which nothing in the viewer reads
    excludeTerms: ["toolDefaults"],
  });
}
