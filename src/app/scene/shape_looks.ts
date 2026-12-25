import * as THREE from "three";

import type { ColorBy, MeshArrays, NodeState } from "../../shared/scene";
import { isShown } from "./anchors";
import { categoriesOf } from "./arrays";
import { namesIn, type SceneAssets } from "./assets";
import { CATEGORIES } from "./colormaps";
import type { LegendEntry } from "./legend";
import type { Look, TintNote } from "./look";
import { drawnIn, type MeshPart } from "./mesh_part";
import type { NodePart, SceneModel } from "./model";
import { fieldFrom, geometryFrom, Shape, type MeshField, type ShapeLook, type Tint } from "./shape";
import type { SceneState } from "./state";

// works out what a state does to the arrays of meshes: other data, and colors for values

const USUAL_WIDTH = 2;

interface Asked {
  /** The address that asks, for problems and the legend. */
  readonly address: string;
  readonly depth: number;
  readonly mesh: MeshPart;
  readonly model: SceneModel;
  readonly node: Partial<NodeState>;
}

export interface Shapes {
  readonly looks: Map<MeshPart, ShapeLook>;
  /** The fields of each mesh that fit it. */
  readonly fields: Map<MeshPart, readonly MeshField[]>;
  readonly tints: TintNote[];
}

/** The arrays a state needs, by asset. */
export function arraysOf(state: SceneState): string[] {
  const inFields = Object.values(state.nodes).flatMap(({ fields }) =>
    Object.values(fields ?? {}).flatMap((field) =>
      field && "values" in field
        ? [
            field.values.asset,
            ...("edges" in field ? [field.edges.asset] : []),
            ...("faceOf" in field && field.faceOf ? [field.faceOf.asset] : []),
          ]
        : []
    )
  );
  const inData = Object.values(state.nodes).flatMap(({ data }) =>
    namesIn(data ?? {}).map(([, asset]) => asset)
  );
  return [...inFields, ...inData];
}

/** What a state asks of meshes, those that an address further out names first. */
function askedOf(
  state: SceneState,
  models: ReadonlyMap<string, SceneModel>,
  find: (address: string) => NodePart | undefined,
  problems: string[]
): Asked[] {
  const asked: Asked[] = [];
  for (const [address, node] of Object.entries(state.nodes)) {
    const what = (["data", "fields", "colorBy"] as const).find((key) => node[key] !== undefined);
    const part = what && find(address);
    if (!part) {
      continue;
    }
    const drawn = drawnIn(part.object);
    if (drawn.length !== 1) {
      problems.push(
        `"${what}" is for one mesh, and "${address}" has ${drawn.length}. ` +
          "Name one of the nodes that inspect lists."
      );
      continue;
    }
    const model = [...models.values()].find(({ key }) => key === part.model)!;
    let depth = 0;
    part.object.traverseAncestors(() => depth++);
    asked.push({ address, depth, mesh: model.meshes.get(drawn[0])!, model, node });
  }
  return asked.sort((a, b) => a.depth - b.depth);
}

function tintOf(
  colorBy: ColorBy,
  fields: ReadonlyMap<string, MeshField>,
  broken: ReadonlySet<string>
): Tint | undefined {
  const field = fields.get(colorBy.field);
  if (!field) {
    // why it does not fit has been said already
    if (broken.has(colorBy.field)) {
      return undefined;
    }
    throw new Error(`There is no field "${colorBy.field}".`);
  }
  const { map, width = USUAL_WIDTH } = colorBy;
  if (map === "categories" && field.on !== "face" && field.on !== "edge") {
    throw new Error(
      `"${field.name}" is on each ${field.on}, and "categories" is for values on faces or edges.`
    );
  }
  if (map === "categories" && !field.values.whole) {
    throw new Error(
      `"${field.name}" has values that are not whole, and "categories" needs whole ones.`
    );
  }
  const { least, greatest } = field.values;
  // one value alone gets the middle of the map
  const room = least === greatest ? Math.max(0.5, Math.abs(least) / 1000) : 0;
  return { field, map, width, range: colorBy.range ?? [least - room, greatest + room] };
}

