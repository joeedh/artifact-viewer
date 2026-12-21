import { reportIfRefused, type Container, type ContextLike, type UIBase } from "path.ux";

// what the editors share: their colours as CSS variables, plain elements, and running a
// command

const VARIABLES = {
  "--table"      : "Table",
  "--rail"       : "Rail",
  "--field"      : "Field",
  "--hover"      : "Hover",
  "--edge"       : "Edge",
  "--stage"      : "Stage",
  "--ink"        : "Ink",
  "--ink-dim"    : "InkDim",
  "--mark"       : "Mark",
  "--ink-on-mark": "InkOnMark",
  "--font"       : "Font",
  "--hue-fill"   : "HueFill",
} as const;

const SIZES = {
  "--font-size" : "FontSize",
  "--bar-height": "BarHeight",
  "--row-height": "RowHeight",
} as const;

/** Puts the theme's viewer colours and sizes on `widget` as CSS variables, for all inside it. */
export function applyThemeVariables(widget: UIBase) {
  for (const [name, key] of Object.entries(VARIABLES)) {
    widget.style.setProperty(name, String(widget.getDefault(key)));
  }
  for (const [name, key] of Object.entries(SIZES)) {
    widget.style.setProperty(name, `${String(widget.getDefault(key))}px`);
  }
}

/** The rules every part's own style sheet starts with. */
export const BASE_CSS = `
:host { box-sizing: border-box; font: 450 var(--font-size)/1.4 var(--font); color: var(--ink); }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--mark); outline-offset: 1px; }
`;

/** Makes an element holding `text`, which is never read as markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className !== "") {
    made.className = className;
  }
  if (text !== undefined) {
    made.textContent = text;
  }
  return made;
}

export function addStyle(root: ShadowRoot | HTMLElement, css: string) {
  root.appendChild(el("style", "", BASE_CSS + css));
}

type ToolApi = { execTool(ctx: unknown, path: string): Promise<unknown> | undefined };

/** Runs the command `path`, showing the reason when it is refused. */
export async function runTool(ctx: unknown, path: string) {
  try {
    await (ctx as { api: ToolApi }).api.execTool(ctx, path);
  } catch (error) {
    if (!reportIfRefused(error, ctx as ContextLike)) {
      throw error;
    }
  }
}

/** Fills an editor's area with a column: bars of their own height, and one part that takes the rest. */
export function fillWithColumn(container: Container<any>, background: string) {
  container.noMarginsOrPadding();
  container.background = background;
  Object.assign(container.style, {
    display      : "flex",
    flexDirection: "column",
    alignItems   : "stretch",
    width        : "100%",
    height       : "100%",
    boxSizing    : "border-box",
    overflow     : "hidden",
  });
}

/** A row of controls across an editor. */
export function bar(parent: Container<any>): Container<any> {
  const row = parent.row();
  row.noMarginsOrPadding();
  Object.assign(row.style, {
    flex      : "none",
    width     : "100%",
    minHeight : "var(--bar-height)",
    alignItems: "center",
    gap       : "4px",
    padding   : "0 8px",
    boxSizing : "border-box",
    background: "var(--rail)",
  });
  // path.ux adds a button's padding to its height, unless the box is measured at its border
  row.shadow.append(el("style", "", "button-x { box-sizing: border-box; flex: none; }"));
  return row;
}
