import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";

export const KEY_COOKIE = "artifact_viewer_key";

// a proxy that adds one of these is passing on someone else's request
const FORWARDING = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "via"];

/** Reads the access key under `root`, making one the first time. */
export async function loadKey(root: string): Promise<string> {
  const path = join(root, "key");
  try {
    const key = (await readFile(path, "utf8")).trim();
    if (key.length >= 32) {
      return key;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const key = randomBytes(24).toString("base64url");
  await writeFile(path, key + "\n", { mode: 0o600 });
  return key;
}

function hostName(host: string): string {
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
}

/**
 * Whether a request comes from this machine and was meant for it. The Host check stops a website
 * that points its own name at 127.0.0.1.
 */
export function isLocal(req: IncomingMessage): boolean {
  const from = req.socket.remoteAddress ?? "";
  const host = hostName((req.headers.host ?? "").toLowerCase());
  return (
    /^(127\.|::1$|::ffff:127\.)/.test(from) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(host) &&
    FORWARDING.every((name) => req.headers[name] === undefined)
  );
}

export function sameKey(offered: string | undefined | null, key: string): boolean {
  if (!offered) {
    return false;
  }
  const a = Buffer.from(offered);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      return part.slice(at + 1).trim();
    }
  }
  return undefined;
}

/** Whether a request may use the viewer: it is local, or it carries the key. */
export function mayEnter(req: IncomingMessage, url: URL, key: string): boolean {
  return (
    isLocal(req) ||
    sameKey(cookie(req, KEY_COOKIE), key) ||
    sameKey(url.searchParams.get("key"), key)
  );
}

/** Whether a socket was opened by the viewer's own page, or by a program, which sends no Origin. */
export function ownOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) {
    return true;
  }
  try {
    return new URL(origin).host === (req.headers.host ?? "").toLowerCase();
  } catch {
    return false;
  }
}
