/** What sort of viewer an artifact opens in. A scene is made step by step, so no file is one. */
export type Kind =
  "image" | "model" | "text" | "markdown" | "html" | "pdf" | "video" | "audio" | "scene" | "other";

const TYPES: Record<string, [Kind, string]> = {
  png : ["image", "image/png"],
  apng: ["image", "image/apng"],
  jpg : ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  webp: ["image", "image/webp"],
  gif : ["image", "image/gif"],
  avif: ["image", "image/avif"],
  bmp : ["image", "image/bmp"],
  ico : ["image", "image/x-icon"],
  svg : ["image", "image/svg+xml"],

  glb : ["model", "model/gltf-binary"],
  gltf: ["model", "model/gltf+json"],
  obj : ["model", "model/obj"],
  stl : ["model", "model/stl"],
  ply : ["model", "application/octet-stream"],

  md      : ["markdown", "text/markdown; charset=utf-8"],
  markdown: ["markdown", "text/markdown; charset=utf-8"],
  html    : ["html", "text/html; charset=utf-8"],
  htm     : ["html", "text/html; charset=utf-8"],
  pdf     : ["pdf", "application/pdf"],

  mp4 : ["video", "video/mp4"],
  webm: ["video", "video/webm"],
  mov : ["video", "video/quicktime"],
  mp3 : ["audio", "audio/mpeg"],
  wav : ["audio", "audio/wav"],
  ogg : ["audio", "audio/ogg"],
  flac: ["audio", "audio/flac"],
  m4a : ["audio", "audio/mp4"],

  css : ["text", "text/css; charset=utf-8"],
  js  : ["text", "text/javascript; charset=utf-8"],
  mjs : ["text", "text/javascript; charset=utf-8"],
  json: ["text", "application/json; charset=utf-8"],
  xml : ["text", "application/xml; charset=utf-8"],

  wasm : ["other", "application/wasm"],
  woff2: ["other", "font/woff2"],
  bin  : ["other", "application/octet-stream"],
};

const PLAIN_TEXT = new Set(
  (
    "txt log csv tsv yaml yml toml ini cfg conf diff patch sh bash ps1 bat py rb rs go c h cc cpp " +
    "hpp cxx hlsl glsl wgsl vert frag comp java kt swift ts tsx jsx sql lua mtl cmake jsonl"
  ).split(" ")
);

/** The lower-case extension of `path`, without its dot, or "". */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function kindOf(path: string): Kind {
  const ext = extensionOf(path);
  return Object.hasOwn(TYPES, ext) ? TYPES[ext][0] : PLAIN_TEXT.has(ext) ? "text" : "other";
}

export function mimeOf(path: string): string {
  const ext = extensionOf(path);
  if (Object.hasOwn(TYPES, ext)) {
    return TYPES[ext][1];
  }
  return PLAIN_TEXT.has(ext) ? "text/plain; charset=utf-8" : "application/octet-stream";
}

/** Whether a browser would run script in a file of this type when it is opened as a page. */
export function isActiveContent(mime: string): boolean {
  return /^(text\/html|image\/svg\+xml|application\/xml|text\/xml|application\/xhtml)/.test(mime);
}
