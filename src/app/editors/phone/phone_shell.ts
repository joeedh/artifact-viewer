import { AreaFlags, type ScreenArea } from "path.ux";

import type { ViewerState } from "../../core/appstate";
import { el } from "../parts";
import { DetailsEditor } from "../details/details_editor";
import { LibraryEditor } from "../library/library_editor";
import { ViewerEditor } from "../viewer/viewer_editor";

// the library exports the area, and reaches its sheet only through it
type SheetArea = ScreenArea & { sheet: NonNullable<ScreenArea["sheet"]> };

const SHEET_SHARE = 0.62;
const HEAD_HEIGHT = 48;

/**
 * The phone's shell: one part on the screen at a time, the library or an artifact over it, with
 * the details in a sheet. The browser's Back goes from an artifact to the library.
 */
export class PhoneShell {
  viewerOpen = false;
  private readonly area: ScreenArea;
  private sheet: SheetArea | undefined;

  constructor(private readonly state: ViewerState) {
    this.area = state.screen!.sareas[0];
    // raw-listener: the browser's Back is no input path.ux has
    window.addEventListener("popstate", () => this.leaveViewer());
  }

  /** Shows the viewer, with `hash` as the artifact's address. */
  showViewer(hash: string) {
    if (this.viewerOpen) {
      history.replaceState(null, "", hash);
      return;
    }
    this.viewerOpen = true;
    // the entry underneath is the library's, even when the page was opened at an artifact
    history.replaceState(null, "", location.pathname + location.search);
    history.pushState(null, "", hash);
    this.area.switchEditor(ViewerEditor);
  }

  back() {
    history.back();
  }

  toggleDetails() {
    this.sheet ??= this.makeSheet();
    const { sheet } = this.sheet;
    if (sheet.shown) {
      sheet.hide();
    } else {
      sheet.show();
    }
  }

  hideDetails() {
    if (this.sheet?.sheet.shown) {
      this.sheet.sheet.hide();
    }
  }

  private leaveViewer() {
    this.hideDetails();
    if (this.viewerOpen) {
      this.viewerOpen = false;
      this.state.commenting.stop();
      this.area.switchEditor(LibraryEditor);
      this.state.api.notifyChange();
    }
  }

  private makeSheet(): SheetArea {
    const screen = this.state.screen!;
    const area = screen.popupArea(DetailsEditor, {
      sheet: {
        height     : Math.round(screen.size[1] * SHEET_SHARE),
        bottomInset: 0,
        headHeight : HEAD_HEIGHT,
      },
      flag : AreaFlags.NO_HEADER,
    }) as unknown as SheetArea;
    const row = area.sheet.head.row();
    row.noMarginsOrPadding();
    Object.assign(row.style, {
      width         : "100%",
      height        : "100%",
      alignItems    : "center",
      justifyContent: "space-between",
      padding       : "0 8px 0 16px",
      boxSizing     : "border-box",
    });
    row.label("Details");
    row.shadow.append(el("style", "", "button-x { box-sizing: border-box; }"));
    row.button("Close", () => area.sheet.hide());
    area.sheet.hide();
    return area;
  }
}
