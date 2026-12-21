import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

import { isActiveContent, mimeOf } from "../shared/kinds";
import { KEY_COOKIE, mayEnter, sameKey } from "./access";
import type { Store } from "./store";

const FOREVER = "private, max-age=31536000, immutable";

/** The app page runs only its own script, whatever text reaches its DOM. */
const APP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "font-src 'self' data:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export interface HttpOptions {
  store: Store;
  key: string;
  /** The folder of the built page. */
  webDir: string;
}

type Range = { start: number; end: number };

/** Reads a Range header for one span. Answers "bad" when it lies outside the file. */
export function parseRange(header: string | undefined, size: number): Range | "bad" | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (match[1] === "" && match[2] === "")) {
    return undefined;
  }
  const last = size - 1;
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === "" || match[2] === "" ? last : Math.min(Number(match[2]), last);
  return start > end || start > last ? "bad" : { start, end };
}

function plain(res: ServerResponse, status: number, text: string) {
  res.writeHead(status, {
    "Content-Type"          : "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: { path: string; size: number },
  headers: Record<string, string>
) {
  const range = parseRange(req.headers.range, file.size);
  if (range === "bad") {
    res.writeHead(416, { "Content-Range": `bytes */${file.size}` });
    res.end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: file.size - 1 };
  res.writeHead(range ? 206 : 200, {
    ...headers,
    "Accept-Ranges" : "bytes",
    "Content-Length": end - start + 1,
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${file.size}` } : {}),
  });
  if (req.method === "HEAD" || file.size === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(file.path, { start, end });
  // the headers have gone, so a file that vanished can only cut the answer short
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

/** Answers every plain HTTP request: the page, its files, and the artifacts. */
export function makeHttpHandler({ store, key, webDir }: HttpOptions) {
  // addressed by an unguessable token, so a sandboxed frame, which sends no cookie, can load them
  function artifactFile(req: IncomingMessage, res: ServerResponse, rest: string) {
    const slash = rest.indexOf("/");
    const path = rest
      .slice(slash + 1)
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    const file = slash > 0 ? store.resolveFile(rest.slice(0, slash), path) : undefined;
    if (!file) {
      plain(res, 404, "There is no such file.");
      return;
    }
    const mime = mimeOf(path);
    sendFile(req, res, file, {
      "Content-Type"               : mime,
      "Cache-Control"              : FOREVER,
      "X-Content-Type-Options"     : "nosniff",
      "Access-Control-Allow-Origin": "*",
      "Referrer-Policy"            : "no-referrer",
      ...(isActiveContent(mime)
        ? { "Content-Security-Policy": "sandbox allow-scripts allow-forms" }
        : {}),
    });
  }

  async function thumbnail(res: ServerResponse, token: string) {
    const path = store.resolveThumb(token);
    const data = path && (await readFile(path).catch(() => undefined));
    if (!data) {
      plain(res, 404, "There is no thumbnail.");
      return;
    }
    res.writeHead(200, {
      "Content-Type"          : "image/webp",
      "Cache-Control"         : FOREVER,
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  }

  async function page(res: ServerResponse, name: string) {
    const data = await readFile(join(webDir, name)).catch(() => undefined);
    if (data === undefined) {
      plain(res, 404, "Not found.");
      return;
    }
    const isHtml = name.endsWith(".html");
    res.writeHead(200, {
      "Content-Type"          : name.endsWith(".map") ? "application/json" : mimeOf(name),
      "Cache-Control"         : "no-cache",
      "X-Content-Type-Options": "nosniff",
      ...(isHtml
        ? { "Content-Security-Policy": APP_POLICY, "Referrer-Policy": "no-referrer" }
        : {}),
    });
    res.end(data);
  }

  async function answer(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      plain(res, 405, "Only GET is answered here.");
      return;
    }
    const url = new URL(req.url ?? "/", "http://viewer");
    const path = url.pathname;

    if (path.startsWith("/a/")) {
      artifactFile(req, res, path.slice(3));
    } else if (path.startsWith("/t/")) {
      await thumbnail(res, path.slice(3));
    } else if (!mayEnter(req, url, key)) {
      plain(res, 403, "This viewer needs its access key. Open the full address it printed.");
    } else if (sameKey(url.searchParams.get("key"), key)) {
      // moves the key out of the address, where history and screenshots would keep it
      url.searchParams.delete("key");
      res.writeHead(302, {
        "Location"     : path + url.search,
        "Cache-Control": "no-store",
        "Set-Cookie"   : `${KEY_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
      });
      res.end();
    } else if (path === "/health") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ app: "artifact-viewer" }));
    } else if (path === "/") {
      await page(res, "index.html");
    } else if (/^\/[a-z0-9][a-z0-9._-]*$/i.test(path)) {
      await page(res, path.slice(1));
    } else {
      plain(res, 404, "Not found.");
    }
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    answer(req, res).catch((error: unknown) => {
      // an address with a broken % escape is the caller's mistake
      const bad = error instanceof URIError || error instanceof TypeError;
      if (!bad) {
        console.error(error);
      }
      if (res.headersSent) {
        res.destroy();
      } else {
        plain(res, bad ? 400 : 500, bad ? "That address is malformed." : "The server failed.");
      }
    });
  };
}
