import { DocumentSession, UIBase, type ContextLike, type RichTextEditor } from "path.ux";
import {
  markdownDocFromText,
  MarkdownProvider,
  type MdDoc,
} from "path.ux/scripts/widgets/richtext/markdown";

import { fileUrl, type VersionInfo } from "../../shared/protocol";
import { el } from "../editors/parts";
import { fileSize } from "../model/time";
import { resolveMarkdownSource } from "./markdown_source";

// the kinds that are read or played rather than looked at on the stage

const TEXT_LIMIT = 2 * 1024 * 1024;

const DOCUMENT_CSS = `
[data-richtext-toolbar] { display: none !important; }
.md-image img { max-height: 70vh; width: auto; }
`;

/** A document on show, with what the status line says of it. */
export interface DocumentView {
  readonly element: HTMLElement;
  readonly status: string;
  dispose?(): void;
}

/** Reads a text file's start, and whether that was all of it. */
export async function readText(version: VersionInfo, limit: number) {
  const size = version.files.find((f) => f.path === version.entry)?.size ?? 0;
  if (size === 0) {
    return { text: "", whole: true };
  }
  const answer = await fetch(fileUrl(version), { headers: { Range: `bytes=0-${limit - 1}` } });
  if (!answer.ok) {
    throw new Error("The server no longer has this file.");
  }
  return { text: await answer.text(), whole: size <= limit };
}

export async function showText(version: VersionInfo): Promise<DocumentView> {
  const { text, whole } = await readText(version, TEXT_LIMIT);
  const element = el("pre", "text", text);
  element.tabIndex = 0;
  const lines = (text.match(/\n/g)?.length ?? 0) + (text.endsWith("\n") || text === "" ? 0 : 1);
  const count = `${lines.toLocaleString()} ${lines === 1 ? "line" : "lines"}`;
  return {
    element,
    status: whole
      ? count
      : `The first 2 MB of ${fileSize(version.bytes)}. Download it to see the rest.`,
  };
}

export async function showMarkdown(version: VersionInfo, ctx: unknown): Promise<DocumentView> {
  const { text, whole } = await readText(version, TEXT_LIMIT);
  const provider = new MarkdownProvider({
    // a picture that is not in the push is left blank rather than fetched
    resolveSrc : (source) => resolveMarkdownSource(version, source) ?? "data:,",
    // a plain picture: the library's own has handles to resize it, which a reader has no use for
    renderMedia: (image) => {
      const img = el("img");
      img.alt = image.alt;
      img.src = resolveMarkdownSource(version, image.src) ?? "data:,";
      return img;
    },
  });
  const editor = UIBase.constructElement<RichTextEditor<any, MdDoc>>("rich-text-x", ctx as never);
  editor.setAttribute("no-toolbar", "");
  // the editor hides its toolbar at its first update, which leaves it on view for a moment before
  editor.shadow.append(el("style", "", DOCUMENT_CSS));
  editor.readOnly = true;
  editor.session = new DocumentSession(
    markdownDocFromText(text),
    provider,
    (ctx as ContextLike).toolstack as never
  );
  editor.addEventListener("linkclick", (event) => {
    event.preventDefault();
    const { target } = (event as CustomEvent<{ target: string }>).detail;
    if (/^https?:/i.test(target)) {
      window.open(target, "_blank", "noopener,noreferrer");
    }
  });
  const element = el("div", "page");
  element.tabIndex = 0;
  element.append(editor);
  return {
    element,
    status : whole ? "" : "Only the first 2 MB are shown.",
    dispose: () => editor.remove(),
  };
}

export function showFrame(version: VersionInfo): DocumentView {
  const frame = el("iframe", "frame");
  frame.title = version.title;
  if (version.kind === "html") {
    // an origin of its own: it can run, and can reach neither this page nor the socket
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
  }
  frame.referrerPolicy = "no-referrer";
  frame.src = fileUrl(version);
  return {
    element: frame,
    status : fileSize(version.bytes),
    dispose: () => (frame.src = "about:blank"),
  };
}

export function showMedia(version: VersionInfo): DocumentView {
  const element = el(version.kind === "audio" ? "audio" : "video", "media");
  element.controls = true;
  element.preload = "metadata";
  element.src = fileUrl(version);
  return {
    element,
    status : fileSize(version.bytes),
    dispose: () => {
      element.pause();
      element.removeAttribute("src");
      element.load();
    },
  };
}

/** Says what a file is when the viewer has no way to show it. */
export function showNotice(heading: string, advice: string): DocumentView {
  const element = el("div", "notice");
  element.append(el("h2", "", heading), el("p", "", advice));
  return { element, status: "" };
}
