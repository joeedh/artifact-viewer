import type { Kind } from "./kinds";
import type { SceneStep } from "./scene";
import type { EditMark } from "./scene_edits";
import type { HeardComment, NewComment, SceneComment } from "./scene_comment";
import type { SceneReport, ShotReport } from "./scene_report";

/** Raised when a message changes in a way an older peer would misread. */
export const PROTOCOL_VERSION = 1;

export const DEFAULT_PORT = 7787;

/** The most bytes one WebSocket message may carry. */
export const MAX_FRAME = 16 * 1024 * 1024;
/** The most bytes one push may hold, over all its files. */
export const MAX_PUSH = 1024 * 1024 * 1024;
export const MAX_FILES = 2000;
export const MAX_THUMB = 256 * 1024;
/** The most pixels one side of a picture of a scene may have. */
export const MAX_SHOT_SIDE = 4096;
/** The most bytes a picture of a scene may take. */
export const MAX_SHOT = 64 * 1024 * 1024;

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
  /** The file that opens first, or "" in a scene. */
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
  /** The step a scene's thumbnail shows, and how many edits the scene had then, if any. */
  thumbStep?: number;
  thumbRevision?: number;
  /** How many steps a scene has. */
  steps?: number;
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

/** Where a viewer page runs. */
export type Shell = "electron" | "desktop" | "phone";

export interface HelloMessage {
  type: "hello";
  role: "publisher" | "viewer";
  project?: string;
  session?: SessionRef;
  /** A page that says this can be asked for pictures of scenes. */
  shell?: Shell;
  visible?: boolean;
}

/** Says that a page has come into view, or gone out of it. */
export interface VisibleMessage {
  type: "visible";
  visible: boolean;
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
  /** The step it shows, for a scene, and how many edits the scene has had. */
  step?: number;
  revision?: number;
  /** A WebP image in base64. */
  data: string;
}

/** Where a scene is filed. As in a push, `project` and `session` override those in `hello`. */
interface SceneNames {
  name: string;
  project?: string;
  session?: SessionRef;
}

/** Starts a scene, as a new version when the name has one already. */
export interface SceneNewMessage extends SceneNames {
  type: "scene-new";
  ref: string;
  title?: string;
  note?: string;
  up?: UpAxis;
}

/** Gives a scene files to use in its steps. Their bytes follow, as in a large push. */
export interface SceneAssetMessage extends SceneNames {
  type: "scene-asset";
  ref: string;
  version: number;
  files: FileInfo[];
  entry: string;
}

export interface SceneStepMessage extends SceneNames {
  type: "scene-step";
  ref: string;
  version: number;
  step: SceneStep;
  /** The number the step should get, which makes sending it again harmless. */
  expect?: number;
}

/** Puts `step` in the place of the step with number `at`, or takes that step away. */
export interface SceneEditMessage extends SceneNames {
  type: "scene-edit";
  ref: string;
  version: number;
  at: number;
  step?: SceneStep;
  remove?: true;
  /** How many steps the scene has now, which makes sending a removal again harmless. */
  expect?: number;
}

/** Asks for a scene's steps from number `from`, and for each later one as it comes. */
export interface SceneOpenMessage {
  type: "scene-open";
  id: string;
  version: number;
  from: number;
  /** How many edits the steps before `from` have had. If it is not the scene's, all are sent. */
  revision?: number;
  /** Asks for the steps there are and no later ones. The scene that is open stays open. */
  once?: boolean;
}

/** What to do with a scene: draw it, or list what is in it. */
interface Question {
  what: "shot" | "inspect";
  /** The step to show. An agent that leaves it out asks for the newest. */
  step: number;
  /** The picture's size in pixels. */
  width: number;
  height: number;
  /** Whether to draw the notes. */
  notes: boolean;
  /** How much of the step's transition has passed, from 0 to 1. Left out, it is over. */
  at?: number;
}

/** An agent's question about a scene, which the server passes to a page. */
export interface AskMessage extends SceneNames, Partial<Question> {
  type: "ask";
  ref: string;
  version: number;
  what: Question["what"];
  /** The number of a comment to show as the person saw it, in place of `step`. */
  comment?: number;
}

/** The question as a page gets it, with a ref of the server's own. */
export interface AskPageMessage extends Question {
  type: "ask";
  ref: string;
  id: string;
  version: number;
  /** How many edits the scene has had, if any. The page repeats it in its report. */
  revision?: number;
  /** The comment to show. A page that does not have the scene open has none of its comments. */
  comment?: SceneComment;
}

/** A page's answer. A picture's `bytes` follow it as binary messages. */
export interface AnswerMessage {
  type: "answer";
  ref: string;
  report?: ShotReport | SceneReport;
  bytes?: number;
  /** Why there is no answer, in words. */
  error?: string;
}

