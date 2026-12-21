import { latest, type ArtifactInfo, type VersionInfo } from "../../shared/protocol";

const FIRST_HUE = 24;

/** An artifact as the page holds it. `uid` is a number of the page's own, for datapaths. */
export class Artifact {
  constructor(
    readonly uid: number,
    public info: ArtifactInfo,
    readonly project: number
  ) {}

  get id() {
    return this.info.id;
  }
  get name() {
    return this.info.name;
  }
  get newest(): VersionInfo {
    return latest(this.info);
  }
  get title() {
    return this.newest.title;
  }
  get time() {
    return this.newest.time;
  }
}

/** A project that has artifacts. */
export class Project {
  count = 0;
  /** A hue of the project's own, in degrees, which `Library` gives it. */
  hue = 0;

  constructor(
    readonly uid: number,
    readonly key: string,
    public label: string
  ) {}
}

/** Every artifact the server has, the most recent first, and which of them are shown. */
export class Library {
  artifacts: Artifact[] = [];
  /** The artifacts the project and the search leave, the most recent first. */
  shown: Artifact[] = [];
  projects: Project[] = [];
  /** False until the server has sent its list. */
  loaded = false;
  /** Counts changes to what is shown, so a widget can tell when to draw again. */
  revision = 0;

  private _project = -1;
  private _search = "";
  private nextUid = 1;

  constructor(private readonly changed: () => void = () => {}) {}

  /** The project shown alone, or -1 for all of them. */
  get project() {
    return this._project;
  }
  set project(uid: number) {
    this._project = this.projects.some((p) => p.uid === uid) ? uid : -1;
    this.refilter();
  }

  get search() {
    return this._search;
  }
  set search(text: string) {
    if (text !== this._search) {
      this._search = text;
      this.refilter();
    }
  }

  find(uid: number): Artifact | undefined {
    return this.artifacts.find((a) => a.uid === uid);
  }

  findId(id: string): Artifact | undefined {
    return this.artifacts.find((a) => a.id === id);
  }

  projectOf(artifact: Artifact): Project {
    return this.projects.find((p) => p.uid === artifact.project)!;
  }

  /** Takes the server's whole list, as it sends on every connection. */
  replaceAll(infos: ArtifactInfo[]) {
    const known = new Map(this.artifacts.map((a) => [a.id, a]));
    this.projects.forEach((project) => (project.count = 0));
    this.artifacts = infos.map((info) => this.take(info, known.get(info.id)));
    this.projects = this.projects.filter((project) => project.count > 0);
    this.loaded = true;
    this.sort();
  }

  /** Takes one artifact that is new or has changed. */
  upsert(info: ArtifactInfo): Artifact {
    const known = this.findId(info.id);
    if (known) {
      this.projectOf(known).count--;
    }
    const artifact = this.take(info, known);
    if (!known) {
      this.artifacts.push(artifact);
    }
    this.sort();
    return artifact;
  }

  private take(info: ArtifactInfo, known: Artifact | undefined): Artifact {
    let project = this.projects.find((p) => p.key === info.project.key);
    if (!project) {
      project = new Project(this.nextUid++, info.project.key, info.project.label);
      this.projects.push(project);
    }
    project.count++;
    project.label = info.project.label;
    if (known) {
      known.info = info;
      return known;
    }
    return new Artifact(this.nextUid++, info, project.uid);
  }

  private sort() {
    this.artifacts.sort((a, b) => b.time - a.time);
    const lastPush = new Map<number, number>();
    for (const artifact of this.artifacts) {
      if (!lastPush.has(artifact.project)) {
        lastPush.set(artifact.project, artifact.time);
      }
    }
    this.projects.sort((a, b) => (lastPush.get(b.uid) ?? 0) - (lastPush.get(a.uid) ?? 0));
    this.giveHues();
    if (this._project !== -1 && !this.projects.some((p) => p.uid === this._project)) {
      this._project = -1;
    }
    this.refilter();
  }

  // in the order the projects first pushed, so that a project keeps its hue as others come, and
  // each golden-angle step lands far from the hues before it
  private giveHues() {
    const firstPush = new Map<number, number>();
    for (const { project, info } of this.artifacts) {
      const before = firstPush.get(project) ?? Infinity;
      firstPush.set(project, Math.min(before, info.versions[0].time));
    }
    [...this.projects]
      .sort((a, b) => firstPush.get(a.uid)! - firstPush.get(b.uid)!)
      .forEach((project, i) => (project.hue = Math.round((FIRST_HUE + i * 137.508) % 360)));
  }

  private refilter() {
    const words = this._search.toLowerCase().split(/\s+/).filter(Boolean);
    this.shown = this.artifacts.filter(
      (a) =>
        (this._project === -1 || a.project === this._project) &&
        words.every((word) => searchText(a).includes(word))
    );
    this.revision++;
    this.changed();
  }
}

/** What a search looks in: the names, the title, the note and the kind. */
function searchText(artifact: Artifact): string {
  const { info, newest } = artifact;
  const parts = [info.name, newest.title, newest.note ?? "", newest.kind];
  return [...parts, info.project.label, info.session.label].join("\n").toLowerCase();
}
