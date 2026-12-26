import { simple, UIBase, type DataAPI, type DataStruct, type IContextBase } from "path.ux";

import { fileUrl, type VersionInfo } from "../../../shared/protocol";
import type { SceneComment } from "../../../shared/scene_comment";
import { desktopShell } from "../../core/shell";
import { ToolPaths as T } from "../../core/toolpaths";
import type { Artifact } from "../../model/library";
import type { SceneComments } from "../../model/scene_comments";
import { ago, fileSize, fullTime } from "../../model/time";
import { viewerCtx } from "../../ops/op_base";
import { kindWord } from "../library/ramp_cell";
import { PART_FLAGS } from "../library/library_editor";
import { applyThemeVariables, bar, BASE_CSS, el, fillWithColumn, runTool } from "../parts";

const CSS = `
${BASE_CSS}
.details { flex: 1 1 0; min-height: 0; overflow-y: auto; padding: 14px 16px 20px;
  scrollbar-color: var(--edge) transparent; }
h2 { margin: 0 0 8px; font-size: 1.5em; line-height: 1.15; font-weight: 680; font-stretch: 84%;
  overflow-wrap: anywhere; }
h3 { margin: 20px 0 6px; font-size: 1em; font-weight: 650; }
.note { margin: 0 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0; }
dt { color: var(--ink-dim); }
dd { margin: 0; overflow-wrap: anywhere; }
ul { margin: 0 -8px; padding: 0; list-style: none; }
li > * { display: flex; justify-content: space-between; align-items: center; gap: 12px;
  width: 100%; min-height: var(--row-height); padding: 2px 8px; border: 0; border-radius: 4px;
  background: none; text-align: left; color: inherit; text-decoration: none; cursor: pointer; }
li > *:hover { background: var(--field); }
li > [aria-current="true"] { background: var(--mark); color: var(--ink-on-mark); }
li .dim { flex: none; opacity: 0.8; font-variant-numeric: tabular-nums; }
li > .comment { display: block; padding: 5px 8px; }
.comment .words { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
  white-space: pre-wrap; overflow-wrap: anywhere; }
.comment .about { color: var(--ink-dim); }
li .path { overflow-wrap: anywhere; min-width: 0; }
`;

const FILES_SHOWN = 200;
const ROWS = "[data-version], [data-comment]";

/** The open artifact's note, where it came from, its versions, the comments on it and its files. */
export class DetailsEditor<CTX extends IContextBase = IContextBase> extends simple.Editor<CTX> {
  static STRUCT = `
viewer.DetailsEditor {
}
`;

  private readonly details = el("div", "details");
  private shown = "";
  private nextAges = 0;

  static define() {
    return {
      tagname    : "artifact-details-x",
      areaname   : "artifact_details",
      uiname     : "Details",
      description: "The open artifact's note, versions, comments and files",
      icon       : -1,
      style      : "viewer",
      flag       : PART_FLAGS,
    };
  }

  static defineAPI(_api: DataAPI, st: DataStruct) {
    return st;
  }

  override init() {
    super.init();
    applyThemeVariables(this);
    const { container } = this;
    fillWithColumn(container, this.getDefault("Rail") as string);
    container.shadow.append(el("style", "", CSS), this.details);
    // raw-listener: a press on a version or a comment runs a tool, which the UX model declares
    this.details.addEventListener("click", (e) => {
      const { dataset } = (e.target as HTMLElement).closest<HTMLElement>(ROWS) ?? {};
      if (dataset?.version !== undefined) {
        void runTool(this.ctx, `artifact.show_version(version=${dataset.version})`);
      } else if (dataset?.comment !== undefined) {
        void runTool(this.ctx, `scene.go_to_comment(comment=${dataset.comment})`);
      }
    });

    const row = bar(container);
    Object.assign(row.style, { flexWrap: "wrap", padding: "8px 12px 12px" });
    row.tool(T.DOWNLOAD);
    row.tool(desktopShell() ? T.SHOW_IN_FOLDER : T.OPEN_IN_BROWSER);
    row.tool(T.COPY_NAME);
  }

