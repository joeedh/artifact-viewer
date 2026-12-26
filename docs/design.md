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

## 3D scenes

- **The bar** under the stage appears only for a scene with steps: Previous, Play, Next, the timeline
  with the step's number and title, and Live. On a phone the timeline has a row of its own.
- **The timeline** has a tick for each step, spaced by how long it plays. An agent's thinking time
  takes none of it.
- **Two things are kept apart:** where the user is in time, and who holds the camera.
  - "Live" goes to the newest step. Scrubbing, playing and stepping leave it.
  - "Agent's camera" shows only once the user has turned, moved or zoomed the view. It glides back to the camera
    of the step on screen.
  - The user's hand always wins. New steps never move a view that the user has taken.
- **Every change moves**, for at least 300 ms, so the user sees what became what. With reduced motion
  the camera cuts and the picture cross-fades.
- **An edit by the agent** is a change like any other. If it touches what is on the screen, the picture moves there. A
  user who looks at an earlier step stays where they are, and a scene that plays goes on playing.
- **Notes** are bubbles in the chrome's field and ink colours, with an arrow to their point. The arrow is dim and
  dashed when something covers the point. They keep still while the view turns, and settle again
  when it rests. Those that find no room become numbers with a list.
- **The legend** stands in the top right corner of the stage, on the same paper as notes, which keep
  off it. It shows each field's name, its colours and the values at both ends.
- **A mesh coloured by values takes no light**, which would change the colours, and only darkens where it turns
  away from the viewer.
- **Hues on the stage are the data's.** `viridis`, `magma` and `coolwarm` keep their order without colour
  vision. The eight colours of `categories` do not all stay apart for everybody, so the legend
  names each one, and later categories share a grey.
- **Pictures for agents** always use the light style and the agent's camera, whatever the user sees. A picture of a comment
  uses the view it was written in, with a ring at its place or an outline round the note it answers.
- **Commenting** is a state of the stage, which "Comment" turns on and off. Everything else goes on working.
  - The pointer is a crosshair, and a hint over the top of the stage says what to click. It is not in the status
    row, which would grow and move the picture under the pointer.
  - A ring marks the place. The form lies beside it, and on a phone across the bottom, or the top where it would cover it.
  - The form keeps what was typed until the server has it, or the user presses "Cancel".
  - Steps that the agent changes or adds wait while the form is open, so the picture stays the one being written about.
  - A text that is brought back after such a change says so, and has no ring.
- **A comment's mark** is a small speech mark in the accent colour with the comment's number, so the user's words
  never look like the agent's notes. Its tail ends at the place, on the step the comment was written on.
  - One about a note stands at the note's corner, and one about the whole view in the bottom left corner of the stage.
  - Marks that would overlap stand side by side. They never move a note.
  - A click shows the text and what became of it. Marks take no clicks while the user is commenting.
- **Comments in Details** are listed newest first, with their step and "Waiting for the agent", "Delivered" or
  "Read", and "changed since" when the agent has changed what was on the screen. A click goes back to the version, step and view of the comment, and shows its text.
- **Keys:** Space plays and pauses, `,` and `.` step, L goes live, C returns to the agent's camera, M comments.

## Behaviour

- **Follow newest** opens each new artifact as it arrives. Opening an older one turns it off, so a
  push never takes away what a person is looking at.
- A new arrival grows into the first row while the others slide down (about 300 ms), when the
  library is scrolled to the top and reduced motion is off. When scrolled, the view stays on what
  was being looked at.
- A small picture is enlarged on the stage by whole steps (up to 4×), drawn with square pixels, so
  a 128 px test render is readable without being blurred.
- The library's cells stay in reading order in the DOM, so a screen reader reads them newest first.
