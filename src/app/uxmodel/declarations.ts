import type { Availability, Declarations } from "path.ux/uxadapter";

import { viewerOps } from "../ops/index";

// what the adapter cannot read from the viewer, written by hand and checked against every driven
// state. Each command's precondition lives in its own file, beside its canRun

const kinds: Declarations["kinds"] = [
  { name: "Artifact", lists: ["library.artifacts", "library.shown"], struct: "Artifact" },
  { name: "Project", lists: ["library.projects"], struct: "Project" },
  { name: "Version", lists: ["view.versions"], struct: "VersionRow" },
];

const terms: Declarations["terms"] = [
  {
    path : "view.artifact",
    kind : "Artifact",
    shape: "optional",
    none : -1,
    why  : "the uid of the open artifact, or -1 before any is open (model/view.ts)",
  },
  {
    path : "library.project",
    kind : "Project",
    shape: "optional",
    none : -1,
    why: "the uid of the project shown alone, or -1 when every project is shown (model/library.ts)",
  },
];

/** The library's pictures, its project tabs and the details' versions, built as plain buttons. */
const families: Declarations["families"] = [
  {
    scope          : "artifact_library",
    pattern        : "item:Artifact/*",
    roles          : ["list-row"],
    members        : "library.shown",
    command        : "artifact.open",
    memberArg      : "id",
    selector       : "[data-artifact-id]",
    memberAttribute: "data-artifact-id",
    note: "a click on a picture runs artifact.open(id=<its artifact>) (ramp_view.ts init)",
  },
  {
    scope          : "artifact_library",
    pattern        : "tab:Project/*",
    roles          : ["tab"],
    members        : "library.projects",
    command        : "library.show_project",
    memberArg      : "id",
    selector       : "[data-project-id]",
    memberAttribute: "data-project-id",
    note: "a click on a project's tab runs library.show_project(id=<its project>) (project_tabs.ts init)",
  },
];

const undescribed: Declarations["undescribed"] = [
  {
    scope   : "artifact_library",
    name    : "tab:all",
    selector: "[data-all]",
    why: "the All tab runs library.all_projects() from the tabs' own click listener (project_tabs.ts init); a single raw button has no family and no other form to be declared in",
  },
  {
    scope   : "artifact_details",
    name    : "item:Version/*",
    selector: "[data-version]",
    why: "the versions are listed only when the artifact has two or more (details_editor.ts versionList), and a family must match once per member in every state; a click runs artifact.show_version(version=<its number>)",
  },
  {
    scope   : "artifact_details",
    name    : "item:Comment/*",
    selector: "[data-comment]",
    why: "a scene lists its comments only once it has some (details_editor.ts commentList); a click runs scene.go_to_comment(comment=<its number>)",
  },
  {
    scope   : "artifact_viewer",
    name    : "item:CommentMark/*",
    selector: "[data-mark]",
    why: "a comment has a mark over the stage only on its own step (comment_marks.ts follow); a click runs scene.read_comment(comment=<its number>)",
  },
];

/** Why each registered command that no route the adapter reads names is there. */
const toolSorts: Declarations["toolSorts"] = [
  {
    tool: "artifact.open",
    sort: "raw handler",
    why : "a click on a picture in the library runs it (ramp_view.ts init)",
  },
  {
    tool: "library.show_project",
    sort: "raw handler",
    why : "a click on a project's tab runs it (project_tabs.ts init)",
  },
  {
    tool: "artifact.show_version",
    sort: "raw handler",
    why : "a click on a version in the details runs it (details_editor.ts init)",
  },
  {
    tool: "scene.go_to_comment",
    sort: "raw handler",
    why : "a click on a comment in the details runs it (details_editor.ts init)",
  },
  {
    tool: "scene.read_comment",
    sort: "raw handler",
    why : "a click on a comment's mark over the stage runs it (comment_marks.ts markOf)",
  },
  {
    tool: "view.drag",
    sort: "gesture",
    why: "a press on the stage starts it (stage_view.ts press); the stage.drag machine's press row stands for it, and names no command, since a drag has no menu or button to share it with",
  },
  {
    tool: "scene.scrub",
    sort: "gesture",
    why : "a press on a scene's timeline starts it (timeline.ts press)",
  },
  {
    tool: "scene.comment_view",
    sort: "raw handler",
    why: "Enter runs it while a click on the stage would begin a comment (viewer_editor.ts commentKey)",
  },
  ...["scene.send_comment", "scene.drop_comment"].map((tool) => ({
    tool,
    sort: "raw handler" as const,
    why : "a button of the comment's form runs it, and Ctrl+Enter sends (comment_form.ts)",
  })),
  {
    tool: "panzoom.pinch",
    sort: "gesture",
    why : "a second touch on the stage starts it (stage_view.ts pinchFrom)",
  },
  ...["phone.back", "phone.details"].map((tool) => ({
    tool,
    sort: "raw handler" as const,
    why: "only the phone's shell builds its buttons, and the adapter reads the desktop's screen alone",
  })),
  ...[
    "graph.add_group_socket",
    "graph.add_node",
    "graph.connect",
    "graph.create_group",
    "graph.delete_node",
    "graph.disconnect",
    "graph.duplicate_node",
    "graph.expose_entry",
    "graph.move_node",
    "graph.remove_entry",
    "graph.remove_group_socket",
    "graph.rename_node",
    "graph.reorder_entry",
    "graph.replace_node",
    "graph.repoint_entry",
    "graph.set_node_prop",
    "graph.ungroup",
    "nodeview.box_select",
    "nodeview.link_drag",
    "nodeview.translate_node",
    "panzoom.pan",
    "richtext.edit",
    "listbox.set_active",
    "curve1d.bspline_add_point",
    "curve1d.bspline_commit",
    "curve1d.bspline_delete_point",
    "curve1d.bspline_load_template",
    "curve1d.reset_bspline",
    "curve1d.bspline_select_point",
    "curve1d.transform_bspline",
    "numslider.ruler",
    "numslider.track",
    "app.prop_set",
  ].map((tool) => ({
    tool,
    sort: "library only" as const,
    why : "path.ux registers it, and nothing in the viewer runs it",
  })),
];

