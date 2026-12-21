import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** The folder the viewer keeps everything in. `ARTIFACT_VIEWER_HOME` moves it. */
export function defaultRoot(): string {
  const moved = process.env.ARTIFACT_VIEWER_HOME;
  return moved ? resolve(moved) : join(homedir(), ".artifact-viewer");
}

export function lockPath(root: string): string {
  return join(root, "server.json");
}
