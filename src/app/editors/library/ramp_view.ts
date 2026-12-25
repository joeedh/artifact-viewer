import { UIBase, type IContextBase } from "path.ux";

import { viewerCtx } from "../../ops/op_base";
import { prefersStillness } from "../../core/shell";
import { addStyle, runTool } from "../parts";
import { RampCellView } from "./ramp_cell";
import { layoutRamp, rowsBetween, type RampRow } from "./ramp_layout";

const PADDING = 10;
const CAPTION = 40;
const GAP = 10;
/** How far past the view rows are still built, so that a scroll does not outrun them. */
const AHEAD = 400;
const ARRIVAL_TIME = 320;

const CSS = `
:host { display: block; position: relative; flex: 1 1 0; min-height: 0; overflow-y: auto;
  overflow-x: hidden; background: var(--table); scrollbar-color: var(--edge) transparent; }
.rows { position: relative; margin: ${PADDING}px; }
.cell { position: absolute; display: block; padding: 0; border: 0; background: none;
  text-align: left; cursor: pointer; border-radius: 3px; }
.picture { display: grid; place-items: center; overflow: hidden; border-radius: 3px;
  background: var(--field); }
.cell:hover .picture { background: var(--hover); }
.cell.open .picture { outline: 3px solid var(--mark); outline-offset: 2px; }
.picture img { width: 100%; height: 100%; object-fit: contain; }
.enlarged img { image-rendering: pixelated; }
.word { color: var(--ink-dim); font-stretch: 78%; }
.excerpt { place-self: stretch; padding: 8px 10px; overflow: hidden; white-space: pre-wrap;
  overflow-wrap: anywhere; font-size: 10px; line-height: 1.35; }
.name, .from { display: block; height: 18px; line-height: 18px; overflow: hidden;
  white-space: nowrap; text-overflow: ellipsis; font-stretch: 80%; }
.name { margin-top: 5px; font-weight: 600; }
.from { display: flex; gap: 8px; height: 16px; line-height: 16px; font-size: 12px;
  color: var(--ink-dim); }
.project { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.project::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 5px;
  border-radius: 2px; background: hsl(var(--hue) var(--hue-fill)); }
.age { flex: none; }
.moving .cell { transition: left 300ms ease, top 300ms ease, width 300ms ease; }
.moving .picture { transition: height 300ms ease; }
.arriving { animation: arrive 300ms ease; transform-origin: 0 0; }
@keyframes arrive { from { transform: scale(0.3); opacity: 0; } }
`;

/**
 * The library's pictures, the most recent first and largest. Only the rows near the view are
 * built, however many artifacts there are.
 */
export class RampView<CTX extends IContextBase = IContextBase> extends UIBase<CTX> {
  private readonly rowsElement = document.createElement("div");
  private readonly cells = new Map<number, RampCellView>();
  private rows: RampRow[] = [];
  private key = "";
  private arrived = -1;
  private openShown = -1;
  private nextAges = 0;
  private movingTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly resized = new ResizeObserver(() => this.refresh());

  static define() {
    return { tagname: "artifact-ramp-x", style: "viewer" };
  }

  constructor() {
    super();
    addStyle(this.shadow, CSS);
    this.rowsElement.className = "rows";
    this.rowsElement.setAttribute("role", "listbox");
    this.rowsElement.setAttribute("aria-label", "Artifacts, the most recent first");
    this.shadow.append(this.rowsElement);
  }