/** Works out the shapes of the meshes whose arrays or colors a state sets. */
export function shapesOf(
  state: SceneState,
  models: ReadonlyMap<string, SceneModel>,
  assets: SceneAssets,
  find: (address: string) => NodePart | undefined,
  problems: string[]
): Shapes {
  const looks = new Map<MeshPart, ShapeLook>();
  const fieldsOf = new Map<MeshPart, readonly MeshField[]>();
  const tints: TintNote[] = [];
  const byMesh = new Map<MeshPart, Asked[]>();
  for (const one of askedOf(state, models, find, problems)) {
    byMesh.set(one.mesh, [...(byMesh.get(one.mesh) ?? []), one]);
  }

  for (const [mesh, asked] of byMesh) {
    const { address } = asked[asked.length - 1];
    const attempt = <T>(what: string, make: () => T): T | undefined => {
      try {
        return make();
      } catch (error) {
        problems.push(`${what} of "${address}": ${(error as Error).message}`);
        return undefined;
      }
    };
    const isMesh = mesh.mesh instanceof THREE.Mesh;
    const file = mesh.base.shape;

    const data = Object.assign({}, ...asked.map(({ node }) => node.data)) as MeshArrays;
    const names = namesIn(data);
    const plainKey = `${mesh.key} ${JSON.stringify(names)}`;
    const plain =
      (names.length > 0 &&
        attempt("The data", () =>
          assets.shape(plainKey, () => {
            const numbers = assets.numbersAt(data);
            const given = geometryFrom(numbers, file.given, isMesh);
            return new Shape(plainKey, given, numbers.colors !== undefined);
          })
        )) ||
      file;

    const defined = Object.assign({}, ...asked.map(({ node }) => node.fields)) as NonNullable<
      NodeState["fields"]
    >;
    const fields = new Map<string, MeshField>();
    const broken = new Set<string>();
    for (const [name, field] of Object.entries(defined)) {
      const made =
        field &&
        attempt(`The field "${name}"`, () =>
          fieldFrom(name, field, plain.given, isMesh, (asset) => assets.arrayAt(asset))
        );
      made ? fields.set(name, made) : field && broken.add(name);
    }
    fieldsOf.set(mesh, [...fields.values()]);

    let [surface, lines]: (Tint | undefined)[] = [];
    const colorBy = asked.reduce<NodeState["colorBy"]>(
      (last, { node }) => node.colorBy ?? last,
      []
    );
    for (const one of [colorBy].flat()) {
      const tint = attempt("The colors", () => tintOf(one, fields, broken));
      if (tint?.field.on === "edge") {
        lines ??= tint;
      } else {
        surface ??= tint;
      }
      if (tint && tint !== surface && tint !== lines) {
        problems.push(
          `The colors of "${address}": "${one.field}" is not shown. A mesh takes one field on its surface and one on its edges.`
        );
      }
    }
    if (plain === file && !surface && !lines) {
      continue;
    }
    const key = JSON.stringify([
      plain.key,
      surface && defined[surface.field.name],
      lines && defined[lines.field.name],
    ]);
    const shape =
      surface || lines
        ? assets.shape(
            key,
            () => new Shape(key, plain.given, plain.hasNewColors, surface?.field, lines?.field)
          )
        : plain;
    looks.set(mesh, { shape, surface, lines, t: 1 });
    if (isShown(mesh.mesh)) {
      for (const which of ["surface", "lines"] as const) {
        const tint = which === "surface" ? surface : lines;
        if (tint) {
          tints.push({ title: tint.field.name, address, part: mesh, which });
        }
      }
    }
  }
  return { looks, fields: fieldsOf, tints: withTitles(tints, looks) };
}

const looksOf = (note: TintNote, shapes: Look["shapes"]) => shapes.get(note.part)?.[note.which];

// one entry for all that show a field in the same colors, and a longer title where two would match
function withTitles(tints: readonly TintNote[], shapes: Look["shapes"]): TintNote[] {
  const known = new Map<string, TintNote>();
  for (const note of tints) {
    const { map, range } = looksOf(note, shapes)!;
    const key = JSON.stringify([note.title, map, map === "categories" ? [] : range]);
    known.set(key, known.get(key) ?? note);
  }
  const notes = [...known.values()];
  return notes.map((note) =>
    notes.some((other) => other !== note && other.title === note.title)
      ? { ...note, title: `${note.title}, ${note.address}` }
      : note
  );
}

/** What the legend says of a look. */
export function legendOf({ tints, shapes }: Look): LegendEntry[] {
  return tints.flatMap((note): LegendEntry[] => {
    const tint = looksOf(note, shapes);
    if (!tint) {
      return [];
    }
    const { map, range, field } = tint;
    const [least, greatest] = range;
    const entry = { title: note.title, map, least, greatest };
    if (map !== "categories") {
      return [{ ...entry, others: false, gaps: field.values.gaps }];
    }
    const { there, others, gaps } = categoriesOf(field.values, CATEGORIES.length);
    return [{ ...entry, categories: there, others, gaps }];
  });
}
