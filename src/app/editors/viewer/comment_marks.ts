import { isMobileUI } from "path.ux";

import type { SceneComment } from "../../../shared/scene_comment";
import { ago } from "../../model/time";
import { viewerCtx } from "../../ops/op_base";
import type { Point } from "../../scene/camera";
import type { SceneControls } from "../../scene/controls";
import { el, runTool } from "../parts";
import { placeBeside } from "./comment_place";

/** A mark's size, and where the tip of its tail is in it. */
const MARK = { width: 28, height: 27, tip: { x: 6, y: 26 } };
/** How high a mark's body is, without its tail. */
const BODY = 20;
/** Between marks that would lie on each other, and between a mark and the edge of the stage. */
const GAP = 3;
const EDGE = 10;

export const MARKS_CSS = `
.mark { position: absolute; left: 0; top: 0; width: ${MARK.width}px; height: ${MARK.height}px; padding: 0; border: 0;
  background: none; cursor: pointer; }
.mark svg { position: absolute; inset: 0; overflow: visible; fill: var(--mark); stroke: var(--field);
  stroke-width: 1.5; stroke-linejoin: round; }
.mark span { position: absolute; inset: 0 0 auto; line-height: ${BODY}px; text-align: center; font-size: 12px;
  font-weight: 650; font-variant-numeric: tabular-nums; color: var(--ink-on-mark); }
.mark[aria-expanded="true"] svg { stroke: var(--ink); stroke-width: 2.5; }
.mark.phone::after { content: ""; position: absolute; inset: -9px; }
.commenting .mark { pointer-events: none; }
.mark[hidden], .said[hidden] { display: none; }
.said { position: absolute; z-index: 1; width: 280px; max-width: 100%; padding: 8px 12px 10px;
  background: var(--field); border: 1px solid var(--edge); border-radius: 5px;
  box-shadow: 0 6px 18px rgba(10, 25, 32, 0.28); }
.said.phone { left: 0; right: 0; bottom: 0; width: auto; border-width: 1px 0 0; border-radius: 0; }
.said.phone.top { top: 0; bottom: auto; border-width: 0 0 1px; }
.said .head { display: flex; align-items: center; justify-content: space-between; font-weight: 650; }
.said .head button { width: var(--row-height); height: var(--row-height); margin-right: -8px; padding: 0;
  border: 0; border-radius: 4px; background: none; font-size: 1.3em; line-height: 1; cursor: pointer; }
.said .head button:hover { background: var(--hover); }
.said .words { max-height: 11.2em; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere;
  scrollbar-color: var(--edge) transparent; }
.said .fate { margin-top: 6px; color: var(--ink-dim); }
`;

const SHAPE = `<svg viewBox="0 0 ${MARK.width} ${MARK.height}" aria-hidden="true"><path d="M5 1h18a4 4 0 0 1 4 4v11a4 4 0 0 1-4 4H13l-7 6v-6H5a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4z"/></svg>`;

/** The person's comments on the step on screen, as speech marks over the stage, and the text of one. */
export class CommentMarks {
  private readonly marks = new Map<number, HTMLButtonElement>();
  private readonly card = el("section", "said");
  private readonly heading = el("span");
  private readonly words = el("div", "words");
  private readonly fate = el("div", "fate");

