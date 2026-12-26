import { thumbUrl, fileUrl, type VersionInfo } from "../../../shared/protocol";
import type { Artifact, Project } from "../../model/library";
import { ago, fullTime } from "../../model/time";
import type { ThumbnailMaker } from "../../stage/thumbnails";
import { readText } from "../../stage/documents";
import { el } from "../parts";

const KIND_WORDS: Record<string, string> = {
  image   : "Picture",
  model   : "Model",
  text    : "Text",
  markdown: "Document",
  html    : "Web page",
  pdf     : "PDF",
  video   : "Video",
  audio   : "Sound",
  scene   : "Scene",
  other   : "File",
};

export function kindWord(version: VersionInfo) {
  return KIND_WORDS[version.kind];
}

/** One artifact in the library: its picture over its name and age. */
export class RampCellView {
  readonly element = el("button", "cell");
  private readonly picture = el("span", "picture");
  private readonly name = el("span", "name");
  private readonly project = el("span", "project");
  private readonly age = el("span", "age");
  private shown = "";

  constructor(
    readonly artifact: Artifact,
    private readonly thumbnails: ThumbnailMaker
  ) {
    const from = el("span", "from");
    from.append(this.project, this.age);
    this.element.append(this.picture, this.name, from);
    this.element.type = "button";
    this.element.dataset.artifactId = String(artifact.uid);
    this.element.setAttribute("role", "option");
  }

  update(project: Project, open: boolean) {
    const { artifact, element } = this;
    const version = artifact.newest;
    this.name.textContent = version.title;
    this.age.textContent = ago(version.time);
    this.project.textContent = project.label;
    this.project.style.setProperty("--hue", String(project.hue));
    element.classList.toggle("open", open);
    element.setAttribute("aria-selected", String(open));
    element.tabIndex = open ? 0 : -1;
    element.title = `${version.title}\n${project.label}, ${fullTime(version.time)}`;

    const key = `${version.token} ${version.thumb} ${version.thumbStep} ${version.thumbRevision}`;
    if (key !== this.shown) {
      this.shown = key;
      this.draw(version);
    }
  }

  place(x: number, y: number, width: number, height: number) {
    Object.assign(this.element.style, {
      left : `${x}px`,
      top  : `${y}px`,
      width: `${width}px`,
    });
    this.picture.style.height = `${height}px`;
    // a picture of a few pixels is drawn as squares here too, as the stage draws it
    const { width: own = Infinity } = this.artifact.newest;
    this.picture.classList.toggle("enlarged", width > own * 2);
  }

  private draw(version: VersionInfo) {
    this.thumbnails.request(this.artifact.id, version);
    if (version.thumb || version.kind === "image") {
      const img = el("img");
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      img.onerror = () => this.drawWord(version);
      img.src = version.thumb ? thumbUrl(version) : fileUrl(version);
      this.picture.replaceChildren(img);
      return;
    }
    this.drawWord(version);
    if (version.kind === "text" || version.kind === "markdown") {
      void this.drawText(version);
    }
  }

  private drawWord(version: VersionInfo) {
    this.picture.replaceChildren(el("span", "word", kindWord(version)));
  }

  // the first lines themselves, which tell two notes apart better than any sign for "text"
  private async drawText(version: VersionInfo) {
    const read = await readText(version, 700).catch(() => undefined);
    if (read?.text && this.shown.startsWith(version.token)) {
      this.picture.replaceChildren(el("span", "excerpt", read.text));
    }
  }
}
