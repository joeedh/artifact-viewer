import {
  isMobileUI,
  simple,
  UIBase,
  type Container,
  type DataAPI,
  type DataStruct,
  type IContextBase,
} from "path.ux";

import type { VersionInfo } from "../../../shared/protocol";
import { ToolPaths as T } from "../../core/toolpaths";
import { viewerCtx } from "../../ops/op_base";
import {
  showFrame,
  showMarkdown,
  showMedia,
  showNotice,
  showText,
  type DocumentView,
} from "../../stage/documents";
import { ImageBody } from "../../stage/image_body";
import { ModelBody } from "../../stage/model_body";
import { SceneBody } from "../../scene/scene_body";
import type { StageBody, StageView } from "../../stage/stage_view";
import "../../stage/stage_view";
import { PART_FLAGS } from "../library/library_editor";
import { applyThemeVariables, bar, BASE_CSS, el, fillWithColumn, runTool } from "../parts";
import { COMMENT_CSS, CommentForm } from "./comment_form";
import { CommentMarks, MARKS_CSS } from "./comment_marks";
import { SceneBar } from "./scene_bar";

const CSS = `
${BASE_CSS}
.well { position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; background: var(--table); }
.text, .page { position: absolute; inset: 0; margin: 0; overflow: auto; background: var(--field);
  scrollbar-color: var(--edge) transparent; }
.text { padding: 14px 18px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2;
  font: 13px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace; }
.page { padding: 20px 28px; }
.page > * { display: block; max-width: 74ch; margin: 0 auto; }
.frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
.media { position: absolute; inset: 0; margin: auto; max-width: 100%; max-height: 100%; }
.notice { max-width: 52ch; padding: 24px 28px; }
.notice h2 { margin: 0 0 6px; font-size: 1.35em; font-weight: 650; }
.notice p { margin: 0; color: var(--ink-dim); }
.title { flex: 1 1 0; min-width: 0; padding: 0 8px; overflow: hidden; white-space: nowrap;
  text-overflow: ellipsis; font-weight: 650; font-size: 1.15em; font-stretch: 84%; }
.title .version { font-weight: 450; color: var(--ink-dim); }
.status { flex: none; display: flex; gap: 16px; padding: 4px 12px; min-height: 26px;
  background: var(--rail); color: var(--ink-dim); font-variant-numeric: tabular-nums; }
.status .refusal { color: var(--ink); font-weight: 600; }
${COMMENT_CSS}${MARKS_CSS}`;

const TYPING = "input, textarea, button, button-x, [contenteditable]";
const AIMING = "a place or a note to comment on it, or the background for the whole view.";

/** The viewer: the open artifact, on the stage or as a document. */
export class ViewerEditor<CTX extends IContextBase = IContextBase> extends simple.Editor<CTX> {
  static STRUCT = `
viewer.ViewerEditor {
}
`;

  private readonly well = el("div", "well");
  private readonly titleText = el("div", "title");
  private readonly zoomText = el("span");
  private readonly factText = el("span");
  private readonly refusalText = el("span", "refusal");
  /** Over the stage, since a line under it would move the picture that is pointed at. */
  private readonly hint = el("div", "hint");
  private stage: StageView<CTX> | undefined;
  private sceneBar: SceneBar | undefined;
  private commentForm: CommentForm | undefined;
  private commentMarks: CommentMarks | undefined;
  private readonly resized = new ResizeObserver(() => this.commentForm?.resize());
  private document: DocumentView | undefined;
  private shownToken = "";
  private shownTitle = "";
  private commentingShown = false;

  static define() {
    return {
      tagname    : "artifact-viewer-x",
      areaname   : "artifact_viewer",
      uiname     : "Viewer",
      description: "The open artifact",
      icon       : -1,
      style      : "viewer",
      flag       : PART_FLAGS,
    };
  }

  static defineAPI(_api: DataAPI, st: DataStruct) {
    return st;
  }