  override init() {
    super.init();
    // raw-listener: a press on a picture runs artifact.open, declared as a family in the UX model
    this.rowsElement.addEventListener("click", (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-artifact-id]");
      if (cell) {
        void runTool(this.ctx, `artifact.open(id=${cell.dataset.artifactId})`);
      }
    });
    this.addEventListener("scroll", () => this.buildVisible(), { passive: true });
    this.resized.observe(this);
  }

  // path.ux would paint the rail's colour over the table's
  override setCSS() {
    super.setCSS(false);
  }

  override remove() {
    this.resized.disconnect();
    super.remove();
  }

  override update() {
    super.update();
    this.refresh();
  }

  /** Scrolls until the open artifact is in view. */
  reveal(uid: number) {
    const index = viewerCtx(this.ctx).library.shown.findIndex((a) => a.uid === uid);
    const row = this.rows.find((r) => r.cells.some((c) => c.index === index));
    if (!row) {
      return;
    }
    const bottom = row.y + row.height + CAPTION + PADDING * 2;
    if (row.y < this.scrollTop) {
      this.scrollTop = row.y;
    } else if (bottom > this.scrollTop + this.clientHeight) {
      this.scrollTop = Math.min(row.y, bottom - this.clientHeight);
    }
  }

  private refresh() {
    const { library, view, state } = viewerCtx(this.ctx);
    const width = this.clientWidth - PADDING * 2;
    if (width <= 0) {
      return;
    }
    const key = `${library.revision} ${width} ${this.clientHeight}`;
    const layoutChanged = key !== this.key;
    if (layoutChanged) {
      const anchor = this.anchor();
      const arrives = state.arrived !== this.arrived && this.key !== "" && !prefersStillness();
      this.key = key;
      this.arrived = state.arrived;
      this.rows = layoutRamp(
        library.shown.map((a) => ratioOf(a.newest)),
        {
          width,
          first  : Math.min(380, Math.max(150, this.clientHeight * 0.45)),
          floor  : 84,
          gap    : GAP,
          caption: CAPTION,
        }
      );
      const last = this.rows.at(-1);
      this.rowsElement.style.height = `${last ? last.y + last.height + CAPTION : 0}px`;
      this.keepInPlace(anchor);
      this.rowsElement.classList.toggle("moving", arrives && this.scrollTop === 0);
      if (arrives) {
        clearTimeout(this.movingTimer);
        this.movingTimer = setTimeout(
          () => this.rowsElement.classList.remove("moving"),
          ARRIVAL_TIME
        );
      }
    }
    const openChanged = view.artifact !== this.openShown;
    if (layoutChanged || openChanged || Date.now() > this.nextAges) {
      this.nextAges = Date.now() + 20_000;
      this.buildVisible();
    }
    if (openChanged) {
      this.openShown = view.artifact;
      this.reveal(view.artifact);
    }
  }

  // the first artifact in view and how far it is down it, when the person has scrolled
  private anchor() {
    const row =
      this.scrollTop > 0 ? this.rows.find((r) => r.y + r.height > this.scrollTop) : undefined;
    const cell = [...this.cells.values()].find(
      (c) => row && c.element.style.top === `${row.y}px` && c.element.style.left === "0px"
    );
    return row && cell ? { uid: cell.artifact.uid, down: row.y - this.scrollTop } : undefined;
  }

  // arrivals above push everything down, so the scroll follows what the person was looking at
  private keepInPlace(anchor: { uid: number; down: number } | undefined) {
    if (!anchor) {
      return;
    }
    const index = viewerCtx(this.ctx).library.shown.findIndex((a) => a.uid === anchor.uid);
    const row = this.rows.find((r) => r.cells.some((c) => c.index === index));
    if (row) {
      this.scrollTop = row.y - anchor.down;
    }
  }

  private buildVisible() {
    const { library, view, state } = viewerCtx(this.ctx);
    const from = this.scrollTop - AHEAD;
    const to = this.scrollTop + this.clientHeight + AHEAD;
    const gone = new Set(this.cells.keys());
    // the cells stay in the order they are seen in, which is the order a screen reader reads
    let next = this.rowsElement.firstElementChild;

    for (const row of rowsBetween(this.rows, from, to, CAPTION)) {
      for (const { index, x, width } of row.cells) {
        const artifact = library.shown[index];
        if (!artifact) {
          continue;
        }
        gone.delete(artifact.uid);
        let cell = this.cells.get(artifact.uid);
        if (!cell) {
          cell = new RampCellView(artifact, state.thumbnails);
          this.cells.set(artifact.uid, cell);
          const arriving = this.rowsElement.classList.contains("moving");
          cell.element.classList.toggle("arriving", arriving && artifact.uid === state.arrived);
        }
        cell.place(x, row.y, width, row.height);
        cell.update(library.projectOf(artifact), artifact.uid === view.artifact);
        if (cell.element !== next) {
          this.rowsElement.insertBefore(cell.element, next);
        }
        next = cell.element.nextElementSibling;
      }
    }
    for (const uid of gone) {
      this.cells.get(uid)!.element.remove();
      this.cells.delete(uid);
    }
  }
}
UIBase.register(RampView);

// a model's thumbnail is square, a scene's is 4 by 3 (scene_body.ts), and a page of text reads best a little taller than wide
function ratioOf(version: { kind: string; width?: number; height?: number }): number {
  if (version.width && version.height) {
    return version.width / version.height;
  }
  return (
    { text: 0.85, markdown: 0.85, html: 1.4, video: 1.6, audio: 1.6, scene: 4 / 3 }[version.kind] ??
    1
  );
}
