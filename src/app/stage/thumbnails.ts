import { fileUrl, type VersionInfo } from "../../shared/protocol";
import { dropRenderer, makeRenderer, ModelScene } from "./model_scene";

/** The longer side of a thumbnail, in pixels. */
const SIZE = 640;
const MAX_IMAGE = 80 * 1024 * 1024;
const MAX_MODEL = 100 * 1024 * 1024;

/** The step that a picture of a scene shows, and how many edits the scene has had. */
interface Moment {
  step: number;
  revision: number;
}

type Send = (id: string, version: number, base64: string, at?: Moment) => void;

/**
 * Makes small pictures of images and models, one at a time, and sends them to the server, which
 * keeps them for every device.
 */
export class ThumbnailMaker {
  private readonly asked = new Set<string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly send: Send) {}

  /** Asks for a thumbnail of `version`, unless it has one, or has been asked for before. */
  request(id: string, version: VersionInfo) {
    const limit = { image: MAX_IMAGE, model: MAX_MODEL }[version.kind as string];
    if (
      limit === undefined ||
      version.thumb ||
      version.bytes > limit ||
      this.asked.has(version.token)
    ) {
      return;
    }
    this.asked.add(version.token);
    this.queue = this.queue
      .then(async () => {
        const canvas = await (version.kind === "image" ? drawImage(version) : drawModel(version));
        this.send(id, version.version, await encode(canvas));
      })
      .catch((error: unknown) => console.warn(`No thumbnail for ${id}:`, error));
  }

  /** Sends a picture of a scene, which the scene draws itself. */
  offer(id: string, version: number, at: Moment, canvas: HTMLCanvasElement) {
    encode(canvas).then(
      (data) => this.send(id, version, data, at),
      (error: unknown) => console.warn(`No thumbnail for ${id}:`, error)
    );
  }
}

async function drawImage(version: VersionInfo): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = fileUrl(version);
  await img.decode();
  const width = img.naturalWidth || 512;
  const height = img.naturalHeight || 512;
  const scale = Math.min(1, SIZE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const g = canvas.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function drawModel(version: VersionInfo): Promise<HTMLCanvasElement> {
  const model = await ModelScene.load(version);
  const renderer = makeRenderer(model.scene);
  try {
    renderer.setSize(SIZE, SIZE, false);
    model.draw(renderer, SIZE, SIZE);
    // copied in the same task, before the browser clears the drawing
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    canvas.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
    return canvas;
  } finally {
    model.dispose();
    dropRenderer(renderer);
  }
}

async function encode(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.82));
  if (!blob || blob.type !== "image/webp") {
    throw new Error("this browser cannot write WebP");
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
