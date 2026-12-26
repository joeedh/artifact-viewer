import { isMobileUI, UIBase, type Container } from "path.ux";

import { ToolPaths as T } from "../../core/toolpaths";
import type { SceneControls } from "../../scene/controls";
import { bar } from "../parts";
import type { Timeline } from "./timeline";
import "./timeline";

/** The controls of a scene under the stage, which only show while one with steps is open. */
export class SceneBar {
  private readonly rows: { row: Container<any>; display: string }[];
  private readonly play: UIBase & { name: string };
  private readonly agentCamera: UIBase;
  private readonly agentDisplay: string;
  private readonly comment: UIBase;
  private readonly timeline: Timeline;

  constructor(parent: Container<any>, ctx: unknown) {
    this.timeline = UIBase.constructElement("artifact-timeline-x", ctx as never) as Timeline;
    const addTimeline = (row: Container<any>) => {
      this.timeline.parentWidget = row as never;
      row.shadow.append(this.timeline);
    };
    const first = bar(parent);
    const mobile = isMobileUI();
    if (mobile) {
      addTimeline(first);
    }
    // a phone has no room for all the buttons beside the track
    const buttons = mobile ? bar(parent) : first;
    this.rows = [...new Set([first, buttons])].map((row) => ({ row, display: row.style.display }));
    buttons.tool(`${T.STEP_BACK}|Previous`);
    this.play = buttons.tool(T.PLAY) as UIBase & { name: string };
    buttons.tool(`${T.STEP_ON}|Next`);
    if (!mobile) {
      addTimeline(first);
    }
    buttons.tool(T.LIVE);
    // on a phone the row of buttons is full without it
    this.comment = first.tool(T.COMMENT) as UIBase;
    this.agentCamera = first.tool(T.AGENT_CAMERA) as UIBase;
    this.agentDisplay = this.agentCamera.style.display;
    this.show(undefined);
  }

  /** Marks the button while a click on the stage begins a comment. */
  setCommenting(on: boolean) {
    this.comment.setAttribute("aria-pressed", String(on));
    this.comment.style.boxShadow = on ? "inset 0 0 0 2px var(--mark)" : "";
  }

  show(scene: SceneControls | undefined) {
    // not `hidden`, which ends a widget's updates
    for (const { row, display } of this.rows) {
      row.style.display = scene?.steps ? display : "none";
    }
    this.agentCamera.style.display = scene?.cameraFree ? this.agentDisplay : "none";
    const label = scene?.playing ? "Pause" : "Play";
    if (this.play.name !== label) {
      this.play.name = label;
    }
    this.timeline.show(scene);
  }
}
