/** What the timeline and its commands see of a scene, and do to it. */
export interface SceneControls {
  /** The step on screen, from 1, or 0 before the first. */
  readonly step: number;
  readonly steps: number;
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
}
