import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

import { extensionOf } from "../../shared/kinds";
import { fileUrl, type VersionInfo } from "../../shared/protocol";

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

    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2, 3, 2.5);
    this.scene.add(key);

    if (clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(root);
      this.mixer.clipAction(clips[0]).play();
    }
  }

  static async load(version: VersionInfo): Promise<ModelScene> {
    const { root, clips } = await loadRoot(version);
    const zUp = (version.up ?? (extensionOf(version.entry) === "stl" ? "z" : "y")) === "z";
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
    this.scene.traverse((object) => {
      const { geometry, material } = object as THREE.Mesh;
      geometry?.dispose();
      for (const one of [material].flat().filter(Boolean)) {
        for (const value of Object.values(one)) {
          if (value instanceof THREE.Texture) {
            value.dispose();
          }
        }
        one.dispose();
      }
    });
    this.scene.environment?.dispose();
  }
}

/** A renderer that draws on nothing, so the stage's backdrop shows round the model. */
export function makeRenderer(scene: ModelScene): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.toneMapping = THREE.NeutralToneMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  scene.scene.environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.scene.environmentIntensity = 0.7;
  generator.dispose();
  return renderer;
}

export function dropRenderer(renderer: THREE.WebGLRenderer) {
  renderer.dispose();
  // a browser allows a page only a few contexts, and frees an unused one late
  renderer.forceContextLoss();
}

type Loaded = { root: THREE.Object3D; clips: THREE.AnimationClip[] };

async function loadRoot(version: VersionInfo): Promise<Loaded> {
  const url = fileUrl(version);
  switch (extensionOf(version.entry)) {
    case "glb":
    case "gltf": {
      const gltf = await new GLTFLoader().loadAsync(url);
      return { root: gltf.scene, clips: gltf.animations };
    }
    case "obj": {
      const loader = new OBJLoader();
      const library = version.files.find((file) => extensionOf(file.path) === "mtl");
      if (library) {
        const materials = await new MTLLoader().loadAsync(fileUrl(version, library.path));
        materials.preload();
        loader.setMaterials(materials);
      }
      const root = await loader.loadAsync(url);
      if (!library) {
        root.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.material = plainMaterial(object.geometry as THREE.BufferGeometry);
          }
        });
      }
      return { root, clips: [] };
    }
    case "stl":
      return { root: solid(await new STLLoader().loadAsync(url)), clips: [] };
    case "ply": {
      const geometry = await new PLYLoader().loadAsync(url);
      if (geometry.index) {
        return { root: solid(geometry), clips: [] };
      }
      const colored = geometry.hasAttribute("color");
      const material = new THREE.PointsMaterial({
        size           : 2,
        sizeAttenuation: false,
        vertexColors   : colored,
        color          : colored ? 0xffffff : 0x2a3a40,
      });
      return { root: new THREE.Points(geometry, material), clips: [] };
    }
    default:
      throw new Error("The viewer cannot draw this type of model.");
  }
}

function plainMaterial(geometry: THREE.BufferGeometry) {
  const colored = geometry.hasAttribute("color");
  return new THREE.MeshStandardMaterial({
    color       : colored ? 0xffffff : 0xb4bcc0,
    vertexColors: colored,
    roughness   : 0.55,
    metalness   : 0,
    side        : THREE.DoubleSide,
  });
}

function solid(geometry: THREE.BufferGeometry) {
  if (!geometry.hasAttribute("normal")) {
    geometry.computeVertexNormals();
  }
  return new THREE.Mesh(geometry, plainMaterial(geometry));
}
