import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

import { extensionOf } from "../../shared/kinds";
import { fileUrl, type UpAxis, type VersionInfo } from "../../shared/protocol";

/** Things in a file and the names it gives them, in file order. */
export interface NamedParts<T> {
  readonly names: readonly (string | undefined)[];
  /** The place in `names` of each. The loader may make several of one. */
  readonly of: ReadonlyMap<T, number>;
}

export interface LoadedFile {
  readonly root: THREE.Object3D;
  readonly clips: THREE.AnimationClip[];
  readonly nodes: NamedParts<THREE.Object3D>;
  readonly materials: NamedParts<THREE.Material>;
}

/** Which way is up in a file that does not say. */
export function usualUp(path: string): UpAxis {
  return extensionOf(path) === "stl" ? "z" : "y";
}

/** Loads a model file of a version, with the files of the version that it names. */
export async function loadModelFile(version: VersionInfo, path: string): Promise<LoadedFile> {
  const url = fileUrl(version, path);
  switch (extensionOf(path)) {
    case "glb":
    case "gltf": {
      const gltf = await new GLTFLoader().loadAsync(url);
      return { root: gltf.scene, clips: gltf.animations, ...gltfNames(gltf) };
    }
    case "obj": {
      const loader = new OBJLoader();
      const folder = path.slice(0, path.lastIndexOf("/") + 1);
      const text = (await new THREE.FileLoader().loadAsync(url)) as string;
      const named = /^mtllib\s+(.+?)\s*$/m.exec(text)?.[1].replace(/^\.\//, "");
      const listed = version.files.find(
        (file) => extensionOf(file.path) === "mtl" && file.path.startsWith(folder)
      );
      // the list may be older than a file that a scene has just been given
      const library = listed?.path ?? (named === undefined ? undefined : folder + named);
      const materials =
        library === undefined
          ? undefined
          : await new MTLLoader().loadAsync(fileUrl(version, library)).catch(() => undefined);
      if (materials) {
        materials.preload();
        loader.setMaterials(materials);
      }
      const root = loader.parse(text);
      if (!materials) {
        root.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.material = plainMaterial(object.geometry as THREE.BufferGeometry);
          }
        });
      }
      return { root, clips: [], ...objNames(root) };
    }
    case "stl":
      return unnamed(solid(await new STLLoader().loadAsync(url)));
    case "ply": {
      const geometry = await new PLYLoader().loadAsync(url);
      if (geometry.index) {
        return unnamed(solid(geometry));
      }
      const colored = geometry.hasAttribute("color");
      const material = new THREE.PointsMaterial({
        size           : 2,
        sizeAttenuation: false,
        vertexColors   : colored,
        color          : colored ? 0xffffff : 0x2a3a40,
      });
      return unnamed(new THREE.Points(geometry, material));
    }
    default:
      throw new Error("The viewer cannot draw this type of model.");
  }
}

/** Frees everything that `root` holds on the graphics card. */
export function disposeAll(root: THREE.Object3D) {
  root.traverse((object) => {
    const { geometry } = object as THREE.Mesh;
    geometry?.dispose();
    for (const material of materialsOf(object)) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
        }
      }
      material.dispose();
    }
  });
}

export function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const { material } = object as { material?: THREE.Material | THREE.Material[] };
  return material === undefined ? [] : [material].flat();
}

// the loader changes the names it puts on the objects, so they are read from the file itself
function gltfNames({ parser, scene }: GLTF): Pick<LoadedFile, "nodes" | "materials"> {
  type Entries = { name?: string }[] | undefined;
  const json = parser.json as {
    nodes: Entries;
    materials: Entries;
    meshes?: { primitives: { material?: number }[] }[];
  };
  const nodes = new Map<THREE.Object3D, number>();
  const materials = new Map<THREE.Material, number>();
  scene.traverse((object) => {
    const from = parser.associations.get(object);
    if (from?.nodes !== undefined) {
      nodes.set(object, from.nodes);
    }
    // asked of the primitive, since a line's or a point's material is a new one that the loader
    // does not trace back to the file's
    const index = json.meshes?.[from?.meshes ?? -1]?.primitives[from?.primitives ?? 0]?.material;
    for (const material of index === undefined ? [] : materialsOf(object)) {
      materials.set(material, index!);
    }
  });
  return {
    nodes    : { names: (json.nodes ?? []).map((node) => node.name), of: nodes },
    materials: { names: (json.materials ?? []).map((one) => one.name), of: materials },
  };
}

function objNames(root: THREE.Object3D): Pick<LoadedFile, "nodes" | "materials"> {
  const names: string[] = [];
  const materials = new Map<THREE.Material, number>();
  for (const material of root.children.flatMap(materialsOf)) {
    // one material used by several objects comes as a copy for each
    const known = names.indexOf(material.name);
    materials.set(
      material,
      known >= 0 && material.name !== "" ? known : names.push(material.name) - 1
    );
  }
  return {
    nodes: {
      names: root.children.map((child) => child.name),
      of   : new Map(root.children.map((child, i) => [child, i])),
    },
    materials: { names, of: materials },
  };
}

/** A model of one mesh that came from no file. */
export function modelFrom(geometry: THREE.BufferGeometry): LoadedFile {
  return unnamed(solid(geometry));
}

function unnamed(root: THREE.Object3D): LoadedFile {
  return {
    root,
    clips    : [],
    nodes    : { names: [], of: new Map() },
    materials: { names: [], of: new Map() },
  };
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
