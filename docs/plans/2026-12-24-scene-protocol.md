# 3D scenes an agent can narrate

Status: **all six stages are built, 2026-12-25.** The pressure test's results are at the end, and
what changed while building is after them.

## What it is

- A way for an agent to show the user something in 3D, step by step: load models, move the camera,
  change materials and mesh data, color a mesh by values, and pin notes with arrows to points on it.
- The steps are kept. The user can play them back, or scrub through them, at any time.
- The agent can take screenshots of any step, to check its own work.

## The idea

- **A scene is a JSON document. A step is a patch to it. The history is the list of patches.**
- The state at step N is patches 1 to N, folded in order. It holds only overrides on the loaded files,
  so removing a key brings back what the file says.
- The picture between two steps depends only on the two states, the files and a fraction. Play, scrub, live
  transitions and screenshots all use that one function, and nothing needs undo code.
- Steps are data. There is no script or shader in one; HTML artifacts already cover that.

## A step

As an agent writes it for the CLI:

```json
{
  "title" : "The teeth overlap here",
  "models": { "gears": { "file": "gears.glb" } },
  "nodes": {
    "gears/gear_2" : { "material": { "color": "#dd3333" } },
    "gears/housing": { "material": { "opacity": 0.15 } }
  },
  "camera": { "frame": "gears/gear_2", "from": "front-left", "margin": 1.3 },
  "notes": {
    "overlap": {
      "at"  : { "node": "gears/gear_2", "point": [1.2, 0, 0.4] },
      "text": "0.4 mm overlap"
    }
  },
  "render": { "exposure": 1.2 },
  "ms"    : 800
}
```

- Wherever a step takes an asset, the CLI accepts `{ "file": "gears.glb" }`. It uploads the file, with the files it
  names, and sends `{ "asset": "<digest>/gears.glb" }`. The server never reads a path.
- Every field is optional. `title`, `ms` and `hold` describe the step and are not part of the state.
- Merging follows JSON Merge Patch (RFC 7396): objects merge, `null` removes, anything else replaces.
  - **Replaced whole:** `camera`, a note's `at`, a model, a node's `data`, each field, and `colorBy`. Merged, a
    `position` camera laid over a `frame` camera would leave both, and a new `colorBy` would keep the old range.
  - Names come from files, so the fold uses objects without a prototype.
- The server refuses, and names the field that is wrong:
  - an unknown field, a number that is not finite, or an `ms` out of range;
  - a camera whose `position` is its `target`;
  - a step over 256 KB, or one that takes the log over 64 MB.
- The server does not fold the log, so a page finds what depends on earlier steps or on a file: a new note with no
  `at`, or an address that matches nothing. These are **problems**, listed in the answer to a shot or `inspect`.

### Models

- `{ asset, up? }`. `up` defaults as for a pushed model: Z for STL, else Y.
- `{ mesh: { positions, indices, normals?, uvs?, colors? }, up? }`: a mesh from arrays, with no model file. Its `up` defaults
  to the scene's own.
  - This is the safe way to send per-element values: the order is the agent's own. An exporter may split or reorder
    vertices, and arrays made for the original mesh then no longer fit.
- A model's id is 1 to 64 of `a-z 0-9 _ -`.
- Arrays are NumPy `.npy` files, which state their own type and shape. All float and integer types up to 64 bits are taken
  and converted, in C or Fortran order. Big-endian files are refused.

### Addresses

- `<model>` for a whole model, `<model>/<name>` for a node, and `<model>/<name>` under `materials` for a material.
- The name is the one in the file. three.js changes node names as it loads a glTF, so the loader takes them from
  `parser.associations`.
- `/`, `#`, `:` and `%` in a name are written `%2F`, `%23`, `%3A` and `%25`. That leaves these for the viewer's own marks:
  - `#2`, `#3` for a name used again, in file order.
  - `:0`, `:1` for the primitives of a node that has several.
  - `#1` alone, such as `gears/#1`, for the first with no name.
- `inspect` lists the addresses, so an agent need not guess.

### Nodes

