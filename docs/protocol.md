# Protocol and access

How a program talks to the viewer, and who may. The types are in `src/shared/protocol.ts`. The
plans give the reasons: `docs/plans/2026-12-20-artifact-viewer.md` for the whole, and
`docs/plans/2026-12-24-scene-protocol.md` for 3D scenes.

## Finding the viewer

- The server writes `<root>/server.json` (pid, port) while it runs. `<root>` is
  `~/.artifact-viewer`, or `ARTIFACT_VIEWER_HOME`.
- The default port is 7787. If it is taken the server tries the next 20.
- `artifact status` says whether a viewer is running and where.

## Messages

- Endpoint `/ws`. Text frames are JSON; binary frames are file bytes.
- First message: `hello { role: "publisher" | "viewer", project?, session? }`, answered by
  `welcome { protocol }`. The protocol version is 1.
- A viewer then gets `reach { lan, tailscale? }` and `snapshot { artifacts }`, and
  `artifact { artifact }` after each push or thumbnail.
- `reach` says whether the server listens beyond this machine, and, when it does and Tailscale has
  given the machine an address in 100.64.0.0/10, that address with the key. The page's "Connect
  over Tailscale" (View menu) shows it as a QR code. It is looked up at each hello, so Tailscale
  started after the viewer shows up when the page reloads.
- **Small push:** `push { ref, name, filename, text | base64, title?, note?, up? }`.
- **Large push:** `push { ref, name, files: [{ path, size }], entry }`, then each file's bytes in
  order, as binary frames cut anywhere. One upload at a time per connection.
- `project` and `session` in a push override the ones given in `hello`.
- Replies: `pushed { ref, id, version, unchanged }` or `error { ref?, code, message }`. Codes:
  `bad-message`, `bad-path`, `too-large`, `busy`, `timeout`, `not-allowed`, `not-found`, `conflict`,
  `no-viewer`, `failed`.
- A viewer may send `thumb { id, version, data }`, a WebP in base64 of at most 256 KB. The first
  one for a version is kept. For a scene it also says which `step` it shows, and a later step's
  replaces it.

## 3D scenes

A scene is an artifact that an agent adds steps to. Each step is a JSON patch to the scene, and the
steps are kept in order. `skills/show-scene/steps.md` lists what a step may hold, and
`src/shared/scene_check.ts` checks it. `artifact scene help` lists the commands.

**From an agent**, which names a scene by `name` and `version`, with `project` and `session` as in a push:

- `scene-new { ref, name, title?, note?, up? }` → `scene { ref, id, version }`. A name in use gets a
  new version. A name holds either scenes or pushed files, never both.
- `scene-asset { ref, name, version, files, entry }`, then the bytes as in a large push →
  `asset { ref, asset }`. A step uses the file as `{ "asset": "<digest>/<entry>" }`.
- `scene-step { ref, name, version, step, expect? }` → `stepped { ref, index }`, counted from 1. `expect`
  is the number the step should get. If the same step has that number already, the answer is the
  same again, so a resend is harmless. Anything else is a `conflict`.
- `scene-edit { ref, name, version, at, step, expect? }` → `edited { ref, steps, title? }` replaces step `at`. With
  `remove: true` in place of `step` it takes the step away, and the numbers of those after it go down by one.
  - `expect` is how many steps the scene has now. If it has another number, that is a `conflict`.
  - The answer says how many steps there are and the title of the step that went. The same step again changes nothing.
  - The last step that is left cannot be removed.
- `ask { ref, name, version, what: "shot" | "inspect", step?, at?, width?, height?, notes?, comment? }` →
  `answer { ref, report, bytes }`, then the PNG's bytes in binary frames for a shot. The reports' types
  are in `src/shared/scene_report.ts`.
  - `comment` is a comment's number. The shot is of its step through its view, with its place marked, and takes the view's
    size unless one is given. It goes with neither `step` nor `inspect`, and only with the version it is about.
  - `at`, from 0 to 1, is a moment in the step's transition, as a share of its time. It goes with neither `comment` nor `inspect`.
  - The report repeats the comment's number and `at`. A page that is too old to know one of them leaves it out, and the
    server then asks the next page.

**From a page:**

- `hello` may say `shell: "electron" | "desktop" | "phone"` and `visible`, and `visible { visible }` follows
  each change. Only a page that gives its `shell` is asked questions.
- `scene-open { id, version, from, once? }` → `scene-log { id, version, from, steps, total }`, in parts, and
  then `scene-step { id, version, index, step }` for each new step. A step may arrive twice; its index
  tells. With `once` only the log comes.
- **After an edit** the scene has another `revision`, which is the number of its edits. Left out, it is 0.
  - `scene-open`, `scene-log`, `scene-step`, `ask`, `thumb`, and `comment` name the revision they are about, and so does a page's
    report. An artifact's version has `thumbRevision` beside `thumbStep`.
  - The pages that have the scene open get the whole `scene-log` again. Its first part has `edits`, a list of
    `{ at, removed? }`, from which a page works out where the step on its screen has gone.
  - A page that asks from a later step with an old revision gets the log from step 1.
  - A question is about one revision. If an edit comes before the answer, the server asks once more.
