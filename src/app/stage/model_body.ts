import type { PanZoomTransform } from "path.ux";
import type { WebGLRenderer } from "three";

import type { VersionInfo } from "../../shared/protocol";
import { prefersStillness } from "../core/shell";
import { dropRenderer, makeRenderer, ModelScene } from "./model_scene";
import type { StageBody } from "./stage_view";

// a drag across 400 pixels turns a model about half way round
export const TURN_RATE = Math.PI / 400;
const MAX_PITCH = Math.PI / 2 - 0.01;

/** A 3D model on the stage, on a turntable. It draws only when something has changed. */
export class ModelBody implements StageBody {
  readonly element: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private view = { scale: 1, x: 0, y: 0 };
  private size2 = { width: 0, height: 0 };
  private frame = 0;
  private lastTime = 0;
  private readonly plays: boolean;

  private constructor(private readonly model: ModelScene) {
    this.renderer = makeRenderer(model.scene);
    this.element = this.renderer.domElement;
    Object.assign(this.element.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    this.plays = model.animated && !prefersStillness();
  }

  static async load(version: VersionInfo): Promise<ModelBody> {
    return new ModelBody(await ModelScene.load(version));
  }

  get turn() {
    return this.model.turn;
  }
  set turn(turn: readonly [number, number]) {
    this.model.turn = turn;
    this.redraw();
  }

  turnBy(dx: number, dy: number) {
    const [yaw, pitch] = this.model.turn;
    const next = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch + dy * TURN_RATE));
    this.turn = [yaw - dx * TURN_RATE, next];
  }

  place(t: PanZoomTransform, width: number, height: number) {
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setPixelRatio(ratio);
      this.size2.width = 0;
    }
    if (width !== this.size2.width || height !== this.size2.height) {
      this.size2 = { width, height };
      this.renderer.setSize(width, height);
    }
    this.view = { scale: t.scale, x: t.pan[0], y: t.pan[1] };
    this.redraw();
  }

  describe() {
    const { triangles, points, extent } = this.model;
    const count =
      triangles > 0
        ? `${triangles.toLocaleString()} triangles`
        : `${points.toLocaleString()} points`;
    const size = [extent.x, extent.y, extent.z].map((n) => Number(n.toPrecision(3)));
    return `${count}, ${size.join(" × ")}`;
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.model.dispose();
    dropRenderer(this.renderer);
  }

  private redraw() {
    if (this.frame === 0 && this.size2.width > 0) {
      this.frame = requestAnimationFrame((time) => this.draw(time));
    }
  }

  private draw(time: number) {
    this.frame = 0;
    if (this.plays) {
      this.model.advance(Math.min((time - this.lastTime) / 1000, 0.1));
      this.lastTime = time;
    }
    this.model.draw(this.renderer, this.size2.width, this.size2.height, this.view);
    if (this.plays) {
      this.redraw();
    }
  }
}