  constructor(
    private readonly room: HTMLElement,
    private readonly ctx: unknown,
    /** Takes a turn of the wheel over a mark, which is not meant for the mark. */
    private readonly onwheel: (e: WheelEvent) => void
  ) {
    const { card } = this;
    card.hidden = true;
    card.classList.toggle("phone", isMobileUI());
    card.setAttribute("aria-label", "Your comment");
    const close = el("button", "", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    const head = el("div", "head");
    head.append(this.heading, close);
    card.append(head, this.words, this.fate);
    room.append(card);
    // raw-listener: it runs a tool, which the UX model names as handled here
    close.addEventListener("click", () => this.read(0));
    card.addEventListener("keydown", this.key);
  }

  /** Shows the comments on what `scene` shows now, each at its place. */
  follow(scene: SceneControls | undefined) {
    const { comments, commenting, view } = viewerCtx(this.ctx).state;
    const id = view.current?.id;
    const here = scene?.holds(id ?? "", view.version, 1)
      ? comments
          .on(id)
          .filter(({ version, step }) => version === view.version && step === scene.step)
      : [];
    const placed: Point[] = [];
    const seen = new Set<number>();
    for (const comment of here) {
      const tip = this.tipOf(comment, scene!);
      const isInside =
        tip &&
        tip.x >= 0 &&
        tip.y >= 0 &&
        tip.x <= this.room.clientWidth &&
        tip.y <= this.room.clientHeight;
      if (isInside) {
        const at = { x: tip.x - MARK.tip.x, y: tip.y - MARK.tip.y };
        for (const other of placed) {
          const isOver =
            Math.abs(at.x - other.x) < MARK.width && Math.abs(at.y - other.y) < MARK.height;
          at.x = isOver ? other.x + MARK.width + GAP : at.x;
        }
        placed.push(at);
        seen.add(comment.number);
        this.markOf(comment).style.transform = `translate(${at.x}px, ${at.y}px)`;
      }
    }
    for (const [number, mark] of this.marks) {
      if (!seen.has(number)) {
        mark.remove();
        this.marks.delete(number);
      }
      mark.setAttribute("aria-expanded", String(number === comments.shown));
    }
    const shown = commenting.on ? undefined : here.find(({ number }) => number === comments.shown);
    this.show(shown, shown && placed[[...seen].indexOf(shown.number)]);
  }

  // on the place, at the corner of the note, or in the corner of the stage for the whole view
  private tipOf({ at, note }: SceneComment, scene: SceneControls): Point | undefined {
    if (at) {
      return scene.whereIs(at);
    }
    const box = note === undefined ? undefined : scene.noteAt(note);
    return box
      ? { x: box.x + box.width - MARK.tip.x, y: box.y + GAP }
      : { x: EDGE + MARK.tip.x, y: this.room.clientHeight - EDGE };
  }

  private markOf({ number, text }: SceneComment): HTMLButtonElement {
    const known = this.marks.get(number);
    if (known) {
      return known;
    }
    const mark = el("button", "mark");
    mark.type = "button";
    mark.classList.toggle("phone", isMobileUI());
    mark.dataset.mark = String(number);
    mark.title = text;
    mark.setAttribute("aria-label", `Comment ${number}: ${text}`);
    mark.innerHTML = SHAPE;
    mark.append(el("span", "", String(number)));
    // raw-listener: it runs a tool, which the UX model names as handled here
    mark.addEventListener("click", () => {
      this.read(viewerCtx(this.ctx).state.comments.shown === number ? 0 : number);
    });
    mark.addEventListener("keydown", this.key);
    mark.addEventListener("wheel", (e) => this.onwheel(e), { passive: false });
    this.marks.set(number, mark);
    this.card.before(mark);
    return mark;
  }

  private readonly key = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !this.card.hidden) {
      e.stopPropagation();
      this.read(0);
    }
  };

  private read(number: number) {
    void runTool(this.ctx, `scene.read_comment(comment=${number})`).then(() =>
      this.follow(viewerCtx(this.ctx).state.scene)
    );
  }

  private show(comment: SceneComment | undefined, mark: Point | undefined) {
    const { card, room } = this;
    card.hidden = comment === undefined;
    if (!comment) {
      return;
    }
    const { comments } = viewerCtx(this.ctx).state;
    setText(this.heading, `Comment ${comment.number}`);
    setText(this.words, comment.text);
    const changed = comment.changed ? ". The scene has changed since." : "";
    setText(this.fate, `${comments.fateOf(comment)}, ${ago(comment.time)}${changed}`);
    const box = mark && { ...mark, width: MARK.width, height: MARK.height };
    const size = { width: room.clientWidth, height: room.clientHeight };
    if (isMobileUI()) {
      const isCovered = box !== undefined && box.y + box.height > size.height - card.offsetHeight;
      card.classList.toggle("top", isCovered);
      return;
    }
    const { left, top } = placeBeside(
      box,
      { width: card.offsetWidth, height: card.offsetHeight },
      size
    );
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  }
}

function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}
