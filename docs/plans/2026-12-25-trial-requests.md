# What the trial agents asked for

Status: **built 2026-12-25**, after a pressure test. The test's results, and where the code differs from the plan, are at the end. The agents that tried `show-scene` in
`2026-12-24-scene-protocol.md` missed five things. This builds them.

## 1. A note on a face

```json
{ "at": { "node": "sheet", "face": 1221 }, "text": "The worst triangle" }
```

- `face` is a triangle, numbered from 0 as the mesh was given. That is the numbering of fields on faces and of `hit.face` in a
  comment. With `faceOf`, fields count polygons, and this still counts triangles.
- The note points at the middle of the triangle. It follows new `positions`, as `vertex` does, and bones.
- It needs an address with one mesh that has triangles. Otherwise, and for a number that is too high, the shot's `problems` say why.
- In `anchors.ts`, beside `vertex`. `MeshPart` gets `middleOf(face)`, which takes the mean of three `vertexAt`.

## 2. Framing one spot

```json
{ "camera": { "frame": { "node": "sheet", "face": 1221 }, "radius": 0.2, "from": "front-top" } }
```

- `frame` also takes what a note's `at` takes: a point, a vertex, a face, a point in a node, or a node's middle. So an agent can
  copy the `at` of a comment.
- `radius` says how much round it to show: a ball of that size fits the view. It is in the scene's units, whatever the scale of the
  node. A spot needs one, and names do not take one.
- `from` and `margin` work as before. The camera is worked out at each step, so it follows the node.
- The distance is `margin * radius / sin(fov / 2)`, since `fov` is the angle across the shorter side.
- A spot that is not there is a problem in words, and the camera then frames everything.
- The nodes are put in place before the spot is looked up, so a step can move a node and frame a spot on it.
- When something covers the spot, a shot says so in `problems`, since the camera stands close and may be behind another part.
- While a node turns, the camera moves in a straight line and the spot on an arc, so it can leave the picture on the way.

## 3. A picture partway through a transition

```sh
artifact scene shot gear-fix@1 --step 4 --at 0.5 -o half.png
```

- `at` is a share of the step's `ms`, from 0 to 1. The picture is what the person sees at that moment when the scene is played, with
  the same easing. 1, the default, is the end of the step. 0 is the first moment of the change and not the end of the step before: what
  appears is there already.
- Notes that come or go are drawn as faint as they are on the screen, their bubbles on the way between their places, by the
  `mixArranged` that the screen uses. The report gives such a note an `opacity`.
- The page loads and keeps the files of both steps, takes both looks, and mixes them with `mixLooks`, as `SceneBody.lookAt` does.
- The report repeats `at`, and the client refuses a picture whose report does not. It does not go with `--comment` or with `inspect`.

## 4. Replacing or removing a step

```sh
artifact scene replace gear-fix@1 --step 3 < better.json
artifact scene remove gear-fix@1 --step 3 --expect 7
```

This changes the older decision that a corrected telling is a new version.

- **Replace** puts one step in the place of another. The same step again changes nothing.
- **Remove** takes one step away, and the numbers of those after it go down by one. The last step that is left cannot be removed.
- Later steps are patches, so they now apply to what the change leaves. What no longer fits shows up in `problems`.
- `--expect` is how many steps the scene has now. After a removal it no longer fits, so sending the command again is refused and does
  not take away another step.
- The CLI prints the title of the step that went and how many are left.

**On disk** `steps.jsonl` stays as it is, and only grows. A new file, `edits.jsonl`, only grows too. Each line is one edit:
`{ time, after, at, step }`, or `{ time, after, at, removed: true }`.

- `after` is how many lines `steps.jsonl` had at that moment, `at` the number of the step then.
- `steps.jsonl` is synced to the disk before an edit is written. At opening, edits that count more steps than there are get cut off.
- Reading a scene takes the length of both files at one moment and applies the edits in order. A scene without edits has no such file and is read as before.
- The **revision** of a scene is how many edits it has. `Scene` keeps `{ after, at, removed }` of each in memory, and the steps on disk.
- `MAX_LOG` counts both files, but a removal is always allowed. An edit gives the scene a new time.
- `src/shared/scene_edits.ts` holds the fold and the rule that says where a step has gone, for the server and the page alike.

**Messages**

- `scene-edit { ref, name, version, at, step }`, or `remove: true` in place of `step`, with `expect?` → `edited { ref, steps, title? }`.
  An older server says that it does not know the type,
  and the client already explains that.
- `scene-open`, `scene-log`, `scene-step`, the `ask` to a page, a page's `thumb` and `comment`, and `VersionInfo` get an optional
  `revision`. Left out, it is 0.
- After an edit the server sends the whole log again, from step 1 and with the new revision, to the pages that have the scene open. It
  comes with the list of edits, `{ after, at, removed }` each.
- When a page asks from step 7 with an old revision, it gets the log from step 1.
- `openScene` starts again from 1 if the revision changes while it sends.

**On the page**

- `SceneFeed` collects a log with another revision aside, and puts it in place once it is whole. A step or a partial log of another
  revision that it cannot place makes it ask again.
- `SceneBody` then builds its `History` anew and drops its looks. The person's step is moved by the rule for comments, below. If nothing
  at or before it changed, they stay at the same time on the timeline. Otherwise the picture moves to it from what is on the screen
  in 700 ms. A scene that was live stays live, and one that was playing plays on.