- `visible`, `position`, `rotation`, `scale`. Each replaces the file's value.
  - `rotation` is `[x, y, z]` in degrees, applied in XYZ order, or a quaternion `[x, y, z, w]`. It blends as a quaternion, so
    350° to 10° goes the short way.
- `material`: `color`, `opacity`, `metalness`, `roughness`, `emissive`, `wireframe`, `map`, `unlit`, `overlay`. It applies to every
  mesh under the node.
- `data`: `positions`, `normals`, `colors`, `uvs`, `indices`.
- `fields` and `colorBy`, below.
- `data`, `fields` and a note's `vertex` need one mesh. On a node with several primitives, address one of them.
- glTF nodes can share materials and geometry, so either is copied before the first change to it.

### Materials and overlays

- **materials**: the same fields as a node's `material`, for every mesh in the model that uses that material.
- The order of strength: the file, then `materials`, then `material` on a node, the nearest node winning.
- `unlit` draws the plain color, with no light and no tone mapping, for reading a color against a legend.
- **`overlay`**: `true`, or a layer from 1 to 3, on a material in the scene. `true` means 1. The model's file is not touched.

```json
"materials": { "bracket/Decal": { "overlay": true }, "bracket/WeldLine": { "overlay": 2, "color": "#ffcc00" } }
```

- For decals, highlighted patches and lines that lie exactly on a surface, which would otherwise flicker against it.
- An overlay is drawn a little nearer the camera in depth only, so it does not move on screen. A higher layer wins.
- Filled triangles use `polygonOffset`, with a negative factor and units times the layer.
- Lines, points, `wireframe` and wide lines use a vertex shader change instead: depth is worked out as if the point were
  0.2 % nearer the camera, times the layer. WebGL's offset skips lines and points, and is too weak for wide lines.
- Layers do not use `renderOrder`, which made an overlay behind glass draw over the glass.
- `near` and `far` are fitted to the scene's bounds for each picture, since depth precision depends on them.
- **Limits:** a surface in front by less than the offset can let an overlay show through, more so at high layers and far
  away. Lines and points thin out when seen at less than about 10°.

### Fields: values on vertices, corners, faces and edges

```json
"nodes": {
  "bracket": {
    "fields": {
      "stress": { "on": "vertex", "values": { "file": "stress.npy" } },
      "quality": { "on": "face", "values": { "file": "quality.npy" } },
      "seam": { "on": "edge", "values": { "file": "seam.npy" }, "edges": { "file": "edges.npy" } }
    },
    "colorBy": { "field": "quality", "map": "viridis", "range": [0, 1] }
  }
}
```

- `on` says what the values belong to. Values are single numbers.
  - `vertex`: one for each vertex.
  - `corner`: three for each triangle, in the order of the indices.
  - `face`: one for each triangle; or one for each polygon, with `faceOf` giving each triangle's polygon.
  - `edge`: one for each row of `edges`, an array of vertex pairs.
- glTF holds values on vertices alone. `{ "attribute": "_STRESS" }` as a field reads one that the file carries.
- **Numbering** is always that of the mesh as given, before the viewer splits anything. STL and OBJ files load with three
  vertices of their own for each triangle, and `inspect` gives the counts.
- When `positions` or `indices` change, the counts are checked again. A field that no longer fits is a problem, and the
  mesh takes its plain color.
- **colorBy**: `{ field, map, range?, width? }`, or a list of one surface field and one edge field.
  - `map` is `viridis`, `magma`, `coolwarm`, `gray`, `categories`, or a list of colors. NaN is grey.
  - `range` defaults to the least and greatest value, found once when the field loads, leaving out NaN.
  - The color is looked up for each pixel, so changing `map` or `range` uploads nothing.
  - `categories` works on faces and edges only. On vertices, a pixel between categories 0 and 3 would show 1.
  - Corner and face fields draw a copy of the mesh with its vertices split. Smooth normals are worked out first, so the
    shading does not change.
  - An edge field draws lines over the surface, `width` pixels wide (default 2), as an overlay.
- A legend shows each map in use with its range and field name, on screen and in screenshots.

