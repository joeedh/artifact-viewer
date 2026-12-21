import { fileUrl, type VersionInfo } from "../../shared/protocol";

/** Resolves an address in a Markdown file against the files pushed with it. */
export function resolveMarkdownSource(version: VersionInfo, source: string): string | undefined {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(source)) {
    // a picture on the web would tell its server who reads the document
    return source.startsWith("data:image/") ? source : undefined;
  }
  const base = new URL(version.entry, "http://pushed/");
  let path: string;
  try {
    path = decodeURIComponent(new URL(source, base).pathname.slice(1));
  } catch {
    return undefined;
  }
  return version.files.some((f) => f.path === path) ? fileUrl(version, path) : undefined;
}
