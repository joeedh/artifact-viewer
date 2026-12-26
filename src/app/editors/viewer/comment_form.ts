import { isMobileUI } from "path.ux";

import { MAX_COMMENT_TEXT } from "../../../shared/scene_comment";
import { ToolPaths as T } from "../../core/toolpaths";
import type { Draft } from "../../model/commenting";
import { viewerCtx } from "../../ops/op_base";
import type { SceneControls } from "../../scene/controls";
import { el, runTool } from "../parts";
import { placeBeside } from "./comment_place";

export const COMMENT_CSS = `
.hint { position: absolute; top: 10px; left: 10px; right: 10px; width: fit-content; box-sizing: border-box;
  margin: 0 auto; padding: 5px 10px; text-align: center; color: var(--ink); background: var(--field);
  border: 1px solid var(--edge); border-radius: 4px; pointer-events: none; }
.hint:empty { display: none; }
.comment { position: absolute; z-index: 1; display: flex; flex-direction: column; gap: 8px; width: 300px;
  max-width: 100%; padding: 10px 12px 12px; background: var(--field); border: 1px solid var(--edge);
  border-radius: 5px; box-shadow: 0 6px 18px rgba(10, 25, 32, 0.28); }
.comment.phone { left: 0; right: 0; bottom: 0; width: auto; border-width: 1px 0 0; border-radius: 0; }
.comment.phone.top { top: 0; bottom: auto; border-width: 0 0 1px; }
.comment.phone textarea { height: 4.2em; }
.comment[hidden], .spot[hidden] { display: none; }
.comment .about { overflow: hidden; font-weight: 650; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.comment textarea { width: 100%; height: 5.6em; resize: none; padding: 6px 8px; font: inherit;
  color: var(--ink); background: var(--hover); border: 1px solid var(--edge); border-radius: 4px; }
.comment textarea:read-only { color: var(--ink-dim); }
.comment .foot { display: flex; align-items: center; gap: 6px; }
.comment .state { flex: 1 1 0; min-width: 0; color: var(--ink-dim); line-height: 1.3; }
.comment .state.problem { color: var(--ink); font-weight: 600; }
.comment button { flex: none; height: var(--row-height); padding: 0 12px; border-radius: 4px;
  border: 1px solid var(--edge); background: var(--field); cursor: pointer; }
.comment button:hover { background: var(--hover); }
.comment button.send { border-color: var(--mark); background: var(--mark); color: var(--ink-on-mark); }
.comment button:disabled { border-color: var(--edge); background: var(--rail); color: var(--ink-dim);
  cursor: default; }
.spot { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
  border: 3px solid var(--mark); box-shadow: 0 0 0 1.5px var(--field), inset 0 0 0 1.5px var(--field);
  pointer-events: none; }
`;

/** The form for a comment on a scene, and a ring at the place it is about. It lies over the stage. */
export class CommentForm {
  private readonly form = el("form", "comment");
  private readonly about = el("div", "about");
  private readonly text = el("textarea");
  private readonly state = el("div", "state");
  private readonly cancel = el("button", "", "Cancel");
  private readonly submit = el("button", "send", "Send");
  private readonly spot = el("div", "spot");
  private shown: Draft | undefined;

  constructor(
    private readonly room: HTMLElement,
    private readonly ctx: unknown
  ) {
    const { form, text, cancel, submit } = this;
    form.classList.toggle("phone", isMobileUI());
    form.hidden = this.spot.hidden = true;
    form.setAttribute("aria-label", "Comment");
    text.setAttribute("aria-label", "Comment");
    text.placeholder = "What should the agent know?";
    text.maxLength = MAX_COMMENT_TEXT;
    this.state.setAttribute("role", "status");
    cancel.type = "button";
    cancel.title = "Throw the comment away. Escape keeps it for later.";
    submit.title = "Ctrl+Enter";
    const foot = el("div", "foot");
    foot.append(this.state, cancel, submit);
    form.append(this.about, text, foot);
    room.append(this.spot, form);

    text.addEventListener("input", () => {
      viewerCtx(ctx).state.commenting.setText(text.value);
      this.show();
    });
    form.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.stopPropagation();
        void runTool(ctx, T.COMMENT);
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void runTool(ctx, T.SEND_COMMENT);
      }
    });
    // raw-listener: these run tools, which the UX model names as handled here
    cancel.addEventListener("click", () => void runTool(ctx, T.DROP_COMMENT));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void runTool(ctx, T.SEND_COMMENT);
    });
  }

  contains(target: EventTarget | undefined): boolean {
    return target instanceof Node && this.form.contains(target);
  }

  /** Shows the draft as it is now, or hides the form where there is none. */
  show() {
    const { commenting, connected, view } = viewerCtx(this.ctx).state;
    const { draft } = commenting;
    const isNew = draft !== this.shown;
    this.shown = draft;
    this.form.hidden = draft === undefined;
    if (!draft) {
      this.spot.hidden = true;
      return;
    }
    const version = draft.version === view.version ? "" : ` of version ${draft.version}`;
    const about = `${draft.words}, step ${draft.step}${version}`;
    this.about.textContent = about;
    this.about.title = about;
    if (this.text.value !== draft.text) {
      this.text.value = draft.text;
    }
    this.text.readOnly = draft.sending !== undefined;
    this.submit.disabled = !commenting.canSend;
    this.submit.textContent = draft.sending ? "Sending" : "Send";
    const said = !connected
      ? draft.sending
        ? "The viewer is not reachable. This is sent as soon as it is back."
        : "The viewer is not reachable. You can go on writing."
      : (draft.problem ??
        (this.isPast(draft) ? "The agent has changed the scene since you began this. " : "") +
          (commenting.listening
            ? "The agent is listening."
            : "No agent is listening. The comment is kept until one is."));
    if (this.state.textContent !== said) {
      this.state.textContent = said;
    }
    this.state.classList.toggle("problem", !connected || draft.problem !== undefined);
    if (isNew) {
      this.place(draft);
      this.text.focus({ preventScroll: true });
    }
  }

  /** Puts the ring where the place is in `scene` now. */
  follow(scene: SceneControls | undefined) {
    const { shown } = this;
    const at = shown?.subject.at;
    const view = viewerCtx(this.ctx).view;
    const isIt =
      scene?.step === shown?.step &&
      scene?.revision === shown?.revision &&
      view.version === shown?.version;
    const here = at && isIt ? scene?.whereIs(at) : undefined;
    this.spot.hidden = here === undefined;
    if (here) {
      this.spot.style.left = `${here.x}px`;
      this.spot.style.top = `${here.y}px`;
    }
  }

  /** Keeps the form in the stage after a change of size. */
  resize() {
    if (this.shown) {
      this.place(this.shown);
    }
  }

  /** Whether the scene on the stage has been edited since the draft was begun. */
  private isPast({ version, revision }: Draft): boolean {
    const { scene, view } = viewerCtx(this.ctx).state;
    return scene !== undefined && view.version === version && scene.revision !== revision;
  }

  private place({ box, view }: Draft) {
    const { clientWidth: width, clientHeight: height } = this.room;
    if (isMobileUI()) {
      const covered = height - this.form.offsetHeight;
      this.form.classList.toggle("top", box !== undefined && box.y + box.height > covered);
      return;
    }
    const isSameSize = view.size[0] === width && view.size[1] === height;
    const { offsetWidth, offsetHeight } = this.form;
    const form = { width: offsetWidth, height: offsetHeight };
    const { left, top } = placeBeside(isSameSize ? box : undefined, form, { width, height });
    Object.assign(this.form.style, { left: `${left}px`, top: `${top}px` });
  }
}
