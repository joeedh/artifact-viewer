---
name: show-scene
description: Show something in 3D to the user in the artifact viewer, one step at a time, with camera moves, notes that point at parts, changed materials and meshes, and colors for values such as stress or error. Use when explaining a 3D model, a mesh, a simulation or a geometry bug, or when the user asks to be walked through something in 3D.
---

# Show a 3D scene step by step

A scene is a list of steps. Each step changes something: it loads a model, moves the camera, colors
a part, or pins a note to a point. The viewer plays each change as a short transition and keeps
every step, so the user can play the scene again or scrub through it.

To show a model with nothing to explain, push the file instead (`artifact push part.glb`).

## Commands

```sh
artifact scene new gear-fix --title "Why the gears jam"     # prints gear-fix@1
artifact scene step gear-fix@1 < steps.jsonl                # one step a line, as JSON
artifact scene inspect gear-fix@1                           # parts, addresses, sizes, problems
artifact scene shot gear-fix@1 -o shot.png                  # a picture of the newest step
artifact scene help                                         # every option
```

- If `artifact` is not on the PATH, run `node <viewer repo>/dist/cli.mjs` in its place.
- PowerShell has no `<`. Use `Get-Content steps.jsonl | artifact scene step gear-fix@1`.
- `artifact status` says whether a viewer is running. If none is, ask the user to start it. Do not
  start it yourself.
- `shot` and `inspect` need a page of the viewer to be open. If they say that none is, ask the user
  to open it. Steps are kept either way.

## How to work

1. **Start** the scene. Give `--up z` if your coordinates have Z up; the default is Y.
2. **Load** the model in the first step, with a title.
3. **Inspect.** It lists the address of each part and material, where each part stands, and the
   bounds. Use those addresses. Do not guess names.
4. **Add steps**, a few at a time.
5. **Check** each step that matters with `shot --step <number>`, and look at the picture.
   - `problems` must be empty. Each one says what is wrong in words.
   - Each note should be `shown`. For one that is `behind` or `off-screen`, change the camera, or hide
     or fade what covers the point.
   - See that no bubble hides what the step is about.
   - A shot shows the end of a step. The transition before it cannot be seen.
6. **Correct** a mistake with another step. Steps cannot be removed. If the story has become a mess,
   run `scene new` with the same name, which starts version 2, and add only the good steps.

The CLI checks every step and file before it sends any, so a refused batch leaves nothing behind.

## Example

```jsonl
{"title":"The gearbox","models":{"box":{"file":"gearbox.glb"}}}
{"title":"Inside the housing","nodes":{"box/Housing":{"material":{"opacity":0.15}}},"camera":{"frame":["box/Gear_1","box/Gear_2"],"from":"front-left-top"}}
{"title":"The teeth overlap","nodes":{"box/Gear_2":{"material":{"color":"#dd3333"}}},"camera":{"frame":"box/Gear_2","from":"front"},"notes":{"overlap":{"at":{"node":"box/Gear_2","point":[1.2,0,0.4]},"text":"0.4 mm of overlap here"}}}
{"title":"Moved apart, they clear","nodes":{"box/Gear_2":{"position":[0.4,0,0],"material":{"color":null}}},"camera":{"frame":"box/Housing","from":"front"},"notes":{"overlap":null}}
```

## Rules of a step

- A step is a patch. What it leaves out stays as it was, and `null` takes a setting away, which
  brings back what the file has. Take a note away when its step is over.
- `{ "file": "part.glb" }` stands wherever a step needs a file. The path is from the current folder.
- **A framed camera follows what it frames.** It is worked out again at each step, so it moves when a
  part it frames moves or grows, and so does the one that a scene starts with. To hold it still, frame
  something that does not move, or copy the `camera` that `inspect` prints into the step before the
  change.
- `position`, `rotation` and `scale` replace the part's own. To move a part, add to the `position` that
  `inspect` prints. It glides there.
- An address is `model`, `model/part`, or `model/material` under `materials`.
- The user can turn the view at any time. After that the camera stays where they put it, and your steps
  change everything but the view until they press "Agent's camera". Say in words what matters.

**[steps.md](steps.md) has every field**: nodes, materials, overlays, cameras, notes, light, meshes from NumPy
arrays, and colors for values. Read it before using anything the example does not show.

## Telling it well

- One idea a step. The title says it as a short sentence: "The seam opens at the corner".
- Start with the whole thing, then move in. Give `from` when the side matters.
- At most three or four notes at a time, each about something the user can see at its point.
- Fade what is in the way (`"opacity": 0.15`) before hiding it, so the user keeps their bearings.
- For before and after, hold the camera still, as above, and change only the part.
- To uncover something, show it hidden in one step and fade what is in front in the next. Done at
  once, the user never sees that it was hidden.
- Finish by telling the user the scene's name and what it shows, in a sentence or two.
