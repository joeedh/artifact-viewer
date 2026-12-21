import {
  AreaFlags,
  simple,
  UIBase,
  type DataAPI,
  type DataStruct,
  type IContextBase,
} from "path.ux";

import { viewerCtx } from "../../ops/op_base";
import { applyThemeVariables, bar, BASE_CSS, el, fillWithColumn } from "../parts";
import "./project_tabs";
import type { RampView } from "./ramp_view";
import "./ramp_view";

/** The flags every part of the viewer carries: it has a bar of its own, and cannot be swapped. */
export const PART_FLAGS =
  AreaFlags.NO_HEADER |
  AreaFlags.NO_SWITCHER |
  AreaFlags.NO_HEADER_CONTEXT_MENU |
  AreaFlags.NO_COLLAPSE;

const CSS = `
${BASE_CSS}
.message { flex: none; padding: 14px 16px; background: var(--table); max-width: 60ch; }
.message[hidden] { display: none; }
.message h2 { margin: 0 0 4px; font-size: 1.25em; font-weight: 650; }
.message p { margin: 0; color: var(--ink-dim); }
.message code { user-select: all; color: var(--ink); }
`;

const SEARCH_CSS = `
input { box-sizing: border-box; border: 0 !important; padding: 0 8px !important; outline: none; }
:host(:focus-within) { outline: 2px solid var(--mark); }
`;

/** The library: a search, the projects, and every artifact by how recent it is. */
export class LibraryEditor<CTX extends IContextBase = IContextBase> extends simple.Editor<CTX> {
  static STRUCT = `
viewer.LibraryEditor {
}
`;

  private message: HTMLElement | undefined;
  private shownMessage = "";
  private ramp: RampView<CTX> | undefined;
  // a part that leaves the screen loses its scroll, and the phone's library leaves it often
  private scrolled = 0;

  static define() {
    return {
      tagname    : "artifact-library-x",
      areaname   : "artifact_library",
      uiname     : "Library",
      description: "Every artifact, the most recent first",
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
    fillWithColumn(container, this.getDefault("Table") as string);

    const top = bar(container);
    const search = top.textbox("library.search");
    search.dom.placeholder = "Search";
    search.dom.setAttribute("aria-label", "Search the artifacts");
    search.style.height = `${(this.getDefault("BarHeight") as number) - 12}px`;
    // path.ux draws a border on the field and another on the box round it
    search.shadow.append(el("style", "", SEARCH_CSS));
    search.style.flex = "1 1 0";
    search.style.minWidth = "0";
    search.description =
      "Show only artifacts whose name, title, note, project, session or kind has these words";
    top.check("settings.follow", "Follow newest");

    container.add(UIBase.constructElement("artifact-projects-x", this.ctx));
    container.shadow.append(el("style", "", CSS));
    this.message = el("div", "message");
    this.message.setAttribute("role", "status");
    this.message.hidden = true;
    container.shadow.append(this.message);
    this.ramp = UIBase.constructElement<RampView<CTX>>("artifact-ramp-x", this.ctx);
    this.ramp.addEventListener("scroll", () => (this.scrolled = this.ramp!.scrollTop), {
      passive: true,
    });
    container.add(this.ramp);
  }

  override on_area_active() {
    super.on_area_active();
    const at = this.scrolled;
    requestAnimationFrame(() => {
      if (this.ramp) {
        this.ramp.scrollTop = at;
      }
    });
  }

  override update() {
    super.update();
    this.updateMessage();
  }

  private updateMessage() {
    const { library, state } = viewerCtx(this.ctx);
    let kind = "";
    if (!state.connected && state.everConnected) {
      kind = "lost";
    } else if (library.loaded && library.artifacts.length === 0) {
      kind = "empty";
    } else if (library.loaded && library.shown.length === 0) {
      kind = "unmatched";
    }
    if (!this.message || kind === this.shownMessage) {
      return;
    }
    this.shownMessage = kind;
    this.message.hidden = kind === "";
    this.message.replaceChildren(...messageFor(kind));
  }

  override copy() {
    return UIBase.createElement(LibraryEditor.define().tagname) as LibraryEditor<CTX>;
  }
}

function messageFor(kind: string): HTMLElement[] {
  switch (kind) {
    case "lost":
      return [
        el("h2", "", "The viewer is not running"),
        el(
          "p",
          "",
          "New artifacts will show here once it is started again. This page reconnects by itself."
        ),
      ];
    case "empty": {
      const how = el("p", "", "Push a file from any session, and it opens here: ");
      how.append(el("code", "", "artifact push picture.png"));
      return [el("h2", "", "No artifacts yet"), how];
    }
    case "unmatched":
      return [
        el("h2", "", "Nothing matches"),
        el("p", "", "Change the search, or choose All above."),
      ];
    default:
      return [];
  }
}

simple.Editor.register(LibraryEditor);
