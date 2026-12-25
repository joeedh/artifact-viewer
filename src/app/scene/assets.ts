import * as THREE from "three";

import { fileUrl, type VersionInfo } from "../../shared/protocol";
import { disposeAll, loadModelFile } from "../stage/model_load";
import { SceneModel } from "./model";

/** About how much memory a scene's models and pictures may take before the oldest are dropped. */
const MOST_BYTES = 512 * 1024 * 1024;

interface Held<T> {
  readonly ready: Promise<void>;
  value?: T;
  /** Why it could not be loaded. */
  error?: string;
  bytes: number;
  used: number;
}

/** The files a scene has loaded. Those not used for longest go first when there are too many. */
export class SceneAssets {
  private readonly models = new Map<string, Held<SceneModel>>();
  private readonly textures = new Map<string, Held<THREE.Texture>>();
  private uses = 0;
  private closed = false;

  constructor(
    private readonly version: VersionInfo,
    private readonly mostBytes = MOST_BYTES
  ) {}

  /** The name of one model of a scene. A model with new contents is another model. */
  static key(id: string, asset: string) {
    return `${id} ${asset}`;
  }

  model(key: string): Held<SceneModel> {
    return this.hold(this.models, key, async () => {
      const [id] = key.split(" ", 1);
      const file = await loadModelFile(this.version, key.slice(id.length + 1));
      const model = new SceneModel(key, id, file);
      return [model, model.bytes];
    });
  }

  texture(asset: string, flipY: boolean): Held<THREE.Texture> {
    return this.hold(this.textures, textureKey(asset, flipY), async () => {
      const texture = await new THREE.TextureLoader().loadAsync(fileUrl(this.version, asset));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      texture.flipY = flipY;
      const { width, height } = texture.image as HTMLImageElement;
      return [texture, (width * height * 16) / 3];
    });
  }

  /** The picture that `textureKey` names, once it has loaded. */
  textureAt(key: string): THREE.Texture | undefined {
    return this.textures.get(key)?.value;
  }

  /** Drops what was used longest ago, down to the limit, but nothing in `kept`. Answers if any went. */
  trim(kept: ReadonlySet<string>): boolean {
    let dropped = false;
    const all = [...this.entries()];
    let bytes = all.reduce((sum, [, , held]) => sum + held.bytes, 0);
    for (const [map, key, held] of all.sort((a, b) => a[2].used - b[2].used)) {
      if (bytes <= this.mostBytes) {
        break;
      }
      if (held.value && !kept.has(key)) {
        bytes -= held.bytes;
        free(held.value);
        map.delete(key);
        dropped = true;
      }
    }
    return dropped;
  }

  dispose() {
    this.closed = true;
    for (const [, , held] of this.entries()) {
      if (held.value) {
        free(held.value);
      }
    }
  }

  private *entries(): Generator<[Map<string, unknown>, string, Held<SceneModel | THREE.Texture>]> {
    for (const map of [this.models, this.textures] as Map<
      string,
      Held<SceneModel | THREE.Texture>
    >[]) {
      for (const [key, held] of map) {
        yield [map, key, held];
      }
    }
  }

  private hold<T extends SceneModel | THREE.Texture>(
    map: Map<string, Held<T>>,
    key: string,
    load: () => Promise<[T, number]>
  ): Held<T> {
    let held = map.get(key);
    if (!held) {
      const made: Held<T> = {
        bytes: 0,
        used : 0,
        ready: load().then(
          ([value, bytes]) => {
            if (this.closed) {
              free(value);
              return;
            }
            made.value = value;
            made.bytes = bytes;
          },
          (error: unknown) => {
            made.error = error instanceof Error ? error.message : String(error);
          }
        ),
      };
      held = made;
      map.set(key, held);
    }
    held.used = ++this.uses;
    return held;
  }
}

export function textureKey(asset: string, flipY: boolean) {
  return `${asset} ${flipY}`;
}

function free(value: SceneModel | THREE.Texture) {
  if (value instanceof SceneModel) {
    value.object.removeFromParent();
    value.surfaces.forEach((surface) => surface.dispose());
    disposeAll(value.object);
  } else {
    value.dispose();
  }
}