const surfaces: Declarations["surfaces"] = [
  {
    scope      : "artifact_viewer",
    key        : "surface:stage",
    selector   : "artifact-stage-x",
    machines   : ["stage.drag"],
    // the wheel, which zooms about the pointer, and the context menu, which a right drag would open
    rawHandlers: 2,
    why: "the stage takes the presses and the wheel over a picture or a model (stage_view.ts init)",
  },
  {
    scope      : "artifact_viewer",
    key        : "surface:timeline",
    selector   : "artifact-timeline-x",
    machines   : ["timeline.scrub"],
    rawHandlers: 0,
    why        : "a scene's track takes a press to drag along (timeline.ts init)",
  },
];

/** What a press on the stage does, as stage_view.ts press and DragViewOp do it. */
const facts: Declarations["facts"] = [
  {
    name    : "pointer.button",
    values  : ["left", "middle", "right", "other"],
    typeName: "StageButton",
  },
];

/** What moving along a scene's timeline changes. */
const TIMELINE = [
  "view.step",
  "view.hasStepBefore",
  "view.hasStepAfter",
  "view.playing",
  "view.live",
];

const machines: Declarations["machines"] = [
  {
    id         : "stage.drag",
    initial    : "idle",
    transitions: (p, fact) => [
      {
        from: "idle",
        on  : "press",
        to  : "dragging",
        when: { op: "not", arg: { op: "eq", term: fact("pointer.button"), value: "other" } },
        does: "drag.start",
      },
      { from: "idle", on: "press", to: "idle" },
      { from: "dragging", on: "move", to: "dragging", does: "drag.move" },
      {
        from: "dragging",
        on  : "release",
        to  : "idle",
        when: p.eq("comment.on", true),
        does: "stage.click",
      },
      { from: "dragging", on: "release", to: "idle" },
      { from: "dragging", on: "cancel", to: "idle", does: "drag.restore", restores: true },
      { from: "dragging", on: "key:Escape", to: "idle", does: "drag.restore", restores: true },
    ],
    // a drag moves or turns what is shown, and its zoom stays; no term holds where it lies. In a
    // scene the first move takes the camera from the agent
    writes: {
      "drag.start"  : [],
      "drag.move"   : ["view.cameraFree"],
      "drag.restore": ["view.cameraFree"],
      // it opens the form, and what was moving comes to rest
      "stage.click" : ["comment.aiming", "comment.writing", "comment.canSend", ...TIMELINE],
    },
    unreadable: [
      "a press on a scene is a drag only once it has moved 4 pixels, or 10 by touch, and a click only if it has not (view_ops.ts DragViewOp); the language has no distances",
      "a left drag turns a model and moves a picture, and a right or middle drag moves either (stage_view.ts press); the language reads no difference between turning and moving, since neither changes a term",
      "a second touch while the first is down starts panzoom.pinch (stage_view.ts pinchFrom); the language has no second pointer",
    ],
  },
  {
    id         : "timeline.scrub",
    initial    : "idle",
    transitions: (_p, fact) => [
      {
        from: "idle",
        on  : "press",
        to  : "scrubbing",
        when: { op: "eq", term: fact("pointer.button"), value: "left" },
        does: "scrub.seek",
      },
      { from: "idle", on: "press", to: "idle" },
      { from: "scrubbing", on: "move", to: "scrubbing", does: "scrub.seek" },
      { from: "scrubbing", on: "release", to: "idle" },
      { from: "scrubbing", on: "cancel", to: "idle", does: "scrub.restore", restores: true },
      { from: "scrubbing", on: "key:Escape", to: "idle", does: "scrub.restore", restores: true },
    ],
    writes     : { "scrub.seek": TIMELINE, "scrub.restore": TIMELINE },
  },
];

/** Each command's precondition, gathered from the ops' own tables. */
function availability(): Record<string, Availability> {
  const out: Record<string, Availability> = {};
  for (const op of viewerOps) {
    Object.assign(out, (op as { availability?: Record<string, Availability> }).availability);
  }
  return out;
}

const presenceConditions: Declarations["presenceConditions"] = (p) => [
  {
    nodes: [
      "scene.step(dir=-1)",
      "scene.play()",
      "scene.step(dir=1)",
      "scene.live()",
      "scene.comment()",
    ].map((command) => `artifact_viewer/cmd:${command}`),
    when : p.eq("view.hasSteps", true),
    why  : "the bar under the stage shows only for a scene with steps (scene_bar.ts show)",
  },
  {
    nodes: ["artifact_viewer/cmd:scene.agent_camera()"],
    when : p.eq("view.cameraFree", true),
    why  : "there is nothing to go back to until the person moves the camera (scene_bar.ts show)",
  },
];

/** Everything the viewer's model needs written by hand. */
export const viewerDeclarations: Declarations = {
  kinds,
  terms,
  families,
  undescribed,
  toolSorts,
  surfaces,
  facts,
  machines,
  presenceConditions,
  conditionTerms: { presence: ["view.hasSteps", "view.cameraFree"] },
  availability  : availability(),
  // the refusal reporter (app.ts, setRefusalReporter) shows the reason in the status line
  refusalWrites : ["lastRefusal"],
};
