# Artifact viewer

Status: **built, 2026-12-20; not yet committed.** The pressure test is in the second-to-last section, and what
changed while building, with what was and was not checked, is in the last.

## What it is

- A viewer that Claude sessions push files to over a WebSocket: images, 3D models, text, HTML, video.
- It runs as an Electron app. The same page also opens in a browser, on this machine or on a phone.
- It copies every artifact into its own folder, so a session may delete or overwrite its original.
- Artifacts are filed by project and session, and listed most recent first.

## Parts

```text
Claude session --ws--> server --ws--> app (Electron window, browser tab, phone)
   (CLI)                 |   --http-> the page, and the artifact files
                         v
                  ~/.artifact-viewer/artifacts/<project>/<session>/<name>/<version>/
```

- **server** (`src/server`): one Node HTTP and WebSocket server. It runs inside Electron's main
  process, or alone with `pnpm serve`. Default address `127.0.0.1:7787`.
- **app** (`src/app`): the page, built on path.ux's `simple` framework.
- **client** (`src/client`): a library and a CLI, `artifact push <files>`, for sessions.
- **shared** (`src/shared`): message types, name rules, file kinds. No Node or DOM imports.

## Namespaces

- An artifact's id is `project/session/name`. Each part is a slug: lower case, `a-z 0-9 . _ -`,
  at most 80 characters, never a Windows device name, never starting or ending with a dot.
- A slug that was cut short, or lost characters other than case and spaces, gets a 6-character hash of
  the original, so `图.png` and `画.png` stay apart.
- The original spelling of each part is kept for display.
- **project**: the CLI takes git's _common_ directory, so every worktree of a repo files under one
  project. If that directory is named `.git`, the project is the folder holding it. Otherwise (a
  submodule, a bare repo) it is the directory's own name. Outside git it is the current folder's name.
- **session**: the key is the first 8 characters of `CLAUDE_CODE_SESSION_ID`. The session's name is a
  label that may change, read from the `~/.claude/sessions/*.json` file holding that id, the latest
  `updatedAt` winning. Its folder on disk is `<name at first push>-<key>`. Only `.json` files are read there.
- **name**: `--name`, or the file's name with its extension, so `render.png` and `render.glb` differ.
- **Versions**: pushing the same id again adds version 2, 3 and so on. Nothing is overwritten. A push
  whose bytes match the latest version adds nothing and says so.

## Store

- One folder per version holds `artifact.json`, a `files/` folder and, once a viewer has made it, a thumbnail.
- A version is written to `<root>/incoming/<uuid>/` and then renamed into place, so a half-finished
  upload is never visible. Every handle inside is closed before the rename.
- Commits to one artifact are queued. On EPERM the store checks whether the target exists, and either
  takes the next version or retries for two seconds.
- There is no database. The index is built at start by reading every `artifact.json` in parallel. The
  window opens first and fills when the index is ready.
- A version that cannot be read is skipped with a warning, and the rest still load.
- `<root>/server.json` is a lock that records the pid and port. A second instance opens its window on the
  running server. The CLI finds the port there. `incoming/` is emptied at start, while the lock is held.

## Protocol

- Endpoint `/ws`. Text frames are JSON, binary frames are file bytes.
- `hello { role: "publisher" | "viewer", project?, session? }` -> `welcome { protocol }`.
- A viewer then gets `snapshot { artifacts }`, and `artifact { artifact }` after each push.
- **Small push**, one message: `push { ref, name, filename, text | base64, title?, note? }`.
- **Large push**: `push { ref, name, files: [{ path, size }], entry }`, then the files' bytes in order as
  binary frames. The server knows every size, so frames may be cut anywhere. One upload at a time
  per connection.
