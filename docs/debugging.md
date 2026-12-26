# Debugging guide

Running notes on how to diagnose problems in this project. Add an entry whenever a bug
took real effort to find, or when you learn a diagnostic technique worth reusing.

## Entry format

- **Symptom:** what you saw
- **Cause:** what was actually wrong
- **Fix:** what changed (commit hash if useful)
- **How to spot it next time:** the check, log, or tool that reveals it

## Entries

### Page never starts after editing the screen keymap

- **Symptom:** the app page stayed blank; tests waiting for `C.library.loaded` timed out.
- **Cause:** path.ux's `KeyMap` extends `Array`. `splice` and `filter` build a new `KeyMap`
  through the species constructor, `new KeyMap(1)`, which tries to iterate the number and throws.
- **Fix:** copy the keys out with spread, set `length = 0`, and add each back with `add`.
- **How to spot it next time:** a `TypeError: ... is not iterable` on page load. The UX model
  test now prints page errors when the page fails to start.

### Arrow keys stop working after a keymap edit

- **Symptom:** the refused Left arrow said why, but Right never moved to an older artifact.
- **Cause:** `KeyMap.push` is overridden to take one key, so `push(...keys)` kept only the first.
- **Fix:** add the keys one at a time with `keymap.add`.
- **How to spot it next time:** `[...C.screen.keymap].map((k) => k.action)` in the console.

### The project tabs never appear

- **Symptom:** with three projects, the row of tabs stayed hidden.
- **Cause:** the tabs widget set its own `hidden` when there was one project. A hidden path.ux
  widget gets no `update()`, so it never saw the projects arrive.
- **Fix:** hide it with `style.display` instead.
- **How to spot it next time:** a widget that hides itself and never comes back.

### The library is the wrong colour

- **Symptom:** the ramp showed the rail's colour, not the table's.
- **Cause:** `UIBase.setCSS` paints the theme's `background-color` on the element, over its CSS.
- **Fix:** override `setCSS` and call `super.setCSS(false)`.

### Menu text in the wrong font

- **Symptom:** the menu bar and the drop-down drew in a fallback font, the rest in Archivo.
- **Cause:** path.ux draws them on canvases before the web font loads, and a canvas does not
  redraw when it arrives.
- **Fix:** `src/app/main.ts` waits for `document.fonts.load` before starting.

### New arrivals are last for a screen reader and for tests

- **Symptom:** a test reading the first cell got an old artifact after a push.
- **Cause:** cells were appended when made, so a new arrival went to the end of the DOM even
  though it was drawn first.
- **Fix:** `RampView.buildVisible` moves each cell into reading order.

### Library rows shrink to slivers

- **Symptom:** far down the library, rows fell to about half the floor height.
- **Cause:** each row's target was capped by the row above, so a row that filled the width short
  of its target lowered every row after it.
- **Fix:** targets come from the row's index alone; near the floor a row may be a little taller
  than the one above, and a wide last picture moves to the next row when that keeps the row
  closer to its target. `tests/app/model.test.ts` checks it.

### A scene's material setting does nothing on glTF lines or points

- **Symptom:** `materials: { "m/Mark": ... }` changed the triangles that use the material, and not the lines.
- **Cause:** `GLTFLoader` makes a new `LineBasicMaterial` or `PointsMaterial` for them, and leaves it out of
  `parser.associations`.
- **Fix:** `model_load.ts` finds the material through the mesh's `meshes` and `primitives` numbers in the file.
- **How to spot it next time:** test each kind of primitive alone. A test that counted the pixels of a decal and a line together
  passed, since the decal had nearly all of them.

### The page crashes when a test minimises its window

- **Symptom:** with a scene open, in Playwright's Chromium 153, the page dies a second or two after its window is minimised:
  `Target.targetCrashed`, error code -2147483645. An agent's shot then fails with "The page that was asked was closed."
- **Cause:** not known. That code is a failed check inside Chromium. It still happens without the notes' canvas, and without
  the WebGL canvas. A page with no artifact open does not crash.
- **Where it does not happen:** Electron 45 (Chrome 156) and Chrome 159, so there is no fix in the viewer.
- **How to spot it next time:** try the same thing in Electron or an installed Chrome before looking for the bug here.
- Playwright's own pages report `document.hidden` as false even when minimised, so they never show this. Start Chromium
  yourself and use a bare DevTools socket. An address on its command line may never load; use `Page.navigate`.

### A mesh vanishes or changes after another one is dropped from memory

- **Symptom:** with a very low memory limit, going back to an earlier step of a scene did not give the same picture.
- **Cause:** `BufferGeometry.dispose()` frees every array the geometry holds, also those it shares with other geometries.
  Deleting a buffer takes it out of the vertex array object that is bound at the time, and three.js does not notice.
- **Fix:** `freeUnshared` in `scene/shape.ts` disposes a geometry with only the arrays that are its own.
- **How to spot it next time:** set `MOST_BYTES` in `scene/assets.ts` to 10 and run the scene page tests.

### Scrollbars are grey whatever the theme

- **Symptom:** a grey band under the project tabs, and another down the library's right side, though the
  parts set `scrollbar-color` or `scrollbar-width` on `:host`.
- **Cause:** path.ux puts a rule for `*` on the page with the theme's `scrollbars`, grey unless set. A rule from outside
  a shadow root wins over the `:host` rule inside it, however weak its selector is.
- **Fix:** set `scrollbars` in `src/app/core/theme.ts`.
- **How to spot it next time:** `getComputedStyle(element).scrollbarColor` in the console.