### Camera

- `{ frame, from?, margin? }`: `frame` is a node address, a list of them, or `"all"`.
- `{ position, target, fov? }`, in scene coordinates.
- `from` names the side the camera stands on, or gives `[yaw, pitch]` in degrees.
  - `front`, `back`, `left`, `right`, `top`, `bottom`, or a join such as `front-left-top`.
  - `right` is +X. `front` is +Z in a Y-up scene and -Y in a Z-up one. Yaw 0 is the front, yaw 90 the right, pitch 90 the top.
  - Without `from`, the fold copies the last camera's direction. It works out the direction of a `position` camera from its
    two points, so the fold needs no geometry.
- A framed camera is kept in the log as written, and resolved when drawn, so it fits a phone and a wide window alike.
- Until a step sets a camera, it is `{ frame: "all", from: "front-right-top" }`.
- One scene has one up axis, `y` unless `scene new --up z`. Scene coordinates are in that frame and in the files' own
  units. Nothing is scaled to a unit sphere.

### Notes and render settings

- **notes**: `{ at, text }`. Text is plain, at most 280 characters. `at` is one of:
  - `{ node, point }`, in the node's own coordinates. For a whole model, those are the coordinates of its file.
  - `{ node, vertex }`.
  - `{ node }`: the middle of the node's bounds. On screen that is the same place as the point of the surface in front of
    it, so nothing has to look for that point.
  - `{ point }`, in scene coordinates.