/** Something the person says about a scene, from a page. */
export interface CommentMessage {
  type: "comment";
  ref: string;
  id: string;
  /** A random name for it, which makes sending it again harmless. */
  key: string;
  comment: NewComment;
}

/** Waits for what the person says about any version of a scene. */
export interface SceneListenMessage extends SceneNames {
  type: "scene-listen";
  ref: string;
  /** The number of the last comment the agent has read. */
  after?: number;
  /** How long to wait for a comment, in seconds. Without it there is no limit. */
  wait?: number;
}

/** Says that the comments up to number `to` have reached the agent. */
export interface SceneDeliveredMessage extends SceneNames {
  type: "scene-delivered";
  to: number;
}

export type ClientMessage =
  | HelloMessage
  | PushMessage
  | ThumbMessage
  | SceneNewMessage
  | SceneAssetMessage
  | SceneStepMessage
  | SceneEditMessage
  | SceneOpenMessage
  | AskMessage
  | AnswerMessage
  | VisibleMessage
  | CommentMessage
  | SceneListenMessage
  | SceneDeliveredMessage;

export type ErrorCode =
  | "bad-message"
  | "bad-path"
  | "too-large"
  | "busy"
  | "timeout"
  | "not-allowed"
  | "not-found"
  | "conflict"
  | "no-viewer"
  | "failed";

/** How other devices can reach the viewer, as the server sends it to each viewer page. */
export interface Reach {
  /** Whether the server listens beyond this machine (`--lan`). */
  lan: boolean;
  /** The address over Tailscale, with the access key, when `lan` and Tailscale has an address. */
  tailscale?: string;
}

/** What has become of a scene's comments. */
export interface CommentState {
  /** The number of the last comment that has reached the agent, or 0. */
  delivered: number;
  /** The number of the last one the agent says it has read, or 0. */
  read: number;
  /** Whether an agent is waiting for the next one. */
  listening: boolean;
}

export type ServerMessage =
  | { type: "welcome"; protocol: number }
  | ({ type: "reach" } & Reach)
  | { type: "snapshot"; artifacts: ArtifactInfo[] }
  | { type: "artifact"; artifact: ArtifactInfo }
  | { type: "pushed"; ref: string; id: string; version: number; unchanged: boolean }
  | { type: "scene"; ref: string; id: string; version: number }
  | { type: "asset"; ref: string; asset: string }
  | { type: "stepped"; ref: string; index: number }
  /** The answer to a `scene-edit`: how many steps are left, and the title of the one that went. */
  | { type: "edited"; ref: string; steps: number; title?: string }
  /**
   * Part of a scene's log. The first step is number 1, and `total` is how many there are. After an edit
   * the whole log comes again, with one more `revision`, and its first part has the `edits` so far.
   */
  | {
      type: "scene-log";
      id: string;
      version: number;
      from: number;
      steps: SceneStep[];
      total: number;
      revision?: number;
      edits?: EditMark[];
    }
  /** One new step. It may repeat one that a `scene-log` has just brought. */
  | {
      type: "scene-step";
      id: string;
      version: number;
      index: number;
      step: SceneStep;
      revision?: number;
    }
  | AskPageMessage
  /** The answer to an `ask`. A picture's `bytes` follow it as binary messages. */
  | { type: "answer"; ref: string; report: ShotReport | SceneReport; bytes: number }
  /** Every comment on the scene a page has open, over all its versions. */
  | ({ type: "comments"; id: string; comments: SceneComment[] } & CommentState)
  | { type: "comment-added"; id: string; comment: SceneComment }
  | ({ type: "comment-state"; id: string } & CommentState)
  | { type: "commented"; ref: string; number: number }
  /** The answer to a `scene-listen`. It is empty when the time ran out. */
  | { type: "heard"; ref: string; comments: HeardComment[] }
  | { type: "error"; ref?: string; code: ErrorCode; message: string };

/** The address of a file in a version, relative to the server. */
export function fileUrl(version: VersionInfo, path = version.entry): string {
  return `/a/${version.token}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** The address of a version's thumbnail, relative to the server. */
export function thumbUrl(version: VersionInfo): string {
  // the answer is cached for good, and a scene's thumbnail changes as it grows
  const { token, thumbStep, thumbRevision } = version;
  const step = thumbStep === undefined ? "" : `?step=${thumbStep}`;
  const revision = thumbRevision === undefined ? "" : `&revision=${thumbRevision}`;
  return `/t/${token}${step}${revision}`;
}

export function latest(artifact: ArtifactInfo): VersionInfo {
  return artifact.versions[artifact.versions.length - 1];
}
