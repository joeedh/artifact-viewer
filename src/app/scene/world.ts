import * as THREE from "three";

import { extensionOf } from "../../shared/kinds";
import type { UpAxis, VersionInfo } from "../../shared/protocol";
import type {
  MaterialState,
  ModelSource,
  NodeState,
  NoteAnchor as Pin,
  Patch,
  Vec3,
} from "../../shared/scene";
import { KEY_LIGHT, dropRenderer, makeRenderer, ROOM_LIGHT } from "../stage/model_scene";
import { usualUp } from "../stage/model_load";
import { modelOf } from "./addresses";
import { anchorOf, type Surroundings } from "./anchors";
import { SceneAssets, textureKey } from "./assets";
import {
  axesOf,
  eyeOf,
  frame,
  frameSpot,
  NO_OFFSET,
  orbitOf,
  reach,
  toDrawing,
  type Direction,
  type Orbit,
  type Ray,
} from "./camera";
import type { Look, MaterialLook, NodeLook, NoteAnchor, NoteLook, Part, RenderLook } from "./look";
import { isDrawn, type Drawn, type MeshPart } from "./mesh_part";
import type { NodePart, SceneModel } from "./model";
import { pick, placeOf, type Place } from "./pick";
import type { MeshField } from "./shape";
import { arraysOf, shapesOf } from "./shape_looks";
import type { SceneState } from "./state";
import { linear, type Surface } from "./surface";

/** A scene's files in a three.js scene. It works out the look of a state, and draws a look. */
export class World {
  readonly renderer: THREE.WebGLRenderer;
  /** The look last shown. */
  shown: Look | undefined;
  /** Called when a file has loaded or failed. Looks made before it are out of date. */
  onload: () => void = () => {};

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly key = new THREE.DirectionalLight();
  /** Holds the models in the scene's own axes. */
  private readonly root = new THREE.Group();
  private readonly assets: SceneAssets;
  private readonly waiting = new Set<Promise<void>>();
  private bounds = new THREE.Box3();
  private boundsAreOld = true;

  constructor(
    version: VersionInfo,
    readonly up: UpAxis
  ) {
    this.assets = new SceneAssets(version);
    // wide lines need the stencil
    this.renderer = makeRenderer(this.scene, true);
    this.scene.add(this.root, this.key);
    if (up === "z") {
      this.root.rotation.x = -Math.PI / 2;
    }
  }

  /** Starts loading what a state needs. Answers whether all of it is here, or has failed. */
  load(state: SceneState): boolean {
    const needed = [
      ...Object.entries(state.models).map(([id, source]) => this.assets.model(id, source)),
      ...arraysOf(state).map((asset) => this.assets.array(asset)),
      ...mapsOf(state).map(([asset, flipY]) => this.assets.texture(asset, flipY)),
    ];
    const loading = needed.filter((held) => held.value === undefined && held.error === undefined);
    for (const { ready } of loading) {
      if (!this.waiting.has(ready)) {
        this.waiting.add(ready);
        void ready.then(() => {
          this.waiting.delete(ready);
          this.onload();
        });
      }
    }
    return loading.length === 0;
  }

  /** Waits until all that a state needs is here, or has failed. */
  async ready(state: SceneState): Promise<void> {
    while (!this.load(state)) {
      await Promise.race(this.waiting);
    }
  }

  /**
   * Drops files over the memory limit, but none that the look on screen or `states` use. Answers
   * whether any went, which puts the looks made before out of date.
   */
  trim(states: readonly SceneState[]): boolean {
    const kept = new Set(this.shown?.models);
    for (const { map } of this.shown?.surfaces.values() ?? []) {
      kept.add(map ?? "");
    }
    for (const { shape } of this.shown?.shapes.values() ?? []) {
      kept.add(shape.key);
    }
    for (const state of states) {
      Object.entries(state.models).forEach(([id, source]) => kept.add(SceneAssets.key(id, source)));
      arraysOf(state).forEach((asset) => kept.add(asset));
      mapsOf(state).forEach(([asset, flipY]) => kept.add(textureKey(asset, flipY)));
    }
    return this.assets.trim(kept);
  }