- Replies: `pushed { ref, artifact, version, unchanged }` or `error { ref, code, message }`.
- **Every file path in a push is checked by the server**, segment by segment. It refuses `..`, absolute
  paths, `\`, `:`, control and reserved characters, device names, trailing dots or spaces, and two paths
  that differ only by case.
- **The server never reads a path a client names.** Clients send bytes. Otherwise any page or process
  that reached the socket could read any file on the machine.
- A push may hold several files, such as a `.gltf` with its `.bin` and textures. The CLI collects the local
  files that a `.gltf`, `.obj`, `.html` or `.md` names, and skips, with a warning, any outside its folder.
- Limits: 1 GB per push, 2,000 files, 16 MB per frame. A dropped connection, or one silent
  for 30 seconds during an upload, deletes its upload. The server pings every connection.
- Both ends respect backpressure: the CLI waits for each frame to be sent, and the server pauses the
  socket while the disk catches up.
- A viewer may send `thumb { id, version, data }`, a WebP of at most 256 KB. The first one is kept, so a
  phone lists small thumbnails rather than full renders.

## Who may connect

- A request is trusted when its socket is loopback, its Host header is a loopback name, **and** it carries
  no forwarding header. Checking Host stops DNS rebinding. A local proxy that rewrites Host and adds no
  forwarding header would defeat this, and the docs say so.
- Any other request needs the access key, from a cookie or `?key=`. A valid `?key=` sets an HttpOnly,
  SameSite=Lax cookie and redirects to the same address without the key.
- On `/ws` an Origin header, when present, must match the Host header, so another website cannot open the socket.
- **Artifact files are the exception.** They live at `/a/<token>/<path>`, where the token is 128 random
  bits made for that version and sent only over the socket. A sandboxed frame sends no cookie, so the
  address itself is the permission. These responses allow any origin.
- Cookies ignore ports, so any server on the same host can read the key. The docs say so.
- The server listens on loopback alone. `--lan` listens on every interface and prints the address with
  its key, which is how a phone connects. The key is random and stored in `<root>/key`.

## Showing pushed content safely

- Electron loads `http://127.0.0.1:<port>/` like any browser: context isolation on, sandbox on, no Node.
  `window.haveElectron` stays unset, so path.ux uses its web platform code. One code path, and a pushed
  script cannot reach the machine.
- The preload exposes one call, "show in folder", which takes an artifact id and version, not a path.
- HTML is shown in an iframe with `sandbox="allow-scripts"` and no `allow-same-origin`.
- Every file response carries `X-Content-Type-Options: nosniff`. HTML, SVG and XML also carry
  `Content-Security-Policy: sandbox allow-scripts`, so opening one in its own tab is safe too.
- Text from an artifact (names, titles, notes, file contents) is set as `textContent` in the app's own DOM.
- path.ux's buttons, submenu titles and tooltips use `innerHTML`. Any pushed text given to a path.ux widget
  goes through `plainLabel`, which swaps `<` for a look-alike.
- The app page sends a Content-Security-Policy with no inline script, as a second barrier.
- Electron denies every permission request, blocks navigation away from the app's origin, and opens links
  in the system browser. The IPC handler checks the sender's origin.
- File responses support Range requests, which audio and video need to seek.

## The app

- One app state, one data API and one set of ToolOps. Two shells, chosen once at start:
  `?mobile=1|0`, else `(pointer: coarse)`. This is the pattern of `vendor/path.ux/paint`.
- Three editors: **Library**, **Viewer**, **Details**.
- **Desktop**: Library left, Viewer centre, Details right. The borders drag.
- **Phone**: one area, fixed layout. Library is home. The Library saves and restores its own scroll, since
  switching editors loses it. Opening an artifact switches the area to Viewer and
  pushes a browser history entry, so Android's Back button returns to the Library. Details is a bottom
  sheet over the Viewer.
- Every command is a ToolOp with a toolpath and `NO_UNDO`: `view.newer()`, `view.older()`,
  `view.newest()`, `view.fit()`, `view.actual_size()`, `view.back()`, `view.details()`. Hotkeys bind those strings.
- Drags are modal ToolOps that restore the view on Escape or a lost pointer.
- **Follow newest** (on by default): while on, a new artifact opens by itself. Opening an older one turns
  it off, so a push never takes away what a person is looking at. "Newest" turns it back on. On a phone
  it acts only while the Viewer is open.
- Selected artifact, filter, follow and backdrop are kept in `localStorage`.

### The UX model

The app is described in path.ux's UX model language, through `path.ux/uxadapter`, and checked against it.

- Every piece of state a command or control reads is a datapath. Commands, controls, menus and keys are
  toolpaths and datapaths, not closures, so the adapter can read them.
- Each op's `canRun` has its precondition written beside it as `availability`.
- The Library's cells are a declared family over `library.shown`. The image and model stages are pointer
  surfaces with declared gesture machines.
- `src/app/uxmodel/` holds the declarations and a reader page. The browser tests read the running app into
  a schema, expect no unexplained issue, compare each `requires` with what `canRun` answers in driven
  states, and run the checker's static and snapshot rules.