  override init() {
    super.init();
    applyThemeVariables(this);
    const { container } = this;
    fillWithColumn(container, this.getDefault("Rail") as string);
    container.shadow.append(el("style", "", CSS));

    const top = bar(container);
    const mobile = isMobileUI();
    if (mobile) {
      top.tool(T.BACK);
      this.addTitle(top);
      top.tool(T.DETAILS);
    } else {
      top.tool(T.NEWER);
      top.tool(T.OLDER);
      this.addTitle(top);
      top.tool(T.FIT);
      top.tool(T.ACTUAL_SIZE);
      top.listenum("settings.backdrop");
    }

    container.shadow.append(this.well);
    this.stage = UIBase.constructElement<StageView<CTX>>("artifact-stage-x", this.ctx);
    this.stage.parentWidget = container as never;
    this.stage.hidden = true;
    this.stage.onview = () => this.reportStage();
    this.stage.onclickscene = (at) => this.clickScene(at);
    this.well.append(this.stage);
    this.addCommenting();

    this.sceneBar = new SceneBar(container, this.ctx);

    const status = el("div", "status");
    status.setAttribute("role", "status");
    status.append(this.zoomText, this.factText, this.refusalText);
    container.shadow.append(status);

    if (mobile) {
      const bottom = bar(container);
      bottom.style.justifyContent = "space-between";
      bottom.style.paddingBottom = "env(safe-area-inset-bottom)";
      bottom.tool(T.NEWER);
      bottom.tool(T.FIT);
      bottom.listenum("settings.backdrop");
      bottom.tool(T.OLDER);
    }
  }

  private addCommenting() {
    this.hint.setAttribute("role", "status");
    this.well.append(this.hint);
    this.commentMarks = new CommentMarks(this.well, this.ctx, (e) => {
      e.preventDefault();
      this.stage?.dispatchEvent(new WheelEvent("wheel", e));
    });
    this.commentForm = new CommentForm(this.well, this.ctx);
    this.resized.observe(this.well);
    this.well.addEventListener("mousedown", (e) => {
      // turning the view while writing must not take the focus from the text
      if (viewerCtx(this.ctx).comment.writing && !this.commentForm!.contains(e.composedPath()[0])) {
        e.preventDefault();
      }
    });
    window.addEventListener("keydown", this.commentKey);
  }

  override remove() {
    window.removeEventListener("keydown", this.commentKey);
    this.resized.disconnect();
    super.remove();
  }

  // raw-listener: these keys mean something only while commenting, and a key of the screen would
  // take them from every other part of the page
  private readonly commentKey = (e: KeyboardEvent) => {
    const { comment, toolstack } = viewerCtx(this.ctx);
    const isTyping = e.composedPath().some((on) => on instanceof Element && on.matches(TYPING));
    if (!comment.on || isTyping || (toolstack as { modal_running?: boolean }).modal_running) {
      return;
    }
    if (e.key === "Escape") {
      void runTool(this.ctx, T.COMMENT);
    } else if (e.key === "Enter" && comment.aiming) {
      e.preventDefault();
      // at once, so that the next key is already part of the text
      void runTool(this.ctx, T.COMMENT_VIEW).then(() => this.showCommenting());
    }
  };

  private clickScene(at: { x: number; y: number }) {
    const { state, comment } = viewerCtx(this.ctx);
    if (comment.on) {
      state.writeAbout(at);
      // at once, since a phone shows its keyboard only for a focus given during the touch
      this.showCommenting();
    } else if (state.comments.shown !== 0) {
      void runTool(this.ctx, "scene.read_comment(comment=0)");
    }
  }

  private showCommenting() {
    const { comment } = viewerCtx(this.ctx);
    if (this.stage?.toggleAttribute("data-aiming", comment.on) !== this.commentingShown) {
      this.commentingShown = comment.on;
      // Enter now means the view as a whole, and not the button that was pressed
      let focused = document.activeElement;
      while (focused?.shadowRoot?.activeElement) {
        focused = focused.shadowRoot.activeElement;
      }
      if (comment.on && focused instanceof HTMLElement) {
        focused.blur();
      }
    }
    this.sceneBar?.setCommenting(comment.on);
    this.well.classList.toggle("commenting", comment.on);
    this.commentForm?.show();
    this.followScene();
    const verb = isMobileUI() ? "Tap" : "Click";
    setText(this.hint, comment.aiming ? `${verb} ${AIMING}` : comment.news);
  }

  private followScene() {
    const scene = this.stage?.body?.scene;
    this.commentForm?.follow(scene);
    this.commentMarks?.follow(scene);
  }

  private addTitle(row: Container<CTX>) {
    row.shadow.append(el("style", "", CSS), this.titleText);
  }

