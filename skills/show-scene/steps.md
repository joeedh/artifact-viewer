# What a step may hold

Every field is optional. A field that is not listed here is refused, and the message names it.

```json
{
  "title"    : "Shown on the timeline",
  "ms"       : 700,
  "hold"     : 3000,
  "models"   : {},
  "nodes"    : {},
  "materials": {},
  "camera"   : { "frame": "all" },
  "notes"    : {},
  "render"   : {}
}
```

- `title`: at most 200 characters.
- `ms`: how long the change takes, from 300 to 5,000. The default is 700.
- `hold`: how long to stay when played, up to 60,000. The default gives time to read the title and new notes.
- Each step takes at most 256 KB of JSON. Large data goes in files.

## Merging

- Objects merge by key, `null` removes a key, and anything else replaces it.
- These are replaced whole: `camera`, a model, a note's `at`, a node's `data`, each field and `colorBy`.

## Axes and units

- A scene has one up axis, Y or Z, set by `scene new --up`. Units are those of your files.
- A model whose own up axis differs is turned upright. Its up axis is Z for STL, the scene's own for a mesh
  from arrays, and Y for other files, unless you give `up`.

## models

```json
{
  "models": {
    "box"  : { "file": "gearbox.glb" },
    "scan" : { "file": "scan.stl", "up": "z" },
    "sheet": { "mesh": { "positions": { "file": "p.npy" }, "indices": { "file": "t.npy" } } }
  }
}
```

- The name is yours: 1 to 64 of `a-z 0-9 _ -`, but not `all`.
- Files: glTF, GLB, OBJ, STL, PLY. Files that a `.gltf` or `.obj` names are sent along with it.
- A mesh needs `positions` and `indices`, and may have `normals`, `uvs` and `colors`. Without `normals`, smooth
  ones are worked out.

## Addresses

- `box` is the whole model. `box/Gear_1` is a node, by its name in the file.
- `box/Bolt#2` is the second node of that name, and `box/#1` the first with no name.
- `box/Housing:0` is one mesh of a node that has several, one for each material.
- In a name, write `/ # : %` as `%2F %23 %3A %25`.
- STL files and meshes from arrays have one mesh, at the model's own name.
- `artifact scene inspect` prints them all.

## nodes

```json
{
  "nodes": {
    "box/Gear_2": {
      "position": [0.4, 0, 0],
      "rotation": [0, 15, 0],
      "scale"   : 1.2,
      "material": { "color": "#dd3333", "opacity": 0.9 }
    },
    "box/Housing": { "visible": false }
  }
}
```

- `position`, `rotation` and `scale` replace what the file has. They do not add to it. `inspect` prints
  what they are now, leaving out a `rotation` of nothing and a `scale` of 1.
  - For a whole model they are in the scene's axes. For a node they are relative to its parent, in the file's axes.
- `rotation`: degrees about X, then Y, then Z; or a quaternion `[x, y, z, w]`.
- `scale`: one number or three, and not 0.
- `material` applies to every mesh under the node, and wins over `materials`.

## materials

```json
{
  "materials": {
    "box/Steel"   : { "metalness": 1, "roughness": 0.3 },
    "box/Decal"   : { "overlay": true },
    "box/WeldLine": { "overlay": 2, "color": "#ffcc00" }
  }
}
```

- A change here reaches every mesh in the model that uses that material.
- The fields, here and in a node's `material`:
  - `color`, `emissive`: `#rgb` or `#rrggbb`.
  - `opacity`, `metalness`, `roughness`: 0 to 1.
  - `wireframe`: true or false.
  - `unlit`: draws the plain color, with no light. Use it when the exact color matters.
  - `map`: a picture, as `{ "file": "wood.png" }`. The mesh needs UVs.
  - `overlay`: `true`, or a layer from 1 to 3. For decals, patches and lines that lie exactly on a surface. Without it
    they flicker, or do not show at all. A higher layer wins.
  - `width`: how wide to draw lines, in pixels, from 0.5 to 20. For what the file holds as lines, not for the edges of
    triangles or a `wireframe`. Without it they are as thin as the screen can draw. Where nothing is a line, `shot` says so.

## camera

```json
{ "camera": { "frame": ["box/Gear_1", "box/Gear_2"], "from": "front-left-top", "margin": 1.3 } }
```

- `frame`: what to fit in the view: an address, a list of them, or `"all"`. Prefer this to a position, since it fits
  a phone and a wide window alike.
- It is worked out again at each step, so it follows what it frames when that moves or grows. A node includes
  the nodes in it.
- `from`: the side the camera stands on. `front`, `back`, `left`, `right`, `top`, `bottom`, a join such as
  `front-left-top`, or `[yaw, pitch]` in degrees.
  - `right` is +X. `front` is +Z with Y up, and -Y with Z up. Yaw 0 is the front and yaw 90 the right. Pitch 90 is the top, and
    a pitch below 0 looks from underneath.
  - Left out, it keeps the side of the camera before.
- `margin`: from 0.1 to 10, and 1.15 unless given. Larger leaves more room. Below 1 it goes in closer and cuts off the
  edges.
- To go close to one spot, frame it and say how much round it to show:

  ```json
  { "camera": { "frame": { "node": "sheet", "face": 1221 }, "radius": 0.2, "from": "front-top" } }
  ```

  - `frame` takes any of the forms of a note's `at`, below, and `radius` is in the scene's units.
  - Give a `from` on the side where the spot can be seen. With a small `radius` the camera is so close that it can
    end up inside the part, or behind another. `shot` says when something covers the spot.