- The adapter reads the desktop shell. What it cannot say about the phone shell is tested directly.
- Every problem met with the system is written in `docs/uxmodel-feedback.md` as it is met.

### Viewers by kind

- **image**: a subclass of `PanZoomContainer` around an `<img>`, with its least zoom set from the image's size. Wheel and pinch zoom, one-finger or left-drag pan,
  fit, actual size, crisp pixels above 200 %. Backdrop: grey, black, white or checker.
- **model**: three.js for glTF, GLB, OBJ, STL and PLY. Turntable orbit, pan, dolly and pinch. Y-up, except
  STL which is Z-up; `--up` overrides it. Renders only when something changed.
- **text** (plain, code, JSON, logs): monospaced, wrapped, first 2 MB shown.
- **markdown**: path.ux's rich text widget in its read-only mode.
- **html**, **pdf**: an iframe. **video**, **audio**: the browser's own player.
- **other**: name, size and a download link.

## Look

Subject: a light table where prints land as they come off the machine.

- **The recency ramp is the one bold idea.** The newest artifact is the largest thing in the Library. Each
  row below is shorter than the one above until a floor is reached. Size answers "what just arrived".
- **Colour belongs to the project.** Every project gets a fixed hue derived from its name, used only for the
  tab beside an artifact's name and in the filter. The rest of the chrome is cool grey, and the stage behind an
  image is neutral grey so it does not bias the picture.
- **One typeface, Archivo, bundled.** Its width axis is the reason: artifact names are long
  (`stage6c-sun-angle-0-0.0093-0.05-0.17`) and are set condensed, while controls use the normal width.
- Palette: `table #DCE3E6`, `rail #C8D2D7`, `stage #858585`, `ink #14242B`, `inkDim #4A5E68`, `mark #0B5C70`.
- Dark scheme: the same names with dark values, chosen at start from `prefers-color-scheme`.
- Words on buttons rather than icons. Sentence case. No capitals, no arrows, no decoration.
- The one motion: a new artifact grows into the first row. Off under `prefers-reduced-motion`.

```text
Desktop                                              Phone: Library        Phone: Viewer
+----------------+-------------------+----------+   +---------------+     +---------------+
| All projects v |                   | Title    |   | All projects v|     | Back  title   |
| [search      ] |                   | project  |   | [search     ] |     +---------------+
| +------------+ |                   | session  |   | +-----------+ |     |               |
| |  newest    | |      stage        | note     |   | |  newest   | |     |     stage     |
| +------------+ |                   | versions |   | +-----------+ |     |               |
| +----+ +-----+ |                   | files    |   | +----+ +----+ |     +---------------+
| +----+ +-----+ +-------------------+          |   | +----+ +----+ |     | Newer Older   |
| +--+ +--+ +--+ | Newer Older Fit   |          |   | +-+ +-+ +-+   |     | Fit   Details |
+----------------+-------------------+----------+   +---------------+     +---------------+
```

## Stages

1. Shared code, store, server, and their tests.
2. Client library and CLI, with an end-to-end push test.
3. App: state, theme, Library, Viewer, Details, desktop layout, UX model declarations.
4. Phone shell.
5. Electron.
6. Documentation (`docs/protocol.md`, `docs/design.md`, `docs/debugging.md`, `docs/uxmodel-feedback.md`), a
   skill that tells sessions how to push, and CLAUDE.md's status section.

## Left out

- Deleting, pinning and comparing artifacts from the viewer.
- A live switch between shells, and iOS testing.
- Draco and KTX2 compression for glTF.

## Pressure test, 2026-12-20

Run by an agent with the plan and the code and no other context.

