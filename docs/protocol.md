# Protocol and access

How a program talks to the viewer, and who may. The types are in `src/shared/protocol.ts`. The
plan (`docs/plans/2026-12-20-artifact-viewer.md`) gives the reasons.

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
  `bad-message`, `bad-path`, `too-large`, `busy`, `timeout`, `not-allowed`, `failed`.
- A viewer may send `thumb { id, version, data }`, a WebP in base64 of at most 256 KB. The first
  one for a version is kept.

## Limits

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

- **A local proxy defeats the local check** if it rewrites Host to a loopback name and adds no
  forwarding header. Anything reaching the viewer through it is treated as local.
- **Cookies ignore ports.** Any other server on `127.0.0.1` or on the LAN address can read the key
  cookie a browser holds for the viewer.
- **Over the LAN the page is plain http.** The key and the artifacts cross the network unencrypted,
  and browsers give an http page no clipboard, so "Copy name" is refused there.
- A firewall may block the LAN port. Not yet tried with a real phone.