  /** Works out every value of a state whose files are here. `shown` must be shown again after. */
  look(state: SceneState, aspect: number): Look {
    const problems: string[] = [];
    const models = this.modelsOf(state, problems);
    const nodes = this.nodeLooks(state, models, problems);
    const surfaces = this.surfaceLooks(state, models, problems);
    const shownModels = new Set([...models.values()].map(({ key }) => key));
    this.place(shownModels, nodes);
    const { looks: shapes, tints } = this.shapesOf(state, models, problems);
    this.place(shownModels, nodes, shapes);
    const { orbit, spot } = this.resolveCamera(state, models, aspect, problems);
    return {
      models: shownModels,
      nodes,
      surfaces,
      shapes,
      tints,
      render: this.renderLook(state),
      orbit,
      ...(spot ? { spot } : {}),
      notes: this.noteLooks(state, models, problems),
      problems,
    };
  }

  /** The models of a state whose files are here, by id. */
  modelsOf(state: SceneState, problems: string[] = []): Map<string, SceneModel> {
    const models = new Map<string, SceneModel>();
    for (const [id, source] of Object.entries(state.models)) {
      const { value, error } = this.assets.model(id, source);
      if (value) {
        value.stand(source.up ?? ("asset" in source ? usualUp(source.asset) : this.up), this.up);
        models.set(id, value);
      } else if (error !== undefined) {
        problems.push(`The model "${id}" could not be loaded: ${error}`);
      }
    }
    return models;
  }

  /** The fields of a state's meshes that fit them. */
  fieldsOf(state: SceneState): ReadonlyMap<MeshPart, readonly MeshField[]> {
    return this.shapesOf(state, this.modelsOf(state), []).fields;
  }

  /** The place that a ray meets first in the drawing of `state`, which is on screen. */
  pick(ray: Ray, state: SceneState): Place | undefined {
    const hit = pick(this.root, ray);
    return hit && placeOf(hit, this.modelsOf(state).values(), this.fieldsOf(state));
  }

  /** Follows a place as the drawing of `state` moves. */
  anchorAt(pin: Pin, state: SceneState): NoteAnchor | undefined {
    const anchor = anchorOf(pin, this.around(state, this.modelsOf(state), []));
    return typeof anchor === "string" ? undefined : anchor;
  }

  /** A camera on the given side that shows everything in the look on screen. */
  frameAll(direction: Direction, aspect: number): Orbit {
    return frame(this.corners(this.root.children, true), direction, aspect);
  }

  /** The least and greatest corner round what `object` draws, or round all that is visible. */
  boundsOf(object?: THREE.Object3D): THREE.Box3 | undefined {
    const box = new THREE.Box3().setFromArray(
      object ? this.corners([object], false) : this.corners(this.root.children, true)
    );
    return box.isEmpty() ? undefined : box;
  }

  /** Changes the scene to `look`. */
  show(look: Look) {
    this.place(look.models, look.nodes, look.shapes);
    for (const key of look.models) {
      const model = this.assets.modelAt(key);
      for (const surface of model?.surfaces ?? []) {
        surface.show(
          look.surfaces.get(surface) ?? surface.base,
          (map) => this.assets.textureAt(map),
          look.shapes.get(model!.meshes.get(surface.mesh)!)
        );
      }
    }
    const { render } = look;
    this.renderer.toneMappingExposure = render.exposure;
    this.renderer.setClearColor(new THREE.Color(...render.background), render.backgroundAlpha);
    this.scene.environmentIntensity = ROOM_LIGHT * render.environment;
    this.key.position.set(...render.key);
    this.key.intensity = KEY_LIGHT.strength * render.keyStrength;
    this.shown = look;
  }

  /** Draws the look on screen from `orbit`, into a picture of this size in CSS pixels. */
  draw(orbit: Orbit, width: number, height: number, offset = NO_OFFSET) {
    const { camera } = this;
    const { right, up, back } = axesOf(orbit.yaw, orbit.pitch);
    camera.position.set(...eyeOf(orbit));
    // from the axes and not lookAt, which has no answer for a camera straight above
    const axes = [right, up, back].map((axis) => new THREE.Vector3(...axis));
    camera.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(axes[0], axes[1], axes[2])
    );

