import type { SceneStep } from "./scene";

/** A step or a comment that breaks a rule, with the place and the rule in words. */
export class BadStep extends Error {}

/** Throws `BadStep` when `value`, found at `at`, breaks a rule. */
export type Check = (value: unknown, at: string) => void;

function refuse(at: string, must: string): never {
  throw new BadStep(`${at} ${must}.`);
}

function inside(at: string, key: string): string {
  const step = /^[a-z_]\w*$/i.test(key) ? `.${key}` : `[${JSON.stringify(key.slice(0, 80))}]`;
  return at === "" ? step.replace(/^\./, "") : at + step;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function number(least = -Infinity, most = Infinity): Check {
  const range =
    least === -Infinity
      ? ""
      : most === Infinity
        ? `, at least ${least}`
        : ` from ${least} to ${most}`;
  return (value, at) => {
    // JSON can hold 1e999, which reads as Infinity
    if (typeof value !== "number" || !Number.isFinite(value) || value < least || value > most) {
      refuse(at, `must be a number${range}`);
    }
  };
}

/** The number of a thing in a list, from 0. */
export const index: Check = (value, at) => {
  number(0)(value, at);
  if (!Number.isSafeInteger(value)) {
    refuse(at, "must be a whole number");
  }
};

const flag: Check = (value, at) => {
  if (typeof value !== "boolean") {
    refuse(at, "must be true or false");
  }
};

export function text(most: number): Check {
  return (value, at) => {
    if (typeof value !== "string" || value.trim() === "" || value.length > most) {
      refuse(at, `must be text of 1 to ${most} characters`);
    }
  };
}

function matching(pattern: RegExp, must: string): Check {
  return (value, at) => {
    if (typeof value !== "string" || !pattern.test(value)) {
      refuse(at, must);
    }
  };
}

function oneOf(...values: unknown[]): Check {
  return (value, at) => {
    if (!values.includes(value)) {
      refuse(at, `must be one of ${values.map((v) => JSON.stringify(v)).join(", ")}`);
    }
  };
}

export function list(of: Check, least: number, most = least): Check {
  const count = least === most ? `${least}` : `${least} to ${most}`;
  return (value, at) => {
    if (!Array.isArray(value) || value.length < least || value.length > most) {
      refuse(at, `must be a list of ${count}`);
    }
    value.forEach((item, i) => of(item, `${at}[${i}]`));
  };
}

function known(value: Record<string, unknown>, names: string[], at: string) {
  const odd = Object.keys(value).find((key) => !names.includes(key));
  if (odd !== undefined) {
    refuse(inside(at, odd), `is not a field here. The fields are ${names.join(", ")}`);
  }
}

/** An object that merges into the one before it, so any field may be left out, or null. */
function patch(fields: Record<string, Check>): Check {
  const names = Object.keys(fields);
  return (value, at) => {
    if (!isObject(value)) {
      refuse(at, "must be an object");
    }
    known(value, names, at);
    for (const [key, inner] of Object.entries(value)) {
      if (inner !== null) {
        fields[key](inner, inside(at, key));
      }
    }
  };
}

/** An object that replaces the one before it, so it must be complete, and holds no null. */
export function whole(needed: Record<string, Check>, optional: Record<string, Check> = {}): Check {
  const fields = { ...needed, ...optional };
  const names = Object.keys(fields);
  return (value, at) => {
    if (!isObject(value)) {
      refuse(at, "must be an object");
    }
    known(value, names, at);
    for (const name of Object.keys(needed)) {
      if (!Object.hasOwn(value, name)) {
        refuse(at, `needs "${name}"`);
      }
    }
    for (const [key, inner] of Object.entries(value)) {
      fields[key](inner, inside(at, key));
    }
  };
}

/** Things by name, each merged or taken away on its own. */
function named(name: Check, of: Check): Check {
  return (value, at) => {
    if (!isObject(value)) {
      refuse(at, "must be an object");
    }
    for (const [key, inner] of Object.entries(value)) {
      name(key, `The name ${inside(at, key)}`);
      if (inner !== null) {
        of(inner, inside(at, key));
      }
    }
  };
}

function has(value: unknown, key: string): boolean {
  return isObject(value) && Object.hasOwn(value, key);
}

export const vec3 = list(number(), 3);
const color = matching(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, 'must be a color such as "#dd3333"');
const assetName = matching(/^[0-9a-f]{32}\/./, "must be the name the viewer gave an uploaded file");
const asset = whole({ asset: assetName });
const up = oneOf("y", "z");
export const shortName = matching(/^[^\x00-\x1f]{1,64}$/, "must have 1 to 64 characters");

const modelId: Check = (value, at) => {
  matching(/^[a-z0-9_-]{1,64}$/, "must have 1 to 64 characters from a-z, 0-9, _ and -")(value, at);
  if (value === "all") {
    refuse(at, 'cannot be "all", which a camera uses for the whole scene');
  }
};

// a model, then a name from its file with / # : % escaped, then the viewer's own marks: #2 for a
// name used again, and :0 for one primitive of several
const NAME = "(?:[^/#:%\\x00-\\x1f]|%2F|%23|%3A|%25)";
const ADDRESS = `[a-z0-9_-]{1,64}(?:/(?:${NAME}+(?:#[1-9]\\d*)?|#[1-9]\\d*))?`;
const ESCAPES = "In a name, write / as %2F, # as %23, : as %3A and % as %25";
export const address = matching(
  new RegExp(`^(?=.{1,500}$)${ADDRESS}(?::\\d+)?$`),
  `must be a model, such as "gears", or a part of one, such as "gears/housing". ${ESCAPES}`
);
const materialAddress = matching(
  new RegExp(`^(?=.{1,500}$)[^/]+/.*$`),
  'must be a model and a material, such as "gears/Steel"'
);

/** Of a line, in pixels. */
const lineWidth = number(0.5, 20);

const material = patch({
  color,
  opacity  : number(0, 1),
  metalness: number(0, 1),
  roughness: number(0, 1),
  emissive : color,
  wireframe: flag,
  unlit    : flag,
  overlay  : oneOf(true, false, 1, 2, 3),
  width    : lineWidth,
  map      : asset,
});

const arrays = { positions: asset, normals: asset, colors: asset, uvs: asset, indices: asset };

const model: Check = (value, at) => {
  const { positions, indices, ...rest } = arrays;
  const source: Record<string, Check> = has(value, "mesh")
    ? { mesh: whole({ positions, indices }, rest) }
    : { asset: assetName };
  whole(source, { up })(value, at);
};

const data: Check = (value, at) => {
  whole({}, arrays)(value, at);
  if (Object.keys(value as object).length === 0) {
    refuse(at, "must hold at least one array");
  }
};

const field: Check = (value, at) => {
  if (has(value, "attribute")) {
    whole({ attribute: matching(/^_./, 'must start with "_", as glTF requires') })(value, at);
    return;
  }
  const on = isObject(value) ? value.on : undefined;
  whole(
    {
      on    : oneOf("vertex", "corner", "face", "edge"),
      values: asset,
      ...(on === "edge" ? { edges: asset } : {}),
    },
    on === "face" ? { faceOf: asset } : {}
  )(value, at);
};

const MAPS = ["viridis", "magma", "coolwarm", "gray", "categories"];

const range: Check = (value, at) => {
  list(number(), 2)(value, at);
  const [least, most] = value as [number, number];
  if (least >= most) {
    refuse(at, "must be the least value and then the greatest");
  }
};

const oneColorBy = whole(
  {
    field: shortName,
    map  : (value, at) => (Array.isArray(value) ? list(color, 2, 256) : oneOf(...MAPS))(value, at),
  },
  { range, width: lineWidth }
);

const node = patch({
  visible : flag,
  position: vec3,
  rotation: (value, at) => {
    const isQuaternion = Array.isArray(value) && value.length === 4;
    list(number(), isQuaternion ? 4 : 3)(value, at);
    if (isQuaternion && value.every((n) => n === 0)) {
      refuse(at, "cannot be a quaternion of zeros");
    }
  },
  scale: (value, at) => {
    (Array.isArray(value) ? vec3 : number())(value, at);
    if ([value].flat().includes(0)) {
      refuse(at, "cannot be 0. To hide a node, set visible to false");
    }
  },
  material,
  data,
  fields : named(shortName, field),
  colorBy: (value, at) => (Array.isArray(value) ? list(oneColorBy, 1, 2) : oneColorBy)(value, at),
});

const AXES = [
  ["front", "back"],
  ["left", "right"],
  ["top", "bottom"],
];

const from: Check = (value, at) => {
  if (Array.isArray(value)) {
    list(number(), 2)(value, at);
    number(-90, 90)(value[1], `${at}[1]`);
    return;
  }
  const sides = typeof value === "string" ? value.split("-") : [];
  const axes = sides.map((side) => AXES.findIndex((axis) => axis.includes(side)));
  if (sides.length === 0 || axes.includes(-1) || new Set(axes).size !== axes.length) {
    refuse(at, 'must be a side, a join such as "front-left-top", or [yaw, pitch] in degrees');
  }
};

const anchor: Check = (value, at) => {
  if (!has(value, "node")) {
    whole({ point: vec3 })(value, at);
  } else if (has(value, "vertex")) {
    whole({ node: address, vertex: index })(value, at);
  } else if (has(value, "face")) {
    whole({ node: address, face: index })(value, at);
  } else {
    whole({ node: address }, { point: vec3 })(value, at);
  }
};

const radius: Check = (value, at) => {
  number(0)(value, at);
  if (value === 0) {
    refuse(at, "must be more than 0");
  }
};

const camera: Check = (value, at) => {
  if (isObject(value) && isObject(value.frame)) {
    whole({ frame: anchor, radius }, { from, margin: number(0.1, 10) })(value, at);
    return;
  }
  if (!has(value, "position") && !has(value, "target")) {
    if (has(value, "radius")) {
      refuse(
        inside(at, "radius"),
        'goes with one spot, such as "frame": { "node": "gears/housing", "point": [0, 0, 1] }'
      );
    }
    const frame: Check = (inner, place) =>
      (Array.isArray(inner) ? list(address, 1, 100) : address)(inner, place);
    whole({ frame }, { from, margin: number(0.1, 10) })(value, at);
    return;
  }
  whole({ position: vec3, target: vec3 }, { fov: number(1, 120) })(value, at);
  const { position, target } = value as { position: number[]; target: number[] };
  if (position.every((n, i) => n === target[i])) {
    refuse(at, "cannot have its position at its target");
  }
};

const sections: Record<string, Check> = {
  models   : named(modelId, model),
  nodes    : named(address, node),
  materials: named((value, at) => {
    address(value, at);
    materialAddress(value, at);
  }, material),
  camera,
  notes : named(shortName, patch({ at: anchor, text: text(280) })),
  render: patch({
    exposure   : number(0, 10),
    background : color,
    environment: number(0, 10),
    key: (value, at) => {
      whole({ direction: vec3 }, { strength: number(0, 20) })(value, at);
      if ((value as { direction: number[] }).direction.every((n) => n === 0)) {
        refuse(inside(at, "direction"), "cannot be all zeros");
      }
    },
  }),
};

const own: Record<string, Check> = {
  title: text(200),
  ms   : number(300, 5000),
  hold : number(0, 60_000),
};

/**
 * Throws `BadStep` unless `value` is a step a scene may hold. It cannot know what earlier steps or
 * the models hold, so an address that matches nothing passes here.
 */
export function checkStep(value: unknown): asserts value is SceneStep {
  if (!isObject(value)) {
    throw new BadStep("A step must be an object.");
  }
  known(value, [...Object.keys(own), ...Object.keys(sections)], "");
  if (Object.keys(value).length === 0) {
    throw new BadStep("A step must change something, or have a title.");
  }
  for (const [key, inner] of Object.entries(value)) {
    if (Object.hasOwn(own, key)) {
      own[key](inner, key);
    } else if (inner !== null) {
      sections[key](inner, key);
    }
  }
}
