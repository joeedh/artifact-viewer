# Design

The viewer's look and layout, and why. The colours and sizes are in `src/app/core/theme.ts`.

## Idea

- A light table: pictures laid out by how recent they are, under cool, quiet chrome, around a
  neutral grey stage. Nothing in the chrome carries a hue, so nothing tints how a render's colours
  are judged.
- The one bold element is the **recency ramp**. The newest artifact has the library's first row to
  itself, and the rows shrink down the page to a floor. Size tells age at a glance, with no dates
  to read.

## Colour

- Light: table `#dce3e6`, rail `#c8d2d7`, field `#f1f5f6`, ink `#14242b`, mark `#0b5c70`.
- Dark: table `#1f2a2e`, rail `#172023`, field `#2c3a40`, ink `#dfe8eb`, mark `#7cc7dc`.
- Stage: `#858585` light, `#4c4c4c` dark: grey with no hue. The backdrop can be black, white or a
  checkerboard instead.
- Each project gets a hue, used only for a small square beside its name. Hues are given in the
  order the projects first pushed, a golden angle apart, so a project keeps its hue and new ones
  land far from the old.
- The theme follows the system's light or dark setting.

## Type

- Archivo, a variable grotesque with a width axis, bundled locally (`@fontsource-variable/archivo`).
  Captions and titles use its condensed widths (`font-stretch` 78–86%) to fit long render names.
- One family throughout. Sentence case, no capitals for labels, no eyebrows, no arrows.

## Layout

- **Desktop:** library left (34%), viewer centre, details right. The borders drag.
- **Phone** (`?mobile=1`, or a coarse pointer): the library alone. An artifact opens over it, and
  the browser's Back returns. Details are a bottom sheet. Controls are 44 px.
- The library: a search, "Follow newest", project tabs (hidden with only one project), then the
  ramp. Each picture is captioned with its title, its project's hue and name, and its age.
- The viewer: Newer, Older, the title, Fit, Actual size, backdrop; then the stage or the document;
  then a status line with the zoom, the picture's size or the model's triangle count, and the
  reason the last command was refused.
- The details: title, note, project, session, name, time, size, versions, files and the file
  commands.

## Behaviour

- **Follow newest** opens each new artifact as it arrives. Opening an older one turns it off, so a
  push never takes away what a person is looking at.
- A new arrival grows into the first row while the others slide down (about 300 ms), when the
  library is scrolled to the top and reduced motion is off. When scrolled, the view stays on what
  was being looked at.
- A small picture is enlarged on the stage by whole steps (up to 4×), drawn with square pixels, so
  a 128 px test render is readable without being blurred.
- The library's cells stay in reading order in the DOM, so a screen reader reads them newest first.