  override update() {
    super.update();
    const { view, library, state } = viewerCtx(this.ctx);
    const artifact = view.current;
    const version = view.currentVersion;
    const { comments } = state;
    const fates = comments
      .on(artifact?.id)
      .map((comment) => `${comment.step} ${comment.changed} ${comments.fateOf(comment)}`);
    const key = version
      ? [version.token, view.versions.length, version.steps, ...fates].join("\n")
      : "";
    if (key === this.shown && Date.now() < this.nextAges) {
      return;
    }
    this.shown = key;
    this.nextAges = Date.now() + 20_000;
    if (!artifact || !version) {
      this.details.replaceChildren();
      return;
    }
    const { version: row, comment } = this.focusedRow?.dataset ?? {};
    this.details.replaceChildren(
      el("h2", "", version.title),
      ...(version.note ? [el("p", "note", version.note)] : []),
      facts(library.projectOf(artifact).label, artifact, version),
      ...versionList(artifact, version),
      ...commentList(comments, artifact, version),
      ...fileList(version)
    );
    // the list is made anew, and the keyboard goes on from where it was
    if (row !== undefined || comment !== undefined) {
      const same = row === undefined ? `[data-comment="${comment}"]` : `[data-version="${row}"]`;
      this.details.querySelector<HTMLElement>(same)?.focus({ preventScroll: true });
    }
  }

  private get focusedRow(): HTMLElement | null {
    return this.details.querySelector<HTMLElement>(":focus")?.closest(ROWS) ?? null;
  }

  override copy() {
    return UIBase.createElement(DetailsEditor.define().tagname) as DetailsEditor<CTX>;
  }
}

function facts(project: string, artifact: Artifact, version: VersionInfo) {
  const { info } = artifact;
  const size = version.width ? `, ${version.width} × ${version.height}` : "";
  const rows = [
    ["Project", project],
    ["Session", info.session.label],
    ["Name", info.name],
    ["Pushed", fullTime(version.time)],
    [kindWord(version), fileSize(version.bytes) + size],
    ...(version.steps === undefined ? [] : [["Steps", version.steps.toLocaleString()]]),
  ];
  const list = el("dl");
  for (const [term, value] of rows) {
    list.append(el("dt", "", term), el("dd", "", value));
  }
  return list;
}

function versionList(artifact: Artifact, open: VersionInfo) {
  const { versions } = artifact.info;
  if (versions.length < 2) {
    return [];
  }
  const list = el("ul");
  for (const version of versions.toReversed()) {
    const button = el("button");
    button.type = "button";
    button.dataset.version = String(version.version);
    button.setAttribute("aria-current", String(version === open));
    button.append(
      el("span", "", `Version ${version.version}`),
      el("span", "dim", ago(version.time))
    );
    const item = el("li");
    item.append(button);
    list.append(item);
  }
  return [el("h3", "", "Versions"), list];
}

function commentList(comments: SceneComments, { id }: Artifact, open: VersionInfo) {
  const said = comments.on(id);
  if (said.length === 0) {
    return [];
  }
  const list = el("ul");
  for (const comment of said.toReversed()) {
    const button = el("button", "comment");
    button.type = "button";
    button.dataset.comment = String(comment.number);
    button.title = "Show the scene as you saw it then";
    button.append(
      el("div", "words", comment.text),
      el("div", "about", aboutOf(comment, open, comments.fateOf(comment)))
    );
    const item = el("li");
    item.append(button);
    list.append(item);
  }
  return [el("h3", "", "Comments"), list];
}

function aboutOf(comment: SceneComment, open: VersionInfo, fate: string) {
  const { number, version, step, time, changed } = comment;
  const where = version === open.version ? "" : ` of version ${version}`;
  const since = changed ? ", changed since" : "";
  return `${number}. Step ${step}${where}${since}, ${ago(time)}. ${fate}.`;
}

function fileList(version: VersionInfo) {
  if (version.files.length < 2) {
    return [];
  }
  const list = el("ul");
  // a scene keeps each upload in a folder named by its digest, which says nothing to a person
  const hidden = version.kind === "scene" ? "0123456789abcdef0123456789abcdef/".length : 0;
  for (const file of version.files.slice(0, FILES_SHOWN)) {
    const link = el("a");
    link.href = fileUrl(version, file.path);
    link.target = "_blank";
    link.rel = "noopener";
    link.append(
      el("span", "path", file.path.slice(hidden)),
      el("span", "dim", fileSize(file.size))
    );
    const item = el("li");
    item.append(link);
    list.append(item);
  }
  const more = version.files.length - FILES_SHOWN;
  return [
    el("h3", "", "Files"),
    list,
    ...(more > 0 ? [el("p", "", `And ${more.toLocaleString()} more.`)] : []),
  ];
}

simple.Editor.register(DetailsEditor);
