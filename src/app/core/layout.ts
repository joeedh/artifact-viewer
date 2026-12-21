import type { Screen, ScreenArea } from "path.ux";

import { DetailsEditor } from "../editors/details/details_editor";
import { LibraryEditor } from "../editors/library/library_editor";
import { ViewerEditor } from "../editors/viewer/viewer_editor";

/** The library's share of the window's width, and the viewer's share of what is left. */
const LIBRARY_WIDTH = 0.34;
const VIEWER_WIDTH = 0.7;

/** The library on the left, the viewer in the middle and the details on the right. */
export function buildDesktopLayout(screen: Screen) {
  const library = screen.sareas.find((sarea) => sarea.area instanceof LibraryEditor);
  if (!library) {
    throw new Error("the layout needs a screen that holds the library");
  }
  // splitArea copies the whole area, so each new area arrives holding a library as well
  const viewer: ScreenArea = screen.splitArea(library, LIBRARY_WIDTH, false);
  viewer.switchEditor(ViewerEditor, { deleteExisting: true });
  const details: ScreenArea = screen.splitArea(viewer, VIEWER_WIDTH, false);
  details.switchEditor(DetailsEditor, { deleteExisting: true });

  screen.solveAreaConstraints();
  screen.completeSetCSS();
  screen.completeUpdate();
}
