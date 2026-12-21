import { UIBase, type IContextBase } from "path.ux";

import type { ViewerState } from "../../core/appstate";
import { addStyle, applyThemeVariables, el } from "../parts";
import { qrPath, withoutKey } from "./qr_path";

const SVG = "http://www.w3.org/2000/svg";
const SIDE = 248;
const WIDTH = SIDE + 48;
const HEIGHT = 440;

const CSS = `
:host { display: block; width: ${WIDTH}px; padding: 20px 24px 4px; }
h2 { margin: 0 0 14px; font-size: 1.2em; font-weight: 650; }
svg { display: block; width: ${SIDE}px; height: ${SIDE}px; border-radius: 6px; }
.address { margin: 12px 0 4px; font-weight: 650; overflow-wrap: anywhere; user-select: text; }
.dim { margin: 0; color: var(--ink-dim); }
`;

function qrImage(text: string): SVGSVGElement {
  const { size, d } = qrPath(text);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code of the viewer's Tailscale address");
  // dark on white whatever the theme, since some scanners read no inverted code
  const back = document.createElementNS(SVG, "rect");
  back.setAttribute("width", String(size));
  back.setAttribute("height", String(size));
  back.setAttribute("fill", "#fff");
  const modules = document.createElementNS(SVG, "path");
  modules.setAttribute("d", d);
  modules.setAttribute("fill", "#000");
  svg.append(back, modules);
  return svg;
}

/** The code, the address it holds without its key, and what scanning it gives away. */
export class ConnectCard<CTX extends IContextBase = IContextBase> extends UIBase<CTX> {
  static define() {
    return { tagname: "artifact-connect-x", style: "viewer" };
  }

  constructor() {
    super();
    addStyle(this.shadow, CSS);
  }

  override setCSS() {
    super.setCSS(false);
    // a popup hangs from the page's body, outside every editor that would pass these down
    applyThemeVariables(this);
  }

  show(url: string) {
    this.shadow.querySelectorAll(":not(style)").forEach((node) => node.remove());
    this.shadow.append(
      el("h2", "", "Open on another device"),
      qrImage(url),
      el("p", "address", withoutKey(url)),
      el(
        "p",
        "dim",
        "Scan it with a device on your tailnet. The code holds the viewer's key, so anyone who scans it can open the viewer."
      )
    );
  }
}
UIBase.register(ConnectCard);

/**
 * Pops up a QR code of `url` in the middle of the window, for another device's camera. A press
 * outside, Escape or Close takes it down.
 */
export function showConnectPopup(state: ViewerState, url: string) {
  const screen = state.screen!;
  const x = Math.max(0, (window.innerWidth - WIDTH) / 2);
  const y = Math.max(0, (window.innerHeight - HEIGHT) / 2);
  const popup = screen.popup(screen, x, y, "click");
  popup.dataset.connect = "";
  const card = UIBase.constructElement<ConnectCard>("artifact-connect-x", screen.ctx);
  card.show(url);
  popup.add(card);
  const row = popup.row();
  Object.assign(row.style, { justifyContent: "flex-end", padding: "8px 24px 20px" });
  // path.ux adds a button's padding to its height, unless the box is measured at its border
  row.shadow.append(el("style", "", "button-x { box-sizing: border-box; }"));
  row.button("Close", () => popup.end());
  return popup;
}
