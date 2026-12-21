import type { Kind } from "./kinds";

/** Raised when a message changes in a way an older peer would misread. */
export const PROTOCOL_VERSION = 1;

export const DEFAULT_PORT = 7787;

/** The most bytes one WebSocket message may carry. */
export const MAX_FRAME = 16 * 1024 * 1024;
/** The most bytes one push may hold, over all its files. */
export const MAX_PUSH = 1024 * 1024 * 1024;
export const MAX_FILES = 2000;
export const MAX_THUMB = 256 * 1024;

/** A key that names something in an id, and the text a person reads for it. */
export interface Labelled {
  key: string;
  label: string;
}

export interface FileInfo {
  /** Forward slashes, relative to the artifact. */
  path: string;
  size: number;
}

/** Which way is up in a 3D model. */
export type UpAxis = "y" | "z";

export interface VersionInfo {
  version: number;
  /** The unguessable part of this version's file addresses. */
  token: string;
  /** When the server stored it, in milliseconds since 1970. */
  time: number;
  title: string;
  note?: string;
  kind: Kind;
  /** The file that opens first. */
  entry: string;
  files: FileInfo[];
  bytes: number;
  sha256: string;
  /** An image's size in pixels, where the server could read it. */
  width?: number;
  height?: number;
  up?: UpAxis;
  /** Whether a thumbnail is stored. */
  thumb: boolean;
}

export interface ArtifactInfo {
  /** `project/session/name`, each part a slug. */
  id: string;
  project: Labelled;
  session: Labelled;
  name: string;
  /** Oldest first, never empty. */
  versions: VersionInfo[];
}

export interface SessionRef {
  /** What tells two sessions apart. Defaults to the label's slug. */
  key?: string;
  label: string;
}

export interface HelloMessage {
  type: "hello";
  role: "publisher" | "viewer";
  project?: string;
  session?: SessionRef;
}

export interface PushMessage {
  type: "push";
  /** Chosen by the client, and repeated in the reply. */
  ref: string;
  name: string;
  title?: string;
  note?: string;
  up?: UpAxis;
  project?: string;
  session?: SessionRef;

  /** A small push: one file, its contents here. */
  filename?: string;
  text?: string;
  base64?: string;

  /** A large push: the files whose bytes follow as binary messages, in this order. */
  files?: FileInfo[];
  entry?: string;
}

export interface ThumbMessage {
  type: "thumb";
  id: string;
  version: number;
  /** A WebP image in base64. */
  data: string;
}

export type ClientMessage = HelloMessage | PushMessage | ThumbMessage;

export type ErrorCode =
  "bad-message" | "bad-path" | "too-large" | "busy" | "timeout" | "not-allowed" | "failed";

/** How other devices can reach the viewer, as the server sends it to each viewer page. */
export interface Reach {
  /** Whether the server listens beyond this machine (`--lan`). */
  lan: boolean;
  /** The address over Tailscale, with the access key, when `lan` and Tailscale has an address. */
  tailscale?: string;
}

export type ServerMessage =
  | { type: "welcome"; protocol: number }
  | ({ type: "reach" } & Reach)
  | { type: "snapshot"; artifacts: ArtifactInfo[] }
  | { type: "artifact"; artifact: ArtifactInfo }
  | { type: "pushed"; ref: string; id: string; version: number; unchanged: boolean }
  | { type: "error"; ref?: string; code: ErrorCode; message: string };

/** The address of a file in a version, relative to the server. */
export function fileUrl(version: VersionInfo, path = version.entry): string {
  return `/a/${version.token}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** The address of a version's thumbnail, relative to the server. */
export function thumbUrl(version: VersionInfo): string {
  return `/t/${version.token}`;
}

export function latest(artifact: ArtifactInfo): VersionInfo {
  return artifact.versions[artifact.versions.length - 1];
}