- **render**: `exposure`, `background`, `environment` (its strength), `key` (the key light's direction and strength).

## Time

- A step is `ms` of transition (default 700, from 300 to 5,000) and then `hold`.
- `hold` defaults to the time it takes to read the step's title and new notes, at least 1.5 s.
- The timeline is made of these, not of wall-clock times, so an agent's minutes of thought take no time.
- In a transition:
  - The camera moves as target, yaw, pitch and distance, so the horizon stays level. Yaw takes the shorter way and
    distance changes by ratio.
  - Numbers and colors blend. Where one side has no override, the world supplies the file's own value.
  - Positions blend when the count is unchanged and at most 500,000 vertices are drawn, counted after any split. Normals
    are worked out once for each end and blended too, since working them out each frame is far too slow.
  - Values and range blend when the field's name, `on` and count stay the same. Categories, and all else, cut.
  - A thing that appears does so at the start, and one that goes leaves at the end. Notes fade.
- With reduced motion set, the camera cuts and the picture cross-fades.

## Who controls the view

Two independent things, and neither changes the other:

| State               | Leaves it                    | Returns to it                        |
| ------------------- | ---------------------------- | ------------------------------------ |
| **Live** (timeline) | scrubbing, playing, stepping | "Live", or playback reaching the end |
| **Agent's camera**  | orbit, pan, zoom, "Fit"      | "Agent's camera"                     |

- The user's hand always wins. With the camera freed, new steps still change colors, meshes and notes, but do
  not move the view.
- **"Agent's camera"** glides to the camera of the step on screen, not of the newest one. It shows only while
  the camera is free. The camera stays free, over new steps and scrubbing, until it is pressed or another
  artifact is opened.
- **"Live"** goes to the newest step and leaves a freed camera free.
- A scene opens still, live and at its newest step. Play from there starts at the first step.
- Steps that arrive while live are played in order. While behind, holds are skipped. With more than five waiting, or when
  a hidden page becomes visible, it goes to the newest in one transition.
- `StageView` already keeps the user's pan and zoom as an offset over the drawing, and a turn.
  - Freeing the camera freezes its **resolved** target, yaw, pitch and distance under that offset. Kept as a `frame`, it
    would move when a step moves the framed node.
  - Returning eases the offset to nothing and the frozen camera to the agent's.
  - `StageView` calls `fit()` itself on opening and resizing. Only the user's "Fit" command frees the camera.

## Notes on screen

- A bubble with a line and arrowhead to its point. The point follows the node.
- `arrange(notes, view, lettering)` is a pure function of a step's end. It tries eight directions round each point, at four
  distances, and takes the best place. Bubbles never overlap. In a transition, bubbles glide from one step's places to the next's.
- While the user orbits, bubbles keep their places. They are laid out again, and glide, when the view comes to rest.
- A point behind something has a dimmed arrow. This is a ray cast once the camera rests, one note a frame, as each takes
  up to 65 ms on a million triangles.
- When bubbles cannot fit, or there are more than 20, the rest shrink to numbered dots with their texts in a list. The list
  is at the bottom, or at the top if it hides fewer points there.
- The screen and a screenshot are painted by the same code on a 2D canvas. A list that only screen readers get has the
  same texts.
- A note whose point is outside the view is not drawn.

## Screenshots and inspect

- Only a page can draw, so the server passes the question to one and passes the answer back.
- `ask { ref, name, version, what: "shot" | "inspect", step?, width?, height?, notes? }`.
  - `step` defaults to the newest, and the size to 1280 by 800, at most 4,096 a side.
  - The camera is always the agent's. The background is `render.background`, else the stage's grey.
- The hub handles an `ask` **outside** its one-at-a-time queue. The socket is paused while a queued message is
  handled, so its pongs would go unread and the ping check would drop the agent.
- Whom it asks: visible Electron and desktop pages first, then hidden ones, then phones. After 10 s it asks the next, and
  it gives up at 45 s. With no page it answers `no-viewer` at once, and the CLI says to ask the user to open one.
- A picture travels as `answer { ..., bytes }` and then binary frames, on both hops, at most 64 MB. A 4K PNG in base64 can
  be larger than the 16 MB frame limit, which closes the socket.
- A shot never changes what the user sees. In one task the page resizes its renderer, draws the asked state,
  copies the picture, and puts back the size and the state. It does not use a render target, because three.js
  leaves out tone mapping there.
- A page that does not have the scene open loads it off screen for the shot.
- It must work with the window minimised or covered, so it does not wait on `requestAnimationFrame`.
- The answer to a shot lists each note as `shown`, `behind` or `off-screen`, and the problems. The agent can then correct
  itself without judging it from pixels.
- `inspect` answers addresses, bounds, vertex and triangle counts, attributes and materials.

## Protocol

New messages on `/ws`. `PROTOCOL_VERSION` stays 1.

- Agent to server:
  - `scene-new { ref, name, title?, note?, up? }` -> `scene { ref, id, version }`. An existing scene gets a new version.
  - `scene-asset { ref, name, version, files, entry }`, then bytes as for a push -> `asset { ref, asset }`.
  - `scene-step { ref, name, version, step, expect? }` -> `stepped { ref, index }`.
    - `expect` is the index the agent believes comes next. If that step is stored already and is the same, the answer is
      its index, so a resend after a lost reply is harmless. If it differs, the step is refused.
  - `ask` -> `answer`.
- An agent names a scene as it does a push, by `name` with the `project` and `session` from its `hello` or the message.
- Every message names a version, so a second `scene-new` cannot take over the first agent's steps.
- A name holds either scenes or pushed files. A push onto a scene's name is refused, and so is the reverse.
- Page to server:
  - `scene-open { id, version, from }`, sent again after each reconnect. The answer is `scene-log { id, version, from, steps, total }` in
    parts of at most 1 MB, and then `scene-step { id, version, index, step }` for each new one.
  - `once: true` in a `scene-open` asks for the log alone, and leaves the page following the scene it has open.
  - A page drops what is not for the scene it has open, and asks again from its last index when one is missing.
  - `hello` gains `shell: "electron" | "desktop" | "phone"`, and `visible { visible }` follows each change.
- `ask` goes to one page, with an id the server made. Only that page's answer to it is accepted.
- **Older servers** refuse an unknown message with no `ref`, and `ViewerClient` waits forever. The client takes an error with no
  `ref` as the answer to its oldest request, and every request gets a time limit. The server repeats `ref` from now on.

## Store

- A scene is an artifact version of a new kind, `scene`. Its folder holds:
  - `artifact.json`, written once, as for any version.
  - `steps.jsonl`: `{ time, step }`, one a line, only ever appended to.
  - `assets.jsonl`: `{ digest, files }`, one a line. The list of files is rebuilt from it at start, so that
    `resolveFile` finds assets after a restart.
  - `files/<digest>/...`, served at `/a/<token>/...` as other files are.
- An asset's name is `<digest>/<entry>`: 32 hex digits of a digest of its files, then the file that opens first. It is also
  its path under `/a/<token>/`. `Incoming`'s digest leaves the entry out, which the name puts back.
- Appends to one scene are queued. When one fails, the file is cut back to its last good byte. The same is done at start. A
  partial line left in place would join the next step and spoil both.
- At start the store counts steps and lists assets, and reads only the last line for the scene's time.
- A new step makes the scene the most recent in the Library, announced at most once a second.
- A thumbnail is drawn 5 s after the last step and replaces the one before. `saveThumb` keeps only the first, so scenes have
  their own path. The address gains the step number, since thumbnails are cached forever.
- Steps go over the socket and not over `/a/`, whose answers are cached forever too.
- Limits: 5,000 steps, 64 MB of log and 4 GB of assets a scene.

## Drawing

- `src/app/scene/`:
  - `state.ts` (the fold), `camera.ts`, `addresses.ts`, `player.ts` (the timeline's clock), `notes.ts`: pure, with no
    three.js scene or DOM.
  - `look.ts`: a **look** is a state whose gaps the world has filled with the files' values. It mixes two.
  - `world.ts` works out the look of a state, and applies a look to a three.js scene, changing only what differs.
  - `model.ts` is one loaded file with its parts under their addresses.
  - `surface.ts` makes the shader changes, for color lookup and depth. `material.clone()` drops them, so every copy goes
    through it.
  - `assets.ts` loads and keeps assets, dropping the least recently used over 512 MB, but never one that the state on
    screen uses. Dropped ones load again when scrubbed to; until then the last picture stays.
  - `anchors.ts` finds a note's point and what covers it, `note_paint.ts` draws notes, and `note_layer.ts` keeps those on
    the screen.
  - `scene_body.ts` is a `StageBody`. `studio.ts` answers asks, with `shot.ts` and `inspect.ts`.
- `src/app/editors/viewer/scene_bar.ts` and `timeline.ts` are the bar under the stage.
- The step's types are in `src/shared/scene.ts` and its checker in `src/shared/scene_check.ts`, for the server and the CLI.
- `ModelScene` stays as it is for pushed models. Its file loading moves to `stage/model_load.ts`, which both use.
- Every command is a ToolOp with its `canRun` and UX model availability: play, step back, step forward, live, agent's
  camera, and a modal scrub. Left and Right already move between artifacts, so steps use other keys.

## CLI

```sh
artifact scene new gear-fix --title "Gear overlap"   # prints gear-fix@1
artifact scene step gear-fix@1 < steps.jsonl         # one step a line
artifact scene shot gear-fix@1 -o shot.png           # prints the notes and problems as JSON
artifact scene inspect gear-fix@1
```

- The version is required, so a command cannot land in a newer telling by mistake.
- An MCP server that returns pictures directly can wrap the same client later.

## Stages

1. `shared/scene.ts`, the store, the messages and the CLI's `new` and `step`.
2. The world, camera, materials with overlays, live following, the timeline, and "Agent's camera".
3. Notes, `shot` and `inspect`.
4. Mesh data and blending, meshes from arrays, fields, `colorBy` and the legend.
5. `docs/protocol.md`, `docs/design.md`, and a skill that teaches agents to narrate.
6. The user's side: click a point or reply to a note, and the agent reads it with `artifact scene listen`. Planned on its
   own once the rest is in use.

## Tests

- Fold, blending, camera directions, note layout, addresses, `.npy` reading and the step checker: plain unit tests.
- Store: appending, a cut last line, a failed append, reloading with assets, two agents at once, a resend.
- Hub: an ask that takes longer than two pings, a large picture, a page that never answers.
- Browser: a scene plays, scrubs back to the same pixels, frees and returns the camera, and answers a shot
  without changing the canvas on screen.
- Overlays: coverage and showing through, for each layer, at several angles and distances.

## Left out

- Animation clips, skinning, orthographic cameras, vector fields drawn as arrows, values shown under the pointer.
- Editing or deleting past steps. A corrected telling is a new version. (Built later, see `2026-12-25-trial-requests.md`.)
- Exporting a scene as one file or a video.

## Pressure test, 2026-12-24

Run by an agent with the plan and the code and no other context. "Measured" means it ran an experiment, on one
machine with an Intel GPU; "read" means it only read the code.

| Claim                                             | Result                                                                                       | What changed                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A step can be folded with no geometry             | survived; 5,000 steps in 0.16 to 2.2 s (measured)                                            | a camera whose two points coincide is refused  |
| Blending needs no three.js                        | **broke**: blending from no override needs the file's value (read)                           | the world fills the gaps first                 |
| A shot in one task is not seen by the user        | survived: 80 shots, 114 frames, none wrong (measured). At 4K the page stops for 18 to 206 ms |                                                |
| Tone mapping is left out on a render target       | survived (measured)                                                                          |                                                |
| A minimised window or hidden tab can answer       | survived: 0.7 to 3.5 s (measured)                                                            |                                                |
| The hub can wait on a page                        | **broke**: the agent was dropped at 30 s (measured)                                          | asks skip the queue, with a time limit         |
| A picture fits in one message                     | **broke**: a 17 MB frame closed the socket (measured)                                        | binary frames, size limits                     |
| An older server's refusal reaches the agent       | **broke**: the client waits forever (measured)                                               | errors with no `ref` count, time limits        |
| The store can hold a scene with no other change   | **broke**: assets are lost on restart (measured)                                             | `assets.jsonl`, separate thumbnails            |
| `Incoming`'s digest names an asset                | **broke**: it leaves out the entry (measured)                                                | the entry is added                             |
| A cut last line can simply be dropped             | **broke**: it joins the next step (measured)                                                 | cut back to the last good byte                 |
| The whole log fits one message                    | **broke** at 5,000 steps of 256 KB (measured)                                                | sent in parts, 64 MB limit                     |
| Names in the file can be recovered                | survived (measured)                                                                          |                                                |
| Addresses are unambiguous                         | **broke**: a node can be named `dup#2`, or hold `/` (measured)                               | names are escaped                              |
| Material names survive and are unique             | survived, but **not unique**, and some are empty (measured)                                  | numbered as nodes are                          |
| 500,000 positions blend in time                   | survived: 16 ms a frame; **136 ms** with normals worked out (measured)                       | normals are worked out at the ends and blended |
| Ray casts are cheap                               | 65 ms a note on a million triangles (measured)                                               | one note a frame                               |
| `polygonOffset` skips lines and points            | survived (measured)                                                                          |                                                |
| A triangle overlay wins at any angle and distance | survived: fully covered from 90° to 1° (measured)                                            |                                                |
| An overlay stays hidden behind things             | **broke**: layer 8 showed through a plate just above it (measured)                           | three layers, limits stated                    |
| A fixed depth shift works for lines               | **broke**: it depends on `near` (measured)                                                   | a share of the distance                        |
| Layers can use `renderOrder`                      | **broke**: an overlay behind glass drew over it (measured)                                   | offset alone                                   |
| Splitting vertices keeps order and shading        | survived; a million triangles take 27 to 91 MB (measured)                                    |                                                |
| Color lookup and depth shift share a material     | survived, but a copied material loses them (measured)                                        | copies go through one place                    |
| `unlit` draws the plain color                     | **broke**: tone mapping changed it (measured)                                                | tone mapping is off too                        |

Failing scenarios it found, all answered above: two agents under one name, a step resent after a lost reply, a push
onto a scene, mixed logs after switching scenes, a freed camera that follows a moving node, a stale color range,
categories that blend into others, shared geometry changed for every node, an asset cache dropping what is on
screen, and playback that never catches up.

### Not yet tested

- **New in this revision:** line overlays at layers 2 and 3, triangle overlays at layer 3, blending normals from both ends,
  picture transfer in binary frames, and thinning of the live queue.
- Phones, the LAN, returning to the agent's camera, note layout, a lost WebGL context, a disk that is really full, and
  other GPUs.
- **Unexplained:** once, in plain Chromium, the front tab gave no answer within 30 s after 6.7 minutes, while a hidden tab
  did. It was not reproduced. Asking the next page after 10 s covers it only when there is another page. Look for it in
  stage 3.

## Changed while building stage 1

- **Assets** are named `<digest>/<entry>`, so the page needs no lookup from a name to a file.
- **Messages** from an agent carry the scene's `name` and not its `id`, so the server works out the id in one place.
- **The CLI** checks every step and finds every file before it sends anything, so a mistake in step 5 does not leave steps
  1 to 4 behind. It names the step that is wrong.
- **A step can arrive twice** at a page that opens a scene while steps are being added. Its index tells the page to drop it.
- **The page** lists a scene with its number of steps, and says that it cannot play them yet. "Download" and "Open in
  browser" say why they do not apply.
- **Not in stage 1:** thumbnails for scenes, which come with drawing in stage 2, and `shell` and `visible`, which come with
  `ask` in stage 3.

## Changed while building stage 2

- **Keys:** Space plays and pauses, `,` and `.` step, L goes live, C returns to the agent's camera. A "Scene" menu has them too.
- **Three.js drops the material's name for lines and points** in a glTF, so material addresses come from the file's own
  primitives. The overlay test on a line found it.
- **`map` without `color`** draws the picture as it is. The file's own color would tint it.
- **Settings may outlive a model.** The fold remembers which models there have been, so taking one away does not
  report its nodes as mistakes.
- **Zoom and pan** also free the camera, and Escape during a drag gives it back if that drag freed it.
- **While files load**, the clock stops and the last picture stays. The next step's files load ahead.
- **Memory:** files over the 512 MB limit go when the step changes, and never those of the step on screen or the ones
  beside it. Those three steps can therefore take more than the limit.
- **Thumbnails** are 640 by 480, drawn by a page that has the scene open. The server keeps the one of the latest step.
- **Problems** show in the status line until `shot` and `inspect` report them. Notes, mesh data, fields, `colorBy` and
  meshes from arrays are named there as not drawn yet.

### Tested

- Overlays: a decal and a line lying exactly in a plate, at layers 1 to 3 and three angles each, cover at least 95 % of
  what they do when lifted clear. From behind the plate none shows at layer 3. This was in Chromium's software renderer only.
- Scrubbing back gives the same pixels, and so does returning to the agent's camera beside a page that never left it.
- Once, by a script that was not kept: a lost connection, switching between scenes, and a memory limit of 10 bytes.

### Not yet tested

- A real phone, other GPUs, a lost WebGL context, and large models.

## Changed while building stage 3

- **What covers a point** is anything nearer by more than 0.5 % of the distance, at least half opaque and not a wireframe. A
  note on a whole node is not covered by that node itself. A hidden node counts as `behind`.
- **Bubbles never overlap.** An early version allowed 2 %, and it showed.
- **Notes settle** 150 ms after the user stops moving the view, and glide for 250 ms.
- **Shots have one light style**, whatever the user's theme, so the same question gives the same bytes. Lettering grows
  with the picture above 800 pixels on its shorter side.
- **Whom the server asks:** only pages whose `hello` has `shell`, since older ones cannot answer. Phones come last, then hidden
  pages, then those without the scene open. A page that refuses or closes is passed over at once.
- **A scene drawn off screen** is kept for a minute, so the next shot of it is quick.
- **`shot` and `inspect`** print JSON. In it a shot's note also says whether it was drawn as a `bubble` or a `number`.
- **An OBJ added after a scene was opened** lost its materials, because the page's list of files was older. The page now takes
  the `.mtl` name from the OBJ itself.

### Tested

- Layout, projection, the order in which pages are asked, late and wrong answers, a 17 MB picture, and the CLI.
- In Chromium's software renderer: every status, a shot that leaves the screen's pixels as they were, a scene that is not
  open, notes that go back to the same pixels after an orbit, Z-up scenes, and OBJ materials.
- Once, by scripts that were not kept, in Electron 45 with its window minimised: a shot takes 0.2 to 1.2 s, for the open scene
  and for another one, also after almost 8 minutes.

### Not yet tested

- A real phone, other GPUs, a lost WebGL context, and large models. A covering check there may take 65 ms a note.
- **Still unexplained:** the front tab that once gave no answer. It did not happen again.
- Playwright's Chromium 153 crashes when minimised with a scene open; see `docs/debugging.md`.

## Changed while building stage 4

- **`up` of a mesh from arrays** defaults to the scene's up axis, so an agent's own coordinates are the scene's.
- **`colors`** are written like every other color in a step: bytes from 0 to 255, or other numbers from 0 to 1. glTF's are linear.
- **Normals** are worked out again when `positions` or `indices` change and no `normals` come with them. An STL or OBJ, whose
  triangles share no vertices, then looks faceted.
- **The rest of the file's arrays** stay while the number of vertices does. If that changes, `indices` must come too, and the
  file's UVs and colors are dropped. A mesh moved by bones must keep its number of vertices.
- **A mesh with colored values** takes no light, since light washed the colors out until they no longer matched the legend. They
  only darken where the surface turns away from the viewer, which shows the shape. `unlit` leaves that out too. Lines on edges
  are drawn plain.
- **Values are kept as shares of the field's own range**, so small differences between large numbers survive 32-bit floats.
- **`categories`** has colors for 0 to 7. Later ones share one grey, named "other" in the legend, and negative ones count as no
  value. No eight colors can all be told apart by everybody; the first three can. Values that are not whole are a problem.
- **A field with one value throughout** gets the middle of the map.
- **The legend** stands in the top right corner and notes keep off it. It takes at most about half the height, and says how many
  entries were left out. Two fields of the same name with different ranges are told apart by address.
- **`inspect`** lists the fields that fit each mesh, with their count, least and greatest value.
- **Memory:** arrays and the meshes made from them count toward the 512 MB limit.

### Tested

- In Chromium's software renderer: colors within 3 of 255 of the map, faces, missing values, lines on edges, the legend, a mesh
  halfway between two shapes, the same pixels on going back, nodes that share a mesh, and arrays that do not fit.
- Once, by scripts that were not kept:
  - All scene page tests with a memory limit of 10 bytes. This found the bug in `docs/debugging.md` about shared arrays.
  - 491,000 vertices: 13 to 16 ms a frame to blend, without the upload. 980,000 triangles split for a face field in 0.4 s.
  - Files that NumPy 2.5 saved, sent with the CLI.

### Not yet tested

- A real phone, other GPUs, and the upload time of large meshes.
- Fields on meshes moved by bones or drawn many times. Lines on edges do not follow bones.

## Changed while building stage 5

- **`skills/show-scene/`** is the skill. Its `steps.md` is the one reference for what a step may hold, and
  `docs/protocol.md` points to it. A test runs every example in it through the step checker.
- **Two agents tried the skill** on 2026-12-25. They knew only its two files: one told a story about a mesh from arrays,
  the other about a model file it had not seen. Both scenes came out right. What they found:
  - **Lit colors did not match the legend.** Light washed them out from above and darkened them from below. Colored meshes now
    take no light, and only darken where they turn away from the viewer.
  - **A framed camera moved when a part did**, which spoiled a before and after. That is as designed, since it follows what it
    frames, but the skill did not say so. It now does, and says to copy the camera that `inspect` prints to hold it still.
  - **`inspect` gave no positions**, so a part could not be moved by an amount. It now prints each part's `position`, and its
    `rotation` and `scale` where there are any.
  - Smaller gaps in the text: pitch below 0, margins below 1, faded covers, grey gaps on a grey stage.
- **Asked for, and built in `2026-12-25-trial-requests.md`:**
  - a note on a face, and framing a point with a radius;
  - a shot partway through a transition;
  - replacing or removing a bad step;
  - the width of a model's own lines.
