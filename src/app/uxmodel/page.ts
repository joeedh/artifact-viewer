// first, so that the adapter hears each input ahead of every listener path.ux and the app add
import "path.ux/uxadapter/input_tap";
import {
  readSnapshot,
  schemaFromJSON,
  Selection,
  type AdapterContext,
  type SchemaJSON,
} from "path.ux/uxadapter";

import "../app.css";
import { start } from "../app";
import { viewerDeclarations } from "./declarations";
import { readViewerModel } from "./read";

// the page a test loads to read the viewer's UX model: the viewer itself, with a reader the test
// calls through the window

const state = start();
// the model cannot describe a write made by a timer, so a refusal stays until the next attempt
state.refusalTime = Infinity;
const adapterCtx = state.ctx as unknown as AdapterContext;

Object.assign(window, {
  readViewerModel: () => readViewerModel(state.ctx),
  readSnapshot: (schema: SchemaJSON) => {
    const { model } = schemaFromJSON(schema, { protocols: [Selection], terms: [] });
    return readSnapshot(adapterCtx, {
      model,
      families: viewerDeclarations.families,
      surfaces: viewerDeclarations.surfaces,
    });
  },
});