    camera.aspect = width / height;
    camera.fov = THREE.MathUtils.radToDeg(Math.atan(reach(orbit.fov, camera.aspect).up) * 2);
    [camera.near, camera.far] = this.depths(camera.position, axes[2], orbit.distance);
    camera.setViewOffset(
      width * offset.scale,
      height * offset.scale,
      -offset.x,
      -offset.y,
      width,
      height
    );
    this.renderer.render(this.scene, camera);
  }

  /** How many triangles the look on screen has, hidden ones too. */
  get triangles(): number {
    return [...(this.shown?.models ?? [])].reduce(
      (sum, key) => sum + (this.assets.modelAt(key)?.triangles ?? 0),
      0
    );
  }

  dispose() {
    this.onload = () => {};
    this.assets.dispose();
    this.scene.environment?.dispose();
    dropRenderer(this.renderer);
  }

  private nodeLooks(
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    problems: string[]
  ) {
    const looks = new Map<Part<NodeLook>, NodeLook>();
    for (const [address, node] of Object.entries(state.nodes)) {
      const part = this.find(address, state, models, problems);
      if (part) {
        looks.set(part, nodeLook(part.base, node));
      }
    }
    return looks;
  }

  private surfaceLooks(
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    problems: string[]
  ) {
    for (const address of Object.keys(state.materials)) {
      const model = models.get(modelOf(address));
      if (model ? !model.materials.has(address) : !(modelOf(address) in state.known)) {
        problems.push(`There is no material "${address}".`);
      }
    }
    for (const address of [...models.values()].flatMap((model) => withoutLines(model, state))) {
      problems.push(`"width" is for lines that a file holds, and "${address}" has none.`);
    }
    for (const [asset, flipY] of mapsOf(state)) {
      const { error } = this.assets.texture(asset, flipY);
      if (error !== undefined) {
        problems.push(`The picture "${asset.slice(33)}" could not be loaded.`);
      }
    }
    const looks = new Map<Part<MaterialLook>, MaterialLook>();
    for (const [id, model] of models) {
      const flipY = flipsMaps(state.models[id]);
      for (const surface of model.surfaces) {
        const changes = changesTo(surface, state);
        if (changes) {
          looks.set(surface, materialLook(surface.base, changes, flipY));
        }
      }
    }
    return looks;
  }

  private shapesOf(state: SceneState, models: ReadonlyMap<string, SceneModel>, problems: string[]) {
    const find = (address: string) => this.find(address, state, models, problems);
    return shapesOf(state, models, this.assets, find, problems);
  }

  private renderLook({ render }: SceneState): RenderLook {
    return {
      exposure       : render.exposure ?? 1,
      background     : render.background === undefined ? [0, 0, 0] : linear(render.background),
      backgroundAlpha: render.background === undefined ? 0 : 1,
      environment    : render.environment ?? 1,
      key: render.key
        ? (new THREE.Vector3(...toDrawing(render.key.direction, this.up))
            .normalize()
            .toArray() as Vec3)
        : (new THREE.Vector3(...KEY_LIGHT.direction).normalize().toArray() as Vec3),
      keyStrength    : render.key?.strength ?? 1,
    };
  }

  private resolveCamera(
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    aspect: number,
    problems: string[]
  ): Pick<Look, "orbit" | "spot"> {
    const { camera, direction } = state;
    if ("position" in camera) {
      return { orbit: orbitOf(camera, this.up) };
    }
    if ("radius" in camera) {
      // the step may have moved what the spot is on
      this.scene.updateMatrixWorld(true);
      const spot = anchorOf(camera.frame, this.around(state, models, problems));
      if (typeof spot === "object") {
        return { orbit: frameSpot(spot.rest, camera.radius, direction, camera.margin), spot };
      }
      if (spot !== undefined) {
        problems.push(`The camera has no spot to frame. ${spot}`);
      }
      return { orbit: this.frameAll(direction, aspect) };
    }
    const named = [camera.frame].flat();
    const parts = named.flatMap((address) =>
      address === "all" ? [] : (this.find(address, state, models, problems) ?? [])
    );
    const framed = parts.length > 0 && !named.includes("all");
    const points = framed
      ? this.corners(
          parts.map(({ object }) => object),
          false
        )
      : this.corners(this.root.children, true);
    return { orbit: frame(points, direction, aspect, camera.margin) };
  }

  private noteLooks(
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    problems: string[]
  ) {
    const looks = new Map<string, NoteLook>();
    const around = this.around(state, models, problems);
    if (Object.keys(state.notes).length > 0) {
      this.scene.updateMatrixWorld(true);
    }
    for (const [id, { at, text }] of Object.entries(state.notes)) {
      if (!at || text === undefined) {
        problems.push(`The note "${id}" has no "${at ? "text" : "at"}".`);
        continue;
      }
      const anchor = anchorOf(at, around);
      if (typeof anchor === "string") {
        problems.push(`The note "${id}" has no place. ${anchor}`);
      } else if (anchor) {
        looks.set(id, { text, anchor, opacity: 1 });
      }
    }
    return looks;
  }

  private around(
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    problems: string[]
  ): Surroundings {
    return {
      up      : this.up,
      root    : this.root,
      find    : (address) => this.find(address, state, models, problems),
      meshOf: (object) =>
        [...models.values()].map(({ meshes }) => meshes.get(object)).find(Boolean),
      middleOf: (object) =>
        this.boundsOf(object)?.getCenter(new THREE.Vector3()).toArray() as Vec3 | undefined,
    };
  }

  private find(
    address: string,
    state: SceneState,
    models: ReadonlyMap<string, SceneModel>,
    problems: string[]
  ): NodePart | undefined {
    const id = modelOf(address);
    const part = models.get(id)?.nodes.get(address);
    // a model that is loading, has failed or was taken away is not the address's fault
    const missing = models.has(id) || !(id in state.known);
    const problem = `There is nothing at "${address}".`;
    if (!part && missing && !problems.includes(problem)) {
      problems.push(problem);
    }
    return part;
  }

  /** Puts the models in the scene, moves their nodes and gives their meshes their arrays. */
  private place(models: Look["models"], nodes: Look["nodes"], shapes?: Look["shapes"]) {
    const objects = new Set<THREE.Object3D>();
    for (const key of models) {
      const model = this.assets.modelAt(key);
      if (!model) {
        continue;
      }
      objects.add(model.object);
      for (const mesh of shapes ? model.meshes.values() : []) {
        if (mesh.show(shapes!.get(mesh) ?? mesh.base)) {
          this.boundsAreOld = true;
        }
      }
      for (const part of model.nodes.values()) {
        if (part.show(nodes.get(part) ?? part.base)) {
          this.boundsAreOld = true;
        }
      }
    }
    for (const object of [...this.root.children]) {
      if (!objects.delete(object)) {
        object.removeFromParent();
        this.boundsAreOld = true;
      }
    }
    for (const object of objects) {
      this.root.add(object);
      this.boundsAreOld = true;
    }
  }

  /** The corners of the boxes round what `objects` draw, three numbers for each. */
  private corners(objects: readonly THREE.Object3D[], visibleOnly: boolean): number[] {
    this.scene.updateMatrixWorld(true);
    const points: number[] = [];
    const corner = new THREE.Vector3();
    const visit = (object: THREE.Object3D) => {
      if (visibleOnly && !object.visible) {
        return;
      }
      if (isDrawn(object)) {
        const { min, max } = boxOf(object);
        for (let i = 0; i < 8 && min.x <= max.x; i++) {
          corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
          points.push(...corner.applyMatrix4(object.matrixWorld).toArray());
        }
      }
      object.children.forEach(visit);
    };
    objects.forEach(visit);
    return points;
  }

  // as near together as the scene allows, since overlays need all the depth precision there is
  private depths(eye: THREE.Vector3, back: THREE.Vector3, distance: number): [number, number] {
    if (this.boundsAreOld) {
      this.bounds = new THREE.Box3().setFromArray(this.corners(this.root.children, true));
      this.boundsAreOld = false;
    }
    if (this.bounds.isEmpty()) {
      return [distance / 100, distance * 100];
    }
    const { min, max } = this.bounds;
    let near = Infinity;
    let far = 0;
    for (let i = 0; i < 8; i++) {
      const depth =
        (eye.x - (i & 1 ? max.x : min.x)) * back.x +
        (eye.y - (i & 2 ? max.y : min.y)) * back.y +
        (eye.z - (i & 4 ? max.z : min.z)) * back.z;
      near = Math.min(near, depth);
      far = Math.max(far, depth);
    }
    near = Math.max(near * 0.99, distance / 1000);
    return [near, Math.max(far * 1.01, near * 2)];
  }
}

