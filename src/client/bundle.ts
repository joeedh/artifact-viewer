import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { extensionOf } from "../shared/kinds";
import type { FileInfo } from "../shared/protocol";

/** Files to push as one artifact. */
export interface Bundle {
  entry: string;
  files: (FileInfo & { source: string })[];
  /** What was left out, in words for the person who ran the push. */
  warnings: string[];
}

const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);
const NAMES_FILES = /^(gltf|obj|mtl|html?|css|md|markdown)$/;

async function fileAt(source: string, path: string) {
  return { path, source, size: (await stat(source)).size };
}

function matches(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((m) => (m[1] ?? m[2] ?? "").trim());
}

/** The addresses of other files that a file of this type names. */
export function referencesIn(extension: string, text: string): string[] {
  switch (extension) {
    case "gltf": {
      const doc = JSON.parse(text) as Record<"buffers" | "images", { uri?: string }[] | undefined>;
      return [...(doc.buffers ?? []), ...(doc.images ?? [])].flatMap((x) => (x.uri ? [x.uri] : []));
    }
    case "obj":
      return matches(text, /^mtllib\s+(.+)$/gm);
    case "mtl":
      // a map line may put options, such as "-s 1 1 1", ahead of the file
      return matches(
        text,
        /^\s*(?:map_\w+|bump|disp|decal|refl|norm)\s+(?:-\w+(?:\s+[-\d.]+)*\s+)*(.+)$/gim
      );
    case "html":
    case "htm":
      return matches(text, /\b(?:src|href|poster)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi);
    case "css":
      return matches(text, /url\(\s*["']?([^"')]+)["']?\s*\)/gi);
    case "md":
    case "markdown":
      return [
        ...matches(text, /!\[[^\]]*\]\(\s*<?([^\s)>]+)/g),
        ...matches(text, /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi),
      ];
    default:
      return [];
  }
}

function localPath(reference: string): string | undefined {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference)) {
    return undefined;
  }
  const path = reference.split(/[?#]/)[0];
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Gathers one file, with the files in its folder that it names. */
async function bundleFile(source: string): Promise<Bundle> {
  const home = await realpath(dirname(source));
  const entry = basename(source);
  const files = [await fileAt(source, entry)];
  const warnings: string[] = [];
  const seen = new Set([entry.toLowerCase()]);

  for (let i = 0; i < files.length; i++) {
    const from = files[i];
    const extension = extensionOf(from.path);
    // a page it links to is its own document, and is not followed further
    if (i > 0 && !["mtl", "css"].includes(extension)) {
      continue;
    }
    // a text format this large is data, and reading it whole could exhaust memory
    if (!NAMES_FILES.test(extension) || from.size > 256 * 1024 * 1024) {
      continue;
    }
    for (const reference of referencesIn(extension, await readFile(from.source, "utf8"))) {
      const path = localPath(reference);
      if (!path) {
        continue;
      }
      const wanted = resolve(dirname(from.source), path);
      const real = await realpath(wanted).catch(() => undefined);
      const info = real ? await stat(real) : undefined;
      if (!real || !info?.isFile()) {
        if (!info?.isDirectory()) {
          warnings.push(`${from.path} names ${reference}, which does not exist.`);
        }
        continue;
      }
      // checked after links are followed, so one cannot lead out of the folder
      if (!real.startsWith(home + sep)) {
        warnings.push(
          `${from.path} names ${reference}, which is outside its folder. It was left out.`
        );
        continue;
      }
      const inside = relative(home, real).split(sep).join("/");
      if (!seen.has(inside.toLowerCase())) {
        seen.add(inside.toLowerCase());
        files.push({ path: inside, source: real, size: info.size });
      }
    }
  }
  return { entry, files, warnings };
}

async function bundleFolder(dir: string, entry: string | undefined): Promise<Bundle> {
  const found = await readdir(dir, { recursive: true, withFileTypes: true });
  const files: Bundle["files"] = [];
  for (const item of found) {
    const source = join(item.parentPath, item.name);
    const path = relative(dir, source).split(sep).join("/");
    // a link is not followed, since it can lead anywhere
    if (item.isFile() && !path.split("/").some((part) => SKIPPED_FOLDERS.has(part))) {
      files.push(await fileAt(source, path));
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const first = entry ?? (files.some((f) => f.path === "index.html") ? "index.html" : undefined);
  if (first === undefined || !files.some((f) => f.path === first)) {
    throw new Error(
      first === undefined
        ? `${dir} has no index.html. Name the file to open with --entry.`
        : `${dir} has no file ${first}.`
    );
  }
  return { entry: first, files, warnings: [] };
}

/** Gathers what to push for a path: a file with what it names, or a whole folder. */
export async function makeBundle(path: string, entry?: string): Promise<Bundle> {
  const source = resolve(path);
  const info = await stat(source).catch(() => undefined);
  if (info === undefined) {
    throw new Error(`There is no file ${path}.`);
  }
  return info.isDirectory() ? bundleFolder(source, entry) : bundleFile(source);
}