- While the comment form is open, the edit and the steps after it wait. No marks of comments are drawn meanwhile, since the server has
  numbered those by the new steps.
- `Studio` answers only from a scene that has the revision asked for. If the one on the stage is waiting with an edit, it uses its own copy.
  It looks again after the files have loaded. If the scene has moved past the revision asked for, it says so at once.
- The page repeats `revision` and `at` in the report. If they are missing, the page is older than the server. The server then passes it over,
  as if it had answered with an error, and asks the next.

**Comments** name the step they were written on.

- A draft holds the revision of its click, and is sent with it. The server checks the step against how many steps the scene had
  then, and stores both as they came. If the scene has changed since, the form says so and shows no ring.
- Whenever the server gives a comment out, it works out its step from the edits since: one less for each step removed at or before it, and
  at least 1. `changed: true` says that a step at or before it was replaced or removed since.
- So nothing in `comments.jsonl` has to change with an edit. A revision that is higher than the scene's, after a crash, counts as the scene's.
- After an edit the pages get `comments` again. The Details panel says "changed since" on such a comment.
- `shot --comment` shows the step as it is now, and says so in `problems`, since that is not what the person saw.

**The thumbnail** may show what is gone. The server keeps the old one until a page offers one of the new revision. `VersionInfo`
gets a `thumbRevision` beside `thumbStep`. Which is newer goes by both, and so do the file's name, `thumb-5-2.webp`, its address, which
browsers keep for good, and the library's test for drawing it again.

**A tab from before the update** cannot show edits, and keeps the old steps until it is loaded again. It does not reload by itself.

## 5. The width of a model's own lines

```json
{ "materials": { "box/Weld": { "width": 3, "overlay": true } } }
```

- `width` is in pixels, from 0.5 to 20, in `materials` and in a node's `material`. It is for lines that a file holds as lines, not for
  the edges of triangles or a wireframe. WebGL draws lines 1 pixel of the
  screen wide whatever it is told, and that stays the default. A `width` of 1 is 1 CSS pixel, which is wider on a dense screen.
- Where nothing at the address is a line, that is a problem in words.
- A line with another width is drawn as `LineSegments2`, a child of the line, as edge fields are. The line's own material is then not
  drawn, but the object stays, with its box, its address and its arrays.
- The wide line takes the color, opacity, overlay and tone mapping of the material, the colors of the vertices, and the colors of a field on
  vertices. For that the shader gets a value for each end. Where three.js cuts off the end of a segment behind the camera, the color and the
  value there are cut to match.
- See-through lines write depth, so that the round ends of two segments do not show as a darker dot where they meet.
- It is made from the arrays that are drawn, so it follows new `positions` as they glide.
- The width blends between steps, as the other numbers do.

## Tests

- Checker: every new form, and what is refused.
- Server: replace and remove, a restart after them, a page that was away meanwhile, an edit while a long log goes out, the limits, an old page,
  comments before and after edits.
- Unit: the fold of edits against a plain list, `Player` and `History` after an edit, a comment's step for each edit and revision.
- Browser: a face that moves, a spot that fits, `at` 1 the same pixels as the step's end and 0.5 the same as the timeline there,
  an edit seen live, while playing and while writing a comment, wide lines with colors, fields and overlays.

## Left out

- Undoing an edit. The old steps are still in the files, but no command reads them.
- Several edits as one. Each is seen as it comes.
- Merging the logs of edits that come in quick succession. Each edit sends the log once.

## Pressure test, 2026-12-25

A fresh agent got the plan and the code and tried to prove the plan wrong. It ran the repo's own code and three.js in Chromium.

- **Broke, and the plan changed:**
  - `--at 0` as the end of the step before: what appears is there at once, and flags and texts are already the new ones.
  - A comment on a step that has been removed was refused, and a kept draft was sent with the wrong revision.
  - After a power loss `edits.jsonl` could hold an edit of steps that `steps.jsonl` had lost, and it then hit a new step.
  - One `revision` in `VersionInfo` made browsers keep the old thumbnail under the new address, and no page offered a new one.
  - A `remove` sent twice took away two steps, and an empty list given to `replace` would have removed one.
  - "As far from the end as before" went to the wrong step when steps had been added meanwhile.
  - A camera on a spot read where nodes had last been drawn, and not where the step puts them.
  - An edit during a shot could let the agent wait 45 seconds.
  - Marks of comments could stand on the wrong step while the form is open.
  - Colors were wrong on a wide line that passes the camera, and see-through lines had dots at their joints.
- **Broke, and is accepted:** an old tab mixes the old steps and the new; a spot can leave the picture while its node turns.
- **Held:** replaying edits by `after` and `at`; the numbering of triangles; the distance for a ball; segments of no length; that a wide
  line stays out of picking, boxes and addresses; that `openScene` misses no edit; passing over a page that does not repeat the revision.

## Where the code differs

- See-through wide lines use the stencil and not depth, so each pixel of a set of lines is drawn once. Depth still left dots at the joints.
- The list of edits that a page gets holds `{ at, removed? }`. It has no need of `after`.
- `vertex` and `face` also take a node that has one mesh of its own and other nodes in it, and mean its own mesh.
- If a scene is edited while a question is open, the server asks once more, so that the agent gets a picture and not an error.
- With a small `radius` the camera can end up inside the part. That is no error, so `steps.md` says to choose a `from`.