function boxOf(object: Drawn): THREE.Box3 {
  // a mesh that is bent by bones, or drawn many times, has a box of its own
  if (object instanceof THREE.SkinnedMesh || object instanceof THREE.InstancedMesh) {
    object.boundingBox ?? object.computeBoundingBox();
    return object.boundingBox!;
  }
  const geometry = object.geometry as THREE.BufferGeometry;
  geometry.boundingBox ?? geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

// glTF puts a picture's first row at the top of the surface, and the other formats at the bottom
function flipsMaps(source: ModelSource | undefined): boolean {
  return !source || !("asset" in source) || !["glb", "gltf"].includes(extensionOf(source.asset));
}

/** The pictures a state puts on surfaces, and whether each is flipped. */
function mapsOf(state: SceneState): [string, boolean][] {
  const materials = Object.entries(state.materials);
  const nodes = Object.entries(state.nodes).map(([a, node]) => [a, node.material] as const);
  return [...materials, ...nodes].flatMap(([address, material]) =>
    material?.map ? [[material.map.asset, flipsMaps(state.models[modelOf(address)])]] : []
  );
}

function nodeLook(base: NodeLook, node: Partial<NodeState>): NodeLook {
  const { visible, position, rotation, scale } = node;
  return {
    visible   : visible ?? base.visible,
    position  : position ?? base.position,
    quaternion: rotation === undefined ? base.quaternion : quaternionOf(rotation),
    scale:
      scale === undefined ? base.scale : typeof scale === "number" ? [scale, scale, scale] : scale,
  };
}

function quaternionOf(rotation: NonNullable<NodeState["rotation"]>): NodeLook["quaternion"] {
  const made = new THREE.Quaternion();
  if (rotation.length === 4) {
    made.set(...rotation).normalize();
  } else {
    const [x, y, z] = rotation.map((angle) => THREE.MathUtils.degToRad(angle));
    // about X first and Z last, which three.js calls ZYX
    made.setFromEuler(new THREE.Euler(x, y, z, "ZYX"));
  }
  return made.toArray() as NodeLook["quaternion"];
}

/** The addresses in a model that a state gives a width, though nothing there is a line. */
function withoutLines({ surfaces, materials, nodes }: SceneModel, state: SceneState): string[] {
  const lines = surfaces.filter(({ mesh }) => mesh instanceof THREE.Line);
  const asked = [
    ...Object.entries(state.materials).filter(([address]) => materials.has(address)),
    ...Object.entries(state.nodes)
      .filter(([address]) => nodes.has(address))
      .map(([address, { material }]) => [address, material] as const),
  ];
  return asked.flatMap(([address, material]) => {
    const has = lines.some(
      (line) => line.materialAddress === address || line.nodeAddresses.includes(address)
    );
    return material?.width === undefined || has ? [] : [address];
  });
}

/** What a state sets on a surface, the strongest value of each kind; or undefined for nothing. */
function changesTo(surface: Surface, state: SceneState): Patch<MaterialState> | undefined {
  const own =
    surface.materialAddress === undefined ? undefined : state.materials[surface.materialAddress];
  const set = [own, ...surface.nodeAddresses.map((address) => state.nodes[address]?.material)];
  const changes = Object.assign({}, ...set) as Patch<MaterialState>;
  return Object.keys(changes).length > 0 ? changes : undefined;
}

function materialLook(
  base: MaterialLook,
  changes: Patch<MaterialState>,
  flipY: boolean
): MaterialLook {
  const { color, emissive, overlay, map } = changes;
  return {
    // the file's own color would tint a picture that a step puts there
    color    : color ? linear(color) : map ? [1, 1, 1] : base.color,
    emissive : emissive ? linear(emissive) : base.emissive,
    opacity  : changes.opacity ?? base.opacity,
    metalness: changes.metalness ?? base.metalness,
    roughness: changes.roughness ?? base.roughness,
    wireframe: changes.wireframe ?? base.wireframe,
    unlit    : changes.unlit ?? base.unlit,
    overlay  : Number(overlay ?? base.overlay),
    width    : changes.width ?? base.width,
    map      : map ? textureKey(map.asset, flipY) : base.map,
    physical : changes.metalness !== undefined || changes.roughness !== undefined,
  };
}
