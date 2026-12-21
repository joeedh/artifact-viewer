import { UIBase, type IContextBase } from "path.ux";

import { viewerCtx } from "../../ops/op_base";
import { addStyle, el, runTool } from "../parts";

const CSS = `
:host { display: flex; flex: none; gap: 4px; padding: 0 8px 8px; overflow-x: auto;
  background: var(--rail); scrollbar-width: none; }
button { flex: none; display: flex; align-items: center; gap: 6px; height: var(--row-height);
  padding: 0 10px; border: 0; border-radius: 4px; background: none; cursor: pointer;
  font-stretch: 86%; }
button:hover { background: var(--field); }
button[aria-pressed="true"] { background: var(--mark); color: var(--ink-on-mark); }
button[data-project-id]::before { content: ""; width: 9px; height: 9px; border-radius: 2px;
  background: hsl(var(--hue) var(--hue-fill)); }
.count { opacity: 0.75; font-variant-numeric: tabular-nums; }
`;

/** A tab for each project that has artifacts, the last pushed to first, and one for them all. */
export class ProjectTabs<CTX extends IContextBase = IContextBase> extends UIBase<CTX> {
  private shown = "";

  static define() {
    return { tagname: "artifact-projects-x", style: "viewer" };
  }

  constructor() {
    super();
    addStyle(this.shadow, CSS);
  }

  override init() {
    super.init();
    // raw-listener: a press on a tab runs a tool, declared as a family in the UX model
    this.addEventListener("click", (e) => {
      const tab = (e.composedPath()[0] as HTMLElement).closest("button");
      if (tab) {
        const id = tab.dataset.projectId;
        void runTool(
          this.ctx,
          id === undefined ? "library.all_projects()" : `library.show_project(id=${id})`
        );
      }
    });
  }

  override update() {
    super.update();
    const { library } = viewerCtx(this.ctx);
    const key = JSON.stringify([
      library.project,
      library.projects.map((p) => [p.uid, p.label, p.count]),
    ]);
    if (key === this.shown) {
      return;
    }
    this.shown = key;
    // with one project there is nothing to choose between. Not `hidden`, which ends the updates
    this.style.display = library.projects.length < 2 ? "none" : "";
    this.shadow.querySelectorAll("button").forEach((tab) => tab.remove());
    this.addTab("All", library.artifacts.length, library.project === -1).dataset.all = "";
    for (const project of library.projects) {
      const tab = this.addTab(project.label, project.count, library.project === project.uid);
      tab.dataset.projectId = String(project.uid);
      tab.style.setProperty("--hue", String(project.hue));
    }
  }

  private addTab(label: string, count: number, on: boolean) {
    const tab = el("button", "", label);
    tab.type = "button";
    tab.setAttribute("aria-pressed", String(on));
    tab.append(el("span", "count", String(count)));
    this.shadow.append(tab);
    return tab;
  }
}
UIBase.register(ProjectTabs);