  override update() {
    super.update();
    this.stage?.update();
    const { view, settings, state } = viewerCtx(this.ctx);
    this.stage?.setBackdrop(settings.backdrop);

    const version = view.currentVersion;
    const token = version?.token ?? "none";
    if (token !== this.shownToken) {
      this.shownToken = token;
      void this.show(version);
    }
    const title = version ? `${version.title}\n${view.version}/${view.versions.length}` : "";
    if (title !== this.shownTitle) {
      this.shownTitle = title;
      this.titleText.replaceChildren(version?.title ?? "");
      if (version && view.versions.length > 1) {
        this.titleText.append(el("span", "version", `  version ${view.version}`));
      }
      document.title = version ? `${version.title} - Artifacts` : "Artifacts";
    }
    const zoom = view.zoomable ? `${Math.round(view.zoom * 100)}%` : "";
    setText(this.zoomText, zoom);
    setText(this.refusalText, state.lastRefusal);
    this.showCommenting();
  }

  private async show(version: VersionInfo | undefined) {
    this.document?.element.remove();
    this.document?.dispose?.();
    this.document = undefined;
    viewerCtx(this.ctx).state.closeFeed();
    this.sceneBar?.show(undefined);
    if (!version) {
      this.stage?.show(undefined);
      setText(this.factText, "");
      return;
    }
    const onStage = ["image", "model", "scene"].includes(version.kind);
    if (!onStage) {
      this.stage?.show(undefined);
    }
    try {
      const made = await this.make(version);
      // another artifact was opened while this one loaded
      if (this.shownToken !== version.token) {
        (made as { dispose?(): void }).dispose?.();
        return;
      }
      if (onStage) {
        this.stage?.show(made as StageBody);
      } else {
        this.showDocument(made as DocumentView);
      }
    } catch (error) {
      if (this.shownToken === version.token) {
        this.stage?.show(undefined);
        const reason = error instanceof Error ? error.message : String(error);
        this.showDocument(showNotice("This file could not be shown", reason));
      }
    }
  }

  private make(version: VersionInfo): Promise<StageBody | DocumentView> | DocumentView {
    switch (version.kind) {
      case "image":
        return ImageBody.load(version);
      case "model":
        return ModelBody.load(version);
      case "text":
        return showText(version);
      case "markdown":
        return showMarkdown(version, this.ctx);
      case "html":
      case "pdf":
        return showFrame(version);
      case "video":
      case "audio":
        return showMedia(version);
      case "scene":
        return this.playScene(version);
      default:
        return showNotice(
          version.entry,
          "The viewer has no way to show this type of file. Download it to open it in another program."
        );
    }
  }

  private playScene(version: VersionInfo): Promise<SceneBody> {
    const { state, view } = viewerCtx(this.ctx);
    const { id } = view.current!;
    return Promise.resolve(
      new SceneBody(version, state.openFeed(id, version.version), (step, canvas) =>
        state.thumbnails.offer(id, version.version, step, canvas)
      )
    );
  }

  private showDocument(made: DocumentView) {
    this.document = made;
    this.well.append(made.element);
    setText(this.factText, made.status);
  }

  private reportStage() {
    const { view, ...ctx } = viewerCtx(this.ctx);
    const body = this.stage?.body;
    if (!body) {
      return;
    }
    const { scene } = body;
    const before = view.stage;
    view.stage = {
      zoomable     : true,
      turnable     : body.turnBy !== undefined,
      hasActualSize: body.size !== undefined,
      zoom         : this.stage!.zoom,
      step         : scene?.step ?? 0,
      steps        : scene?.steps ?? 0,
      playing      : scene?.playing ?? false,
      live         : scene?.live ?? false,
      cameraFree   : scene?.cameraFree ?? false,
    };
    this.sceneBar?.show(scene);
    viewerCtx(this.ctx).state.arrive();
    this.followScene();
    setText(this.factText, body.describe());
    const changed = Object.entries(view.stage).some(
      ([name, value]) => before[name as keyof typeof before] !== value
    );
    if (changed) {
      (ctx.api ?? viewerCtx(this.ctx).api).notifyChange();
    }
  }

  override copy() {
    return UIBase.createElement(ViewerEditor.define().tagname) as ViewerEditor<CTX>;
  }
}

function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

simple.Editor.register(ViewerEditor);
