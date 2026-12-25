import * as THREE from "three";

import { fileUrl, type VersionInfo } from "../../shared/protocol";
import type { MeshArrays, ModelSource } from "../../shared/scene";
import { loadModelFile, modelFrom } from "../stage/model_load";
import { SceneModel } from "./model";
import { parseNpy, type NumberArray } from "./npy";
import { geometryFrom, Shape, type MeshNumbers } from "./shape";

/** About how much memory a scene's models and pictures may take before the oldest are dropped. */
const MOST_BYTES = 512 * 1024 * 1024;

type Asset = SceneModel | THREE.Texture | NumberArray | Shape;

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
  private readonly arrays = new Map<string, Held<NumberArray>>();
  private readonly shapes = new Map<string, Held<Shape>>();
  private uses = 0;
  private closed = false;

  constructor(
    private readonly version: VersionInfo,
    private readonly mostBytes = MOST_BYTES
  ) {}

  /** The name of one model of a scene. A model with new contents is another model. */
  static key(id: string, source: ModelSource) {
    return `${id} ${"asset" in source ? source.asset : JSON.stringify(namesIn(source.mesh))}`;
  }

  model(id: string, source: ModelSource): Held<SceneModel> {
    const key = SceneAssets.key(id, source);
    return this.hold(this.models, key, async () => {
      const file =
        "asset" in source
          ? await loadModelFile(this.version, source.asset)
          : modelFrom(geometryFrom(await this.numbers(source.mesh)));
      const model = new SceneModel(key, id, file);
      return [model, model.bytes];
    });
  }

  /** The model that `key` names, once it has loaded. */
  modelAt(key: string): SceneModel | undefined {
    return this.models.get(key)?.value;
  }

  array(asset: string): Held<NumberArray> {
    return this.hold(this.arrays, asset, async () => {
      const answer = await fetch(fileUrl(this.version, asset));
      if (!answer.ok) {
        throw new Error(`The viewer's server answered ${answer.status}.`);
      }
      const array = parseNpy(await answer.arrayBuffer());
      return [array, array.values.byteLength];
    });
  }

  /** An array that has loaded. Throws an error in words if it has not. */
  arrayAt(asset: string): NumberArray {
    const { value, error = "It has not loaded." } = this.array(asset);
    if (!value) {
      throw new Error(`"${asset.slice(33)}" could not be read. ${error}`);
    }
    return value;
  }

  /** The arrays of `mesh`, all of which have loaded. */
  numbersAt(mesh: MeshArrays): MeshNumbers {
    return Object.fromEntries(namesIn(mesh).map(([name, asset]) => [name, this.arrayAt(asset)]));
  }

  /** A mesh's arrays worked out as `key` names them, by `make` if they are not there yet. */
  shape(key: string, make: () => Shape): Shape {
    let held = this.shapes.get(key);
    if (!held) {
      const value = make();
      held = { ready: Promise.resolve(), value, bytes: value.bytes, used: 0 };
      this.shapes.set(key, held);
    }
    held.used = ++this.uses;
    return held.value!;
  }

  private async numbers(mesh: MeshArrays): Promise<MeshNumbers> {
    await Promise.all(namesIn(mesh).map(([, asset]) => this.array(asset).ready));
    return this.numbersAt(mesh);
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

  private *entries(): Generator<[Map<string, unknown>, string, Held<Asset>]> {
    const maps = [this.shapes, this.models, this.textures, this.arrays];
    for (const map of maps as Map<string, Held<Asset>>[]) {
      for (const [key, held] of map) {
        yield [map, key, held];
      }
    }
  }

  private hold<T extends Asset>(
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

/** The assets of a mesh made from arrays, in an order of their own. */
export function namesIn(mesh: MeshArrays): [string, string][] {
  return Object.entries(mesh)
    .map(([name, { asset }]): [string, string] => [name, asset])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

function free(value: Asset) {
  if ("dispose" in value) {
    value.dispose();
  }
}
