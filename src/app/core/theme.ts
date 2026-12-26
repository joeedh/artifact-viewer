import { BoxBorder, CSSFont } from "path.ux";

// the viewer's look is a light table: cool, quiet chrome round a neutral stage. docs/design.md
// gives the reason for each choice

const FONT = '"Archivo", "Segoe UI", system-ui, sans-serif';

/** The colours everything else is made from. */
interface Palette {
  /** The surface the library's pictures lie on. */
  table: string;
  /** Bars and the details, a step away from the table. */
  rail: string;
  /** Buttons and fields, the lightest surface. */
  field: string;
  hover: string;
  pressed: string;
  edge: string;
  /** Between the window's parts. */
  gap: string;
  /** The neutral grey behind a picture. It has no hue, so it tints no judgement of colour. */
  stage: string;
  ink: string;
  inkDim: string;
  /** What is open, and the keyboard's focus. */
  mark: string;
  inkOnMark: string;
}

const LIGHT: Palette = {
  table    : "#dce3e6",
  rail     : "#c8d2d7",
  field    : "#f1f5f6",
  hover    : "#ffffff",
  pressed  : "#a9b8bf",
  edge     : "#9dadb4",
  gap      : "#b3c0c6",
  stage    : "#858585",
  ink      : "#14242b",
  inkDim   : "#465a64",
  mark     : "#0b5c70",
  inkOnMark: "#f4f9fa",
};

const DARK: Palette = {
  table    : "#1f2a2e",
  rail     : "#172023",
  field    : "#2c3a40",
  hover    : "#3a4b52",
  pressed  : "#12191c",
  edge     : "#465961",
  gap      : "#0f1618",
  stage    : "#4c4c4c",
  ink      : "#dfe8eb",
  inkDim   : "#9db0b8",
  mark     : "#7cc7dc",
  inkOnMark: "#0c2027",
};

/** How a picture for an agent is drawn, whatever the person's own theme is. */
export const SHOT_STYLE = {
  stage : LIGHT.stage,
  field : LIGHT.field,
  ink   : LIGHT.ink,
  inkDim: LIGHT.inkDim,
  edge  : LIGHT.edge,
  mark  : LIGHT.mark,
  font  : FONT,
};