| Claim                                                                        | Result                                                                                                                                         | What changed                        |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| path.ux bundles from the submodule with its packages at our root             | survived, after `nstructjs` was added and `fs`, `path` and `electron` made external                                                            | dependencies                        |
| TypeScript 7 checks code that imports path.ux's source                       | survived, 0 errors                                                                                                                             |                                     |
| path.ux runs in Electron with no Node in the renderer                        | survived                                                                                                                                       |                                     |
| `switchEditor` keeps the outgoing editor's state                             | **broke for scroll**: the editor survives, its scroll does not                                                                                 | the Library saves its scroll        |
| `PanZoomPanOp` can be subclassed for one-finger pan with handover to a pinch | survived, but it needs a `PanZoomContainer`                                                                                                    | the image viewer extends that class |
| `api.notifyChange()` carries an outside change to widgets                    | survived                                                                                                                                       |                                     |
| A rename is atomic enough on Windows                                         | survived 1,500 commits under a reader; fails with an open handle or an existing target                                                         | queued commits, closed handles      |
| A sandboxed iframe cannot reach the app                                      | survived                                                                                                                                       |                                     |
| Host and Origin checks keep others out                                       | **partly broke**: another site could load a pushed `.js` with a script tag                                                                     | unguessable file addresses          |
| 5,000 versions index in under 2 s                                            | **broke** for synchronous reads (2.3 to 4.6 s), and for parallel reads just after the files were made (4.9 s); about 0.65 s in later processes | parallel reads, window first        |
| The session name can be found by session id                                  | survived as a lookup; two files can hold one id, and names change                                                                              | the key is the id, the name a label |
| Pushed text reaches the DOM only as `textContent`                            | **broke**: a path.ux button ran a script from its name                                                                                         | `plainLabel` and a CSP              |

Failing scenarios it found, all answered above: file paths that escape the store, multi-file HTML on a
phone, distinct files sharing an id, submodules filed under `vendor`, two servers on one store, no seeking
without Range, images too large for the zoom floor, notification permission for pushed HTML, two pushes
racing for one version, stalled uploads, 1 GB pushes filling memory, HTML and Markdown arriving without
their images, long lists, and links navigating the Electron window.

Not tested: Android's Back button, real phones, Windows Firewall, the three.js loaders, and drags that
cross an iframe.

## Built, 2026-12-20

### Changed from the plan

- **Command names.** `artifact.open(id)`, `artifact.newer()`, `artifact.older()`, `artifact.newest()`,
  `artifact.show_version(version)`, `artifact.step_version(dir)`, `artifact.download()`,
  `artifact.open_in_browser()`, `artifact.copy_name()`, `artifact.show_in_folder()`,
  `library.show_project(id)`, `library.all_projects()`, `view.zoom(dir)`, `view.fit()`,
  `view.actual_size()`, `view.drag`, `phone.back()`, `phone.details()`. Grouping by what they act on
  read better than putting all of them under `view.`.
- **One stage for pictures and models.** The image viewer does not extend `PanZoomContainer`. One
  `StageView` holds a `PanZoomTransform` for both, starts `view.drag` on a press and `PinchViewOp` on a
  second touch, and a model's zoom and pan go through `camera.setViewOffset`.
- **Project filter.** A row of tabs, one per project with its hue, hidden when there is only one.
- **The ramp.** Rows shrink by index to a floor. Near the floor a row may be slightly taller than the
  one above, since strictly shrinking rows ratcheted down to slivers.
- **Small pictures** are enlarged on the stage by whole steps, up to 4×, with square pixels.
- **Saved settings.** Follow and backdrop are kept in `localStorage`. The open artifact is in the
  address (`#project/session/name@version`). The project filter is not kept.
- **`plainLabel`** is written and tested, but nothing uses it: no pushed text reaches a path.ux
  widget. Titles, notes and names are set as `textContent` in the viewer's own elements.
- **Undo keys.** The simple framework binds Ctrl+Z and Ctrl+Shift+Z; the viewer removes them, since
  nothing it does can be undone.
- **Area names** are `artifact_library`, `artifact_viewer` and `artifact_details`, which are also
  the UX model's scopes.

### Checked

- `tsc`, `lintrix` and `prettier --check` are clean.
- 78 vitest tests pass: the store, the server, the CLI end to end, names, the ramp layout, the
  library model, times and sizes, Markdown sources, the page in Chromium (text never read as markup,
  follow on and off, refusals and keys, the HTML sandbox, project tabs, the phone's Back,
  reconnecting), and the UX model.
- The UX model reads with no problems, and no house rule is violated. What stays unverified is
  listed in `docs/uxmodel-feedback.md`.
- Screenshots of desktop light and dark and of a phone-sized window, with pictures, models,
  Markdown, HTML, text and unknown files.
- The Electron app, launched through playwright-core: it starts its server, a CLI push opens at
  once, the preload's bridge is there and Node is not, and navigation away is blocked.

### Not checked

- Real phones, Android's Back button, iOS, and a LAN connection through a firewall.
- PDF, video and audio in the page (the code is there; no sample was pushed).
- "Show in folder" itself, which opens a window on the desktop.
- A library of thousands of artifacts in the page; the store's index was timed, the ramp was not.
- Drags across a pushed page's frame, beyond the guard being in place.
