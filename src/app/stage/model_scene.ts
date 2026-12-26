import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import type { VersionInfo } from "../../shared/protocol";
import { disposeAll, loadModelFile, usualUp } from "./model_load";

const FIELD_OF_VIEW = 32;
const FIRST_TURN = [0.6, 0.35] as const;

/** A model ready to draw: centred on the origin, scaled to a unit sphere, with Y up. */
export class ModelScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.01, 100);
  turn: readonly [number, number] = FIRST_TURN;
  readonly triangles: number;
  readonly points: number;
  /** The model's extent in its own units, along its own axes. */
  readonly extent: THREE.Vector3;
  private readonly mixer: THREE.AnimationMixer | undefined;

  private constructor(root: THREE.Object3D, clips: THREE.AnimationClip[], zUp: boolean) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root, true);
    if (box.isEmpty()) {
      throw new Error("This model holds nothing to draw.");
    }
    this.extent = box.getSize(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = sphere.radius || 1;

    const centred = new THREE.Group();
    centred.add(root);
    root.position.sub(sphere.center);
    const upright = new THREE.Group();
    upright.add(centred);
    upright.scale.setScalar(1 / radius);
    if (zUp) {
      upright.rotation.x = -Math.PI / 2;
    }
    this.scene.add(upright);

    let triangles = 0;
    let points = 0;
    root.traverse((object) => {
      const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      const count = geometry?.index?.count ?? geometry?.attributes.position?.count ?? 0;
      if (object instanceof THREE.Mesh) {
        triangles += count / 3;
      } else if (object instanceof THREE.Points) {
        points += count;
      }
    });
    this.triangles = Math.round(triangles);
    this.points = points;

    const key = new THREE.DirectionalLight(0xffffff, KEY_LIGHT.strength);
    key.position.set(...KEY_LIGHT.direction);
    this.scene.add(key);

    if (clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(root);
      this.mixer.clipAction(clips[0]).play();
    }
  }

  static async load(version: VersionInfo): Promise<ModelScene> {
    const { root, clips } = await loadModelFile(version, version.entry);
    const zUp = (version.up ?? usualUp(version.entry)) === "z";
    return new ModelScene(root, clips, zUp);
  }

  get animated() {
    return this.mixer !== undefined;
  }

  advance(seconds: number) {
    this.mixer?.update(seconds);
  }

  /** Draws into a view of this size, with the drawing scaled and moved inside it. */
  draw(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
    view = { scale: 1, x: 0, y: 0 }
  ) {
    const { camera } = this;
    camera.aspect = width / height;
    // the unit sphere just fits the view's shorter side
    const half = THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2);
    const narrow = Math.atan(Math.tan(half) * Math.min(1, camera.aspect));
    const distance = 1.04 / Math.sin(narrow);
    camera.near = Math.max(0.01, distance - 1.1);
    camera.far = distance + 1.1;

    const [yaw, pitch] = this.turn;
    camera.position.set(
      distance * Math.cos(pitch) * Math.sin(yaw),
      distance * Math.sin(pitch),
      distance * Math.cos(pitch) * Math.cos(yaw)
    );
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(width * view.scale, height * view.scale, -view.x, -view.y, width, height);
    renderer.render(this.scene, camera);
  }

  dispose() {
    disposeAll(this.scene);
    this.scene.environment?.dispose();
  }
}

/** How strong the light from all round is, and the key light, unless a scene says otherwise. */
export const ROOM_LIGHT = 0.7;
export const KEY_LIGHT = { direction: [2, 3, 2.5], strength: 1.6 } as const;

/** A renderer that draws on nothing, so the stage's backdrop shows round the model. */
export function makeRenderer(scene: THREE.Scene, stencil = false): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil });
  renderer.toneMapping = THREE.NeutralToneMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  scene.environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = ROOM_LIGHT;
  generator.dispose();
  return renderer;
}

export function dropRenderer(renderer: THREE.WebGLRenderer) {
  renderer.dispose();
  // a browser allows a page only a few contexts, and frees an unused one late
  renderer.forceContextLoss();
}