/** path.ux's theme for the viewer. The phone's controls are a finger tall. */
export function makeTheme(dark: boolean, mobile = false) {
  const p = dark ? DARK : LIGHT;
  const size = mobile ? 16 : 13;
  const font = (color: string, weight = "450") => new CSSFont({ font: FONT, size, weight, color });
  const body = font(p.ink);
  const dim = font(p.inkDim);
  const height = mobile ? 44 : 26;
  const radius = 4;
  const border = (color: string) => new BoxBorder({ color, radius, style: "solid", width: 1 });
  const none = new BoxBorder({ color: "transparent", radius: 0, style: "none", width: 0 });
  const state = (background: string, text = body) => ({
    DefaultText       : text,
    "background-color": background,
    border            : border(p.edge),
    "border-color"    : p.edge,
    "border-radius"   : radius,
    "border-style"    : "solid",
    "border-width"    : 1,
  });

  return {
    base: {
      AreaHeaderBG        : p.rail,
      BoxDepressed        : p.pressed,
      BoxHighlight        : p.hover,
      DefaultText         : body,
      LabelText           : body,
      TitleText           : font(p.ink, "650"),
      "background-color"  : p.rail,
      "border-color"      : p.edge,
      "border-radius"     : radius,
      "focus-border-width": 2,
      oneAxisPadding      : 2,
      padding             : 1,
    },
    button: {
      ...state(p.field),
      height,
      width              : height,
      margin             : 2,
      "margin-left"      : 2,
      "margin-right"     : 2,
      padding            : mobile ? 12 : 8,
      highlight          : state(p.hover),
      pressed            : state(p.pressed),
      "highlight-pressed": state(p.pressed),
      disabled           : state(p.rail, dim),
    },
    checkbox: { "background-color": p.field, height: mobile ? 28 : 18, width: mobile ? 28 : 18 },
    // the box is a field like the others, with the sign for "more" inside it
    dropbox: {
      ...state(p.field),
      dropTextBG: "transparent",
      GlyphColor: p.inkDim,
      height,
      width: 32,
    },
    label       : { LabelText: body },
    menu: {
      MenuBG          : p.field,
      MenuBorder      : `1px solid ${p.edge}`,
      MenuHighlight   : p.rail,
      MenuTextDisabled: p.inkDim,
      MenuSeparator: {
        width             : "100%",
        height            : 1,
        padding           : 0,
        margin            : 0,
        border            : "none",
        "background-color": p.edge,
      },
      "box-shadow"    : "0px 6px 18px rgba(10, 25, 32, 0.28)",
      MenuSpacing     : 4,
      MenuText        : body,
      HotkeyText      : dim,
      HotkeyTextColor : p.inkDim,
      "padding-top"   : 4,
      "padding-left"  : 0,
      "padding-right" : 0,
      "padding-bottom": 4,
      item            : menuItem(none, height),
      "highlight-item": menuItem(none, height),
    },
    notification: {
      ...state(p.field),
      MessageColor: p.ink,
      WarningColor: p.ink,
      ErrorColor  : p.ink,
    },
    panel: {
      TitleBackground   : p.rail,
      TitleBorder       : p.edge,
      TitleText         : font(p.ink, "650"),
      "background-color": p.rail,
      "border-color"    : p.edge,
      "border-radius"   : radius,
      "border-style"    : "solid",
      "border-width"    : 0,
      "margin-left"     : 0,
    },
    propLabels  : { font: body },
    // the gap between the window's parts is drawn as a step in value, not as a line
    screenborder: { "border-inner": p.gap, "border-outer": p.gap, "border-width": mobile ? 0 : 2 },
    richtext: {
      DefaultText          : new CSSFont({ font: FONT, size: 16, weight: "430", color: p.ink }),
      "background-color"   : p.field,
      "readonly-background": p.field,
      "link-color"         : p.mark,
      "quote-border-color" : p.edge,
      "quote-text-color"   : p.inkDim,
      "marker-color"       : p.inkDim,
      "heading-font"       : new CSSFont({ font: FONT, size: 16, weight: "680", color: p.ink }),
      "code-font": new CSSFont({
        font : '"Cascadia Mono", Consolas, ui-monospace, monospace',
        size : 14,
        color: p.ink,
      }),
      "code-background"    : p.rail,
      "hr-color"           : p.edge,
      "opaque-background"  : p.rail,
    },
    // path.ux puts these on every element, over what a part's own `:host` says
    scrollbars  : { color: "transparent", color2: p.edge, border: "none" },
    strip: {
      "background-color": "transparent",
      "border-color"    : "transparent",
      "border-radius"   : radius,
      "border-width"    : 0,
      margin            : 2,
    },
    textbox     : { ...state(p.field), height },
    tooltip: {
      ...state(p.field),
      ToolTipText : body,
      padding     : 6,
      TouchText   : body,
      touchPadding: 10,
    },
    // the viewer's own parts, which read these as CSS variables (editors/parts.ts)
    viewer: {
      Table             : p.table,
      Rail              : p.rail,
      Field             : p.field,
      Hover             : p.hover,
      Edge              : p.edge,
      Stage             : p.stage,
      Ink               : p.ink,
      InkDim            : p.inkDim,
      Mark              : p.mark,
      InkOnMark         : p.inkOnMark,
      Font              : FONT,
      FontSize          : size,
      BarHeight         : mobile ? 56 : 38,
      RowHeight         : mobile ? 44 : 28,
      // a project's own hue is drawn at this strength
      HueFill           : dark ? "58% 62%" : "55% 42%",
      "background-color": p.rail,
    },
  };
}

function menuItem(border: BoxBorder, height: number) {
  const inset = Math.max(4, Math.round((height - 18) / 2));
  return {
    "padding-right" : 16,
    "padding-left"  : 16,
    "padding-top"   : inset,
    "padding-bottom": inset,
    border,
  };
}
