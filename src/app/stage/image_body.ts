import type { PanZoomTransform } from "path.ux";

import { fileUrl, type VersionInfo } from "../../shared/protocol";
import { el } from "../editors/parts";
import type { StageBody } from "./stage_view";

// past this zoom a picture's pixels are shown as squares, so they can be told apart
const SHARP_FROM = 2;
// an SVG that names no size
const NO_SIZE = { width: 512, height: 512 };

/** A picture on the stage, which the browser scales. */
export class ImageBody implements StageBody {
  private constructor(
    readonly element: HTMLImageElement,
    readonly size: { width: number; height: number }
  ) {
    Object.assign(element.style, {
      position       : "absolute",
      left           : "0",
      top            : "0",
      width          : `${size.width}px`,
      height         : `${size.height}px`,
      maxWidth       : "none",
      transformOrigin: "0 0",
      pointerEvents  : "none",
    });
  }

  static async load(version: VersionInfo): Promise<ImageBody> {
    const img = el("img");
    img.alt = version.title;
    img.decoding = "async";
    img.src = fileUrl(version);
    await img.decode().catch(() => {
      // a huge picture can be shown and still refuse to decode ahead of time
      if (!img.complete || img.naturalWidth === 0) {
        throw new Error("This picture is damaged, or of a type the browser cannot show.");
      }
    });
    const { naturalWidth: width, naturalHeight: height } = img;
    return new ImageBody(img, width > 0 && height > 0 ? { width, height } : NO_SIZE);
  }

  place(t: PanZoomTransform) {
    this.element.style.transform = t.toCSS();
    const sharp = t.scale * window.devicePixelRatio >= SHARP_FROM;
    this.element.style.imageRendering = sharp ? "pixelated" : "auto";
  }

  describe() {
    return `${this.size.width} × ${this.size.height}`;
  }

  dispose() {
    this.element.src = "";
  }
}
