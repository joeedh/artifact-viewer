/** The longest a slug may be, its hash included. */
export const SLUG_MAX = 80;

const HASH_LENGTH = 6;
const DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\.|$)/i;

/** A short, stable, non-cryptographic hash of `text`, in base 36. */
export function shortHash(text: string, length = HASH_LENGTH): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & b) + (a >>> 0);
  return n.toString(36).padStart(length, "0").slice(-length);
}

/**
 * Turns any text into one safe part of an artifact's id: lower case, `a-z 0-9 . _ -`, never a
 * Windows device name, and never starting or ending with a dot or a dash.
 *
 * Case and spaces are folded silently. Any other loss adds a hash of the original, so two names
 * that differ only in what was lost stay apart.
 */
export function slug(original: string): string {
  const folded = original.normalize("NFC").trim().toLowerCase().replace(/\s+/g, "-");
  const clean = folded
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+/, "")
    .replace(/[.-]+$/, "");
  const reserved = DEVICE_NAMES.test(clean);
  if (clean === folded && clean !== "" && clean.length <= SLUG_MAX && !reserved) {
    return clean;
  }

  const hash = shortHash(folded);
  const room = SLUG_MAX - HASH_LENGTH - 1;
  const kept = clean.slice(0, room).replace(/[.-]+$/, "");
  if (kept === "") {
    return hash;
  }
  // a device name is reserved whatever extension follows it, so the hash goes in front
  if (reserved) {
    return `${hash}-${kept}`;
  }
  // an extension stays last, so a name still shows what kind of file it was
  const dot = kept.lastIndexOf(".");
  return dot > 0 && kept.length - dot <= 6 && clean.length <= room
    ? `${kept.slice(0, dot)}-${hash}${kept.slice(dot)}`
    : `${kept}-${hash}`;
}

/** Why `path` may not be a file inside an artifact, or undefined when it may. */
export function badFilePath(path: string): string | undefined {
  if (path === "" || path.length > 400) {
    return "is empty or too long";
  }
  for (const part of path.split("/")) {
    if (part === "" || part === "." || part === "..") {
      return "has an empty, '.' or '..' part";
    }
    if (/[\x00-\x1f\x7f\\:*?"<>|]/.test(part)) {
      return "has a character that a file name cannot hold";
    }
    if (/[. ]$/.test(part) || DEVICE_NAMES.test(part) || part.length > 200) {
      return "has a part that Windows cannot store";
    }
  }
  return undefined;
}

/** Why a list of file paths cannot be stored together, or undefined when it can. */
export function badFileList(paths: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const path of paths) {
    const bad = badFilePath(path);
    if (bad !== undefined) {
      return `The path ${JSON.stringify(path.slice(0, 80))} ${bad}.`;
    }
    const key = path.normalize("NFC").toLowerCase();
    if (seen.has(key)) {
      return `Two files share the path ${JSON.stringify(path)}.`;
    }
    seen.add(key);
  }
  // a file cannot also be the folder of another file
  for (const key of seen) {
    for (let at = key.lastIndexOf("/"); at > 0; at = key.lastIndexOf("/", at - 1)) {
      if (seen.has(key.slice(0, at))) {
        return `The path ${JSON.stringify(key.slice(0, at))} is both a file and a folder.`;
      }
    }
  }
  return undefined;
}

/**
 * Pushed text made safe for a path.ux button, menu or tooltip, which set their text through
 * `innerHTML`. Without a `<` nothing in it can become an element.
 */
export function plainLabel(text: string): string {
  return text.replace(/</g, "‹").replace(/>/g, "›").replace(/&/g, "＆");
}
