# UX model feedback

Problems met while using path.ux's UX model (`path.ux/uxadapter`, `scripts/uxmodel`) to describe
and check the artifact viewer. Each entry says what happened, where, and what the viewer did
about it. The viewer's model is in `src/app/uxmodel/`, and its test in
`tests/app/uxmodel.test.ts`.

## Setup

- **The adapter needs its own path mapping when path.ux is used from source.** `path.ux` maps to
  `scripts/pathux.ts`, but `path.ux/uxadapter` and `path.ux/uxadapter/input_tap` do not follow
  from the `path.ux/*` wildcard, which points at the repo root rather than `scripts/`.
  - Workaround: two extra entries in `tsconfig.json` `paths`.
- **Nothing says which tests to copy.** The working pattern (reader page, `readApp`, `schemaFromJSON`,
  `rulesFor`, `check`, `measuredSizes`) had to be pieced together from paint's
  `paint/uxmodel/*` and `playwright/paint/uxmodel_run.ts`, which are written for paint's
  Playwright setup.
  - A short "add the UX model to an app" guide, with the smallest test, would save most of this.
- **The checker is reached by deep imports** (`scripts/uxmodel/check`, `json`, `machine`,
  `mockapps/house_rules`, `uxadapter/sizes`). `path.ux/uxadapter` exports the reader side but not
  the checker or `measuredSizes`.
- **`houseRules` lives under `mockapps/`**, which reads as test data, though every app is meant to
  run it.

## Declarations

- **Every library tool must be sorted by hand.** The viewer runs none of path.ux's graph, node view,
  curve, number slider, list box or rich text tools, yet each needs a `toolSorts` row saying
  "library only". That is 33 rows of boilerplate copied from paint, and it breaks whenever path.ux
  registers a new tool.
  - Suggestion: the adapter could treat a tool registered by path.ux and never named by the app
    as library-only by default, and ask only about the app's own tools.
- **A family must match once per member in every driven state.** This rules out:
  - a virtualized list, which builds only the members near the view. The viewer's library builds
    rows lazily. The model passes only because the test's store is small enough for every
    member to be built;
  - a list that is shown only above some size. The details' version list appears only for
    artifacts with two or more versions, so it had to be declared `undescribed` instead of as a
    family, and its command lost its route in the model.
  - Suggestion: let a family say when it is drawn (a predicate, as presence conditions do), and
    let a virtualized family declare that it builds a window of its members.
- **A single raw button has no form.** The library's "All" tab runs a command from a click listener.
  A family needs a list, and a surface needs a machine, so the only place for it was
  `undescribed`, which drops its route to `library.all_projects()` from the model.
- **A drag that is a modal tool reads as an invisible command.** `view.drag` is started by a press
  on the stage. Naming it as the command of the machine's press row made
  `house.every-command-is-visible` fail, since a drag has no menu or button. Paint avoids this by
  naming no command on its pan rows and sorting the tool as a gesture, which the viewer copied.
  The model then no longer knows which tool the drag runs.
- **The adapter reads only the desktop shell.** The phone shell (`?mobile=1`) is not read, so its
  buttons and its two commands (`phone.back`, `phone.details`) can only be declared as raw
  handlers with a note. Nothing checks the phone's targets, which is where target size matters most.
- **List members keyed by number.** Datapath list keys are numbers in practice, so the viewer gives
  each artifact and project a numeric `uid` beside its string id (`project/session/name`). Keying
  by the string id would have put `/` inside datapaths.

## Checker results

- **`house.min-target` and `house.controls-follow-commands` stay unverified for menu rows**, since a
  snapshot is taken with the menus closed. Paint has the same results.
- **A family's command is answered for the family, not per member**, so each member's
  `controls-follow-commands` is unverified.
- **The simple framework's screen binds Ctrl+Z and Ctrl+Shift+Z to `app.undo` and `app.redo`**
  (`scripts/simple/app.ts` `SimpleScreen`), even in an app with nothing to undo. The checker
  rightly reported both as commands with no visible route. The viewer removes the two keys
  (`src/app/core/commands.ts` `addScreenKeys`).
  - Suggestion: a start argument to leave them out.

## path.ux problems found along the way (not the UX model)

- **`KeyMap` extends `Array` but breaks its methods.** `splice` and `filter` build a new `KeyMap`
  through the species constructor, which takes a list of keys rather than a length, and throws.
  `push` is overridden to take one key, so `push(...keys)` silently drops all but the first. See
  `docs/debugging.md`.
- **A hidden widget is never updated.** Setting `hidden` on a `UIBase` stops its `update()`, so a
  widget that hides itself when it has nothing to show can never show itself again.
- **`setCSS` paints the theme's background over a widget's own.** A widget that wants another
  colour must override `setCSS` and call `super.setCSS(false)`.
- **The rich text editor shows its toolbar until its first update**, even with `no-toolbar` set.
  The viewer hides it with a style rule.
- **Text drawn on canvases does not redraw when a web font arrives.** The menu bar and the drop-down
  box drew in the fallback font. The viewer waits for Archivo before starting.
- **The check box's mark is white**, drawn on a light box in a light theme. The viewer draws its own
  tile into the icon sheet, as paint does.
- **The text box draws a border on its host and another on its input.**
- **The drop-down's glyph is placed for a fixed padding** and spills out of a tall box on a phone
  unless the box itself carries the field's background and border.
- **Buttons, submenu titles and tooltips set `innerHTML`.** The viewer passes no pushed text to them.
- **Tool buttons follow `canRun` by default** (`Container.toolButtonsFollowCanRun`). This is good, but
  hard to find. The viewer first wrote its own version before finding it.
