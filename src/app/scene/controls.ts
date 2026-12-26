import type { CommentView, NewComment } from "../../shared/scene_comment";
import type { Offset, Point } from "./camera";
import type { Box } from "./notes";

/** What a comment is about: a place, an agent's note, or, with neither, the view as a whole. */
export type Subject = Pick<NewComment, "at" | "hit" | "note">;

/** What the person pointed at. */
export interface Found {
  readonly subject: Subject;
  /** What it is, in words. */
  readonly words: string;
  /** Where it is on the stage, in CSS pixels. */
  readonly box: Box;
}

/** What the timeline, comments and their commands see of a scene, and do to it. */
export interface SceneControls {
  /** The step on screen, from 1, or 0 before the first. */
  readonly step: number;
  readonly steps: number;
  /** How many edits the steps shown have had. Later ones wait while `stepsWait` is set. */
  readonly revision: number;
  readonly title: string;
  readonly playing: boolean;
  /** Whether it follows new steps as they come. */
  readonly live: boolean;
  /** Whether the person has moved the camera from where the agent put it. */
  readonly cameraFree: boolean;

  /** The place on the timeline and the timeline's length, in milliseconds. */
  readonly time: number;
  readonly length: number;
  /** Where on the timeline each step has come to rest. */
  readonly stops: readonly number[];

  togglePlay(): void;
  stepBy(dir: number): void;
  goLive(): void;
  /** Moves the camera back to where the agent has it at the step on screen. */
  returnCamera(): void;
  seek(time: number): void;
  /** Where the timeline is, for a scrub that is taken back. */
  saveTime(): unknown;
  restoreTime(saved: unknown): void;

  /** Whether it is this version of a scene, loaded as far as `step` and on the stage. */
  holds(id: string, version: number, step: number): boolean;
  /**
   * Goes to a step and takes the camera to where a comment was written. Answers the zoom and pan that
   * belong to it, which are the stage's to set.
   */
  lookThrough(step: number, view: CommentView): Offset;

  /** While true, steps that come and edits wait to be shown. */
  stepsWait: boolean;
  /** Ends any move at once, so that the picture is of one step. Answers whether its files are here. */
  settle(): boolean;
  /** The camera the person sees through, and their zoom and pan. */
  readonly seen: CommentView;
  /** What is at a point of the stage, once the scene has settled. */
  findAt(point: Point): Found | undefined;
  /** Where on the stage a place of the step on screen is now. */
  whereIs(at: NonNullable<Subject["at"]>): Point | undefined;
  /** Where on the stage an agent's note is, if it can be seen. */
  noteAt(id: string): Box | undefined;
}
