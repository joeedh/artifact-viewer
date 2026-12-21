import { setRefusalReporter } from "path.ux";

import { chooseMobile, prefersDark } from "./core/shell";
import { registerMainMenu } from "./core/commands";
import { ViewerState } from "./core/appstate";
import { ICONS, loadIconSheet } from "./core/icons";
import { makeTheme } from "./core/theme";
import { storeOrNone } from "./model/settings";

/** Starts the viewer. Called once by each host page. */
export function start(): ViewerState {
  const mobile = chooseMobile();
  if (!mobile) {
    registerMainMenu();
  }
  const theme = makeTheme(prefersDark(), mobile);
  const state = new ViewerState(storeOrNone(() => window.localStorage));
  setRefusalReporter((refusal) => state.showRefusal(refusal.reason));
  state.start({
    registerSaveOpenOps: false,
    mobile,
    fixedLayout: mobile,
    theme,
    icons    : ICONS,
    iconsheet: loadIconSheet(theme.viewer.Ink),
  });
  state.connect();
  guardFramesDuringDrags();
  return state;
}

// a pushed page's frame swallows the pointer, so a drag that crosses it would stop; while a
// button is held on the viewer's own page, frames take no pointer (app.css)
function guardFramesDuringDrags() {
  const body = document.body;
  // raw-listener: marks the page while any press of its own is held, which no tool can see
  window.addEventListener("pointerdown", () => (body.dataset.dragging = ""), { capture: true });
  for (const type of ["pointerup", "pointercancel"]) {
    // raw-listener: ends the mark from the pointerdown listener above
    window.addEventListener(type, () => delete body.dataset.dragging, { capture: true });
  }
}
