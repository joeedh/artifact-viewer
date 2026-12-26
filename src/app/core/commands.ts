import { HotKey, Menu, simple, type Container, type KeyMap, type MenuTemplate } from "path.ux";

import { ToolPaths as T } from "./toolpaths";

/** One group of the main menu: its title and its rows. */
export interface CommandGroup {
  readonly name: string;
  readonly rows: MenuTemplate;
}

// a label after a bar replaces the tool's own name, and the text after :: is the hotkey shown

/** The main menu, in the order the menu bar shows it. */
export const COMMAND_GROUPS: readonly CommandGroup[] = [
  {
    name: "Artifact",
    rows: [T.DOWNLOAD, T.OPEN_IN_BROWSER, T.SHOW_IN_FOLDER, T.COPY_NAME],
  },
  {
    name: "Go",
    rows: [
      T.NEWEST,
      T.NEWER,
      T.OLDER,
      Menu.SEP,
      `${T.EARLIER_VERSION}|Earlier version`,
      `${T.LATER_VERSION}|Later version`,
      Menu.SEP,
      T.ALL_PROJECTS,
    ],
  },
  {
    name: "Scene",
    rows: [
      `${T.PLAY}|Play or pause`,
      `${T.STEP_BACK}|Previous step`,
      `${T.STEP_ON}|Next step`,
      T.LIVE,
      Menu.SEP,
      T.AGENT_CAMERA,
      Menu.SEP,
      T.COMMENT,
    ],
  },
  {
    name: "View",
    rows: [
      `${T.ZOOM_IN}|Zoom in`,
      `${T.ZOOM_OUT}|Zoom out`,
      T.FIT,
      T.ACTUAL_SIZE,
      Menu.SEP,
      T.TAILSCALE_QR,
    ],
  },
];

/** Registers the main menu with the simple framework. */
export function registerMainMenu() {
  simple.Editor.registerAppMenu((_ctx, container) => {
    for (const group of COMMAND_GROUPS) {
      (container as Container).menu(group.name, [...group.rows]);
    }
  });
}

/** The keys, which work over every part of the window. */
export function addScreenKeys(keymap: KeyMap | undefined) {
  const keys: [ConstructorParameters<typeof HotKey>[0], string][] = [
    ["Left", T.NEWER],
    ["Right", T.OLDER],
    ["Home", T.NEWEST],
    ["[", T.EARLIER_VERSION],
    ["]", T.LATER_VERSION],
    ["F", T.FIT],
    ["Key1", T.ACTUAL_SIZE],
    ["=", T.ZOOM_IN],
    ["-", T.ZOOM_OUT],
    ["Space", T.PLAY],
    [",", T.STEP_BACK],
    [".", T.STEP_ON],
    ["L", T.LIVE],
    ["C", T.AGENT_CAMERA],
    ["M", T.COMMENT],
  ];
  for (const [key, path] of keys) {
    keymap?.add(new HotKey(key, [], path));
  }
  // the simple screen binds Ctrl+Z to undo, and the viewer changes nothing that could be undone.
  // Not splice or filter, which build a KeyMap through a constructor that takes a list, nor
  // push, which takes one key
  const kept = [...(keymap ?? [])].filter((key) => !UNDO_KEYS.includes(String(key.action)));
  if (keymap) {
    keymap.length = 0;
    kept.forEach((key) => keymap.add(key));
  }
}

const UNDO_KEYS = ["app.undo()", "app.redo()"];