- `ask { ref, id, version, what, step, at?, width, height, notes, comment? }` comes from the server, with the whole comment, and the page answers
  `answer { ref, report, bytes }` and the bytes, or `answer { ref, error }`.

**Whom the server asks:** visible pages before hidden ones, and among those the ones with the scene open
first. Phones come last. After 10 seconds it asks another page too, and after 45 it gives up. With no page open
it answers `no-viewer` at once.

**Comments** are what the user says about a scene. They belong to its name and not to one version, are counted
from 1, and are only ever added to. The types are in `src/shared/scene_comment.ts`.

- A page sends `comment { ref, id, key, comment }` → `commented { ref, number }`. The same `key` again answers the same number,
  so a resend is harmless. A page sends again when its connection was lost before the answer came.
- A comment is stored with the step and revision it was written on. Whenever the server gives it out, it works out the
  step's number now. `changed: true` says that this step, or one before it, was replaced or removed since. The rule is `movedBy` in
  `src/shared/scene_edits.ts`.
- A comment's `view` holds the camera's target in the scene's own axes, and its angles in radians.
- After the `scene-log` a page gets `comments { id, comments, delivered, read, listening }`, then `comment-added { id, comment }`
  and `comment-state { id, delivered, read, listening }` for each change. With `once` it gets none of these.
- An agent sends `scene-listen { ref, name, after?, wait? }` → `heard { ref, comments }`. `after` is the number of the last comment
  it has read, and `wait` a number of seconds.
  - With comments to give it answers at once. Otherwise it waits for the next one, or until the time runs out, and then the
    list is empty.
  - A second agent that waits on the same scene ends the first one's wait with `conflict`. A `wait` of 0 does not.
- Then `scene-delivered { name, to }`, which gets no answer, says that the comments up to `to` have been printed.
- A comment comes again, with `again: true`, until an agent's `after` says that it was read.
- `from` is `this-computer` or `another-device`, by the local check below. It is a hint and no proof.
- `artifact scene listen` does all of this. It takes 45 seconds without a ping for a lost connection, and then tries to connect
  for 5 minutes.

**On disk**, a scene's version holds `steps.jsonl`, `edits.jsonl`, `assets.jsonl` and `files/<digest>/`. A line of `edits.jsonl` is
`{ time, after, at, step }`, or has `removed: true` in place of `step`, where `after` counts the lines that `steps.jsonl` had then. The comments
are in `comments.jsonl`, beside the versions' folders. The `.jsonl` files are only ever added to.

## Limits

- A scene: 5,000 steps of at most 256 KB each, 64 MB of steps and edits, and 4 GB of files. A step can be removed
  from a full scene. A picture: 16 to
  4,096 pixels a side.
- Comments: 1,000 a scene, each at most 2,000 characters, and 16 KB with its view.
- 1 GB per push, 2,000 files, 16 MB per frame.
- Titles and names at most 200 characters, notes at most 4,000.
- An upload that is silent for 30 seconds is dropped, and so is one whose connection closes.

## Paths

- The server checks every path in a push and never reads a path a client names. A client sends
  bytes.
- Refused: `..`, absolute paths, `\`, `:`, control and reserved characters, Windows device names,
  trailing dots or spaces, and two paths that differ only by case.

## Addresses

- The page: `/`. Health: `/health`.
- A file of a version: `/a/<token>/<path>`. The token is 128 random bits made for that version and
  sent only over the socket.
- A thumbnail: `/t/<token>`.

## Who may connect

- A request from this machine is trusted when its socket is loopback, its Host is `localhost`,
  `127.0.0.1` or `[::1]`, and it carries no forwarding header (`Forwarded`, `X-Forwarded-For`,
  `X-Forwarded-Host`, `X-Real-IP`, `Via`).
- Anything else needs the access key in `<root>/key`, as `?key=` or the `artifact_viewer_key`
  cookie.
- On `/ws`, an `Origin` header, when present, must match `Host`.
- File addresses (`/a/...`) need no key: the token is the permission, since a sandboxed frame
  sends no cookie.
- The server listens on loopback only. `--lan` (with `pnpm serve` or the Electron app) listens on
  every interface and prints each address with its key, which is how a phone connects.
- `pnpm start --cdp` opens the Chrome DevTools Protocol on `127.0.0.1:17787`, for a debugger or
  Playwright's `connectOverCDP`. It asks for no key and gives full control of the window, so it stays
  on loopback with `--lan` too. It is off without the flag.

## Caveats

- **A comment is text that an agent may act on**, and whoever can open the viewer can write one: any program on this
  machine, and anything that has the key. Other websites and pushed HTML cannot. An agent should change the scene
  and explain, and ask the user in the conversation before it does anything else that a comment asks for.
- **A local proxy defeats the local check** if it rewrites Host to a loopback name and adds no
  forwarding header. Anything reaching the viewer through it is treated as local.
- **Cookies ignore ports.** Any other server on `127.0.0.1` or on the LAN address can read the key
  cookie a browser holds for the viewer.
- **Over the LAN the page is plain http.** The key and the artifacts cross the network unencrypted,
  and browsers give an http page no clipboard, so "Copy name" is refused there.
- A firewall may block the LAN port. Not yet tried with a real phone.
