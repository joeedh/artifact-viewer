import type { VersionInfo } from "../../shared/protocol";
import type { Artifact, Library } from "./library";

/** What the stage can do with what it holds, as the viewer's part reports it. */
export interface StageFacts {
  zoomable: boolean;
  turnable: boolean;
  hasActualSize: boolean;
  zoom: number;
}

const NO_STAGE: StageFacts = { zoomable: false, turnable: false, hasActualSize: false, zoom: 1 };

/** Which artifact is open, and at which version. */
export class View {
  /** The open artifact, or -1. */
  artifact = -1;
  /** The open version's number, or 0 with nothing open. */
  version = 0;
  stage: StageFacts = NO_STAGE;

  constructor(private readonly library: Library) {}

  get current(): Artifact | undefined {
    return this.library.find(this.artifact);
  }

  get currentVersion(): VersionInfo | undefined {
    return this.current?.info.versions.find((v) => v.version === this.version);
  }

  /** The numbers of the open artifact's versions, the newest first. */
  get versions(): number[] {
    return (this.current?.info.versions ?? []).map((v) => v.version).reverse();
  }

  private get place() {
    return this.library.shown.findIndex((a) => a.uid === this.artifact);
  }

  /** The artifact `step` places down the shown list, where -1 is the next newer. */
  neighbour(step: -1 | 1): Artifact | undefined {
    const { shown } = this.library;
    // with the open one filtered out of the list, both steps lead to the list's newest
    return this.place < 0 ? shown[0] : shown[this.place + step];
  }

  get hasNewer() {
    return this.neighbour(-1) !== undefined;
  }
  get hasOlder() {
    return this.neighbour(1) !== undefined;
  }
  get isNewest() {
    return this.library.shown[0]?.uid === this.artifact;
  }
  get hasEarlierVersion() {
    return this.versions.some((v) => v < this.version);
  }
  get hasLaterVersion() {
    return this.versions.some((v) => v > this.version);
  }

  /** Whether the open version has a file to open or save. A scene has only its steps. */
  get hasFile() {
    return (this.currentVersion?.entry ?? "") !== "";
  }

  get zoomable() {
    return this.stage.zoomable;
  }
  get turnable() {
    return this.stage.turnable;
  }
  get hasActualSize() {
    return this.stage.hasActualSize;
  }
  get zoom() {
    return this.stage.zoom;
  }

  clearStage() {
    this.stage = NO_STAGE;
  }
}
