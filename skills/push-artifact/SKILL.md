---
name: push-artifact
description: Show a picture, 3D model, document or web page to the user in the artifact viewer. Use when you have made a render, screenshot, plot, model or report the user should look at, or when the user asks to see something in the viewer.
---

# Push an artifact

The artifact viewer keeps a copy of everything pushed to it, filed by project and session, and
shows the newest first. It runs on the user's machine.

## Push

```sh
artifact push render.png --title "Studio light, before and after" --note "The key light moved up and left."
```

- Each file becomes an artifact. Pushing the same name again adds a version; identical bytes add
  nothing.
- `--name` files it under another name, so successive renders become versions of one artifact.
- A `.gltf`, `.obj`, `.html` or `.md` file brings along the files in its folder that it names.
- A folder becomes one artifact; `--entry` names the file that opens first.
- `--up z` for a model whose up axis is Z.
- `artifact push - --name notes.md` pushes standard input.
- `--json` prints `{ id, version, unchanged }` for each artifact.

The project defaults to the git repo of the current folder, and the session to this Claude Code
session.

`artifact` is on the PATH once the viewer's repo has been built and linked (`pnpm build`, then
`pnpm link --global`). Otherwise run `node <viewer repo>/dist/cli.mjs` in its place.

## Check

`artifact status` says whether a viewer is running. If none is, tell the user to start it
(`pnpm start` in the artifact viewer's repo, or `pnpm serve` for the browser only); do not start it
yourself.

## Write a good title and note

- The title is what the picture shows, in a few words: "Shadow map, 2048 vs 4096".
- The note says what to look at or what changed, in one or two sentences.