- To hold the camera still, say exactly where: `{ "position": [3, 2, 5], "target": [0, 0, 0], "fov": 32 }`, in the scene's coordinates.
  `inspect` prints the camera in this form.
- Until a step sets one, the camera frames everything from `front-right-top`.

## notes

```json
{
  "notes": {
    "gap": { "at": { "node": "box/Gear_2", "point": [1.2, 0, 0.4] }, "text": "0.4 mm of overlap" },
    "peak"   : { "at": { "node": "sheet", "vertex": 512 }, "text": "The highest point" },
    "worst"  : { "at": { "node": "sheet", "face": 1221 }, "text": "The thinnest triangle" },
    "housing": { "at": { "node": "box/Housing" }, "text": "Cast in one piece" },
    "origin" : { "at": { "point": [0, 0, 0] }, "text": "Where the part is held" }
  }
}
```

- `at` is one of the five forms above:
  - `node` and `point`: a point in the node's own coordinates, before it is moved. For a whole model, those of its file.
  - `node` and `vertex`: a vertex by number, from 0.
  - `node` and `face`: the middle of a triangle by number, from 0, in the order of `indices`. It counts triangles even
    where a field counts polygons with `faceOf`.
  - `node` alone: its middle.
  - `point` alone: in the scene's coordinates.
- A note on a node moves with it. A `vertex` or `face` also follows new `positions`, and a `point` does not.
- A `vertex` or `face` needs an address with one mesh.
- `text` is plain, at most 280 characters. The viewer places the bubble and draws the arrow.
- Above 20 notes, or when bubbles do not fit, the rest become numbers with a list.
- `shot` prints for each note `shown`, `behind` (something at least half opaque covers its point) or `off-screen`.

## render

```json
{
  "render": {
    "exposure"   : 1.2,
    "background" : "#202428",
    "environment": 0.5,
    "key"        : { "direction": [2, 3, 2.5], "strength": 1.5 }
  }
}
```

- `exposure`, `environment` (the light from all round) and the key light's `strength` are 1 unless given.
- `key.direction` points from the scene toward the light.

## Arrays

- Arrays are NumPy `.npy` files: `np.save("p.npy", positions)`. Integers, floats and booleans all work, in either order,
  but not big-endian or complex numbers.
- `positions` and `normals` have shape `(n, 3)`, `uvs` `(n, 2)`, `colors` `(n, 3)` or `(n, 4)`, `indices` `(m, 3)`.
- `colors` are bytes from 0 to 255, or other numbers from 0 to 1, in the same color space as `#rrggbb`.

To change the mesh of a node, give the arrays that change:

```json
{
  "title": "After relaxing",
  "nodes": { "sheet": { "data": { "positions": { "file": "p2.npy" } } } }
}
```

- With the same number of vertices, the points glide to their new places.
- With another number, give `indices` too.
- `data` is always relative to the model's file, and not to the step before.

## Colors for values

```json
{
  "nodes": {
    "sheet": {
      "fields": {
        "stress (MPa)": { "on": "vertex", "values": { "file": "stress.npy" } },
        "seam": { "on": "edge", "values": { "file": "seam.npy" }, "edges": { "file": "edges.npy" } }
      },
      "colorBy": [
        { "field": "stress (MPa)", "map": "viridis", "range": [0, 250] },
        { "field": "seam", "map": ["#000000", "#ffffff"], "width": 3 }
      ]
    }
  }
}
```

- `fields` adds the values, and `colorBy` shows them. The field's name stands in the legend, so put the unit in it.
- `on` says what the values belong to. Each is a list of single numbers.
  - `vertex`: one for each vertex.
  - `corner`: three for each triangle, in the order of `indices`.
  - `face`: one for each triangle. For polygons, one for each polygon, with `faceOf` giving the polygon of each triangle.
  - `edge`: one for each row of `edges`, which has shape `(k, 2)` and names pairs of vertices.
- `{ "attribute": "_STRESS" }` reads values that a glTF file carries itself.
- NaN means no value, and is drawn grey. The stage is grey too, so a gap can look like a hole. Set `render.background` if
  that matters.
- `colorBy` is one field, or a list of one surface field and one edge field.
  - `map`: `viridis` or `magma` for amounts, `coolwarm` for values either side of a middle, `gray`, `categories`, or a
    list of colors.
  - `range`: the values at the two ends. Without it, the least and the greatest value. Give one to compare steps, and
    with `coolwarm` make it even about the middle, such as `[-5, 5]`.
  - `width`: of edge lines, in pixels.
- `categories` is for whole numbers on faces or edges. 0 to 7 have colors, later ones share a grey "other", and negative
  ones count as no value.
- A colored mesh takes no highlights, light or exposure. Its colors only darken where the surface turns away from the
  viewer. With `"material": { "unlit": true }` they are exact, and the shape is harder to see.
- `data`, `fields` and `colorBy` need an address with one mesh.
- **Prefer a mesh from arrays when you have values for each element.** Exporters split and reorder vertices, and then your
  values no longer match. `inspect` prints the counts to compare. STL and OBJ files load with three vertices of their own for each
  triangle.
