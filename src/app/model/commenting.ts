import type { CommentMessage, ServerMessage } from "../../shared/protocol";
import type { CommentView, NewComment } from "../../shared/scene_comment";
import type { Subject } from "../scene/controls";
import type { Box } from "../scene/notes";

/** How long the page says what became of a comment, in milliseconds. */
const NEWS_TIME = 6000;

/** A comment that the person has begun, with the step, place and view of their click. */
export interface Draft {
  /** The scene's id. */
  readonly scene: string;
  readonly version: number;
  readonly step: number;
  readonly view: CommentView;
  readonly subject: Subject;
  /** What it is about, in words. */
  readonly words: string;
  /** Where that was on the stage, unless it is the view as a whole. */
  readonly box: Box | undefined;
  text: string;
  /** Set from sending it until the server answers. */
  sending?: { readonly ref: string; readonly key: string };
  /** Why the server did not take it. */
  problem?: string;
}

/** What the person is writing about scenes, one draft for each. */
export class Commenting {
  /** Whether a click on the stage picks what to write about. */
  on = false;
  /** The draft in the form. */
  draft: Draft | undefined;
  /** Whether an agent waits for comments on the scene that is open. */
  listening = false;
  /** What became of the last comment, for a while. */
  news = "";

  private readonly drafts = new Map<string, Draft>();
  /** The highest number that agents have fetched of the open scene's comments. */
  private delivered = 0;
  /** The comment that `news` is about. */
  private sent: { scene: string; number: number } | undefined;
  private newsTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly send: (message: CommentMessage) => void,
    /** Called when any of this has changed. */
    private readonly onchange: () => void
  ) {}

  /** Whether the form is open. */
  get writing(): boolean {
    return this.draft !== undefined;
  }

  /** Whether a click or Enter has yet to say what to write about. */
  get aiming(): boolean {
    return this.on && !this.writing;
  }

  get canSend(): boolean {
    return this.draft !== undefined && !this.draft.sending && this.draft.text.trim() !== "";
  }

  /** Begins to take clicks, or brings back the scene's draft if there is one. */
  start(scene: string) {
    this.on = true;
    this.news = "";
    this.sent = undefined;
    this.draft = this.drafts.get(scene);
    this.onchange();
  }

  /** Another scene opens, and the server has yet to say how its comments stand. */
  forgetScene() {
    this.listening = false;
    this.delivered = 0;
  }

  /** Closes the form and takes no more clicks. A draft with any text is kept. */
  stop() {
    if (!this.on) {
      return;
    }
    if (this.draft?.text.trim() === "") {
      this.drafts.delete(this.draft.scene);
    }
    this.on = false;
    this.draft = undefined;
    this.onchange();
  }

  /** Opens the form for `about`. Text that was written about something else in the scene stays. */
  write(about: Omit<Draft, "text" | "sending" | "problem">) {
    const before = this.drafts.get(about.scene);
    if (before?.sending) {
      return;
    }
    this.on = true;
    this.draft = { ...about, text: before?.text ?? "" };
    this.drafts.set(about.scene, this.draft);
    this.onchange();
  }

  setText(text: string) {
    if (this.draft && !this.draft.sending) {
      this.draft.text = text;
      this.onchange();
    }
  }

  /** Throws the draft away. One that is on its way may arrive all the same. */
  drop() {
    if (this.draft) {
      this.drafts.delete(this.draft.scene);
      this.draft = undefined;
      this.stop();
    }
  }

  submit() {
    if (this.canSend) {
      const draft = this.draft!;
      draft.problem = undefined;
      draft.sending = { ref: `comment-${randomName()}`, key: randomName() };
      this.sendOff(draft);
      this.onchange();
    }
  }

  /** Sends again what a lost connection may have swallowed. The key keeps it from counting twice. */
  resend() {
    for (const draft of this.drafts.values()) {
      if (draft.sending) {
        this.sendOff(draft);
      }
    }
  }

  receive(message: ServerMessage, openScene: string | undefined) {
    switch (message.type) {
      case "comments":
      case "comment-state":
        if (message.id === openScene) {
          this.listening = message.listening;
          this.delivered = message.delivered;
          if (this.sent?.scene === openScene) {
            this.tell();
          }
        }
        break;
      case "commented": {
        const draft = this.withRef(message.ref);
        if (draft) {
          this.drafts.delete(draft.scene);
          this.sent = { scene: draft.scene, number: message.number };
          this.tell();
          if (draft === this.draft) {
            this.on = false;
            this.draft = undefined;
          }
          this.onchange();
        }
        break;
      }
      case "error": {
        const draft = message.ref === undefined ? undefined : this.withRef(message.ref);
        if (draft) {
          draft.sending = undefined;
          draft.problem = message.message.includes("no type this server knows")
            ? "This viewer is too old to take comments. Close it and start it again."
            : message.message;
          this.onchange();
        }
        break;
      }
    }
  }

  private withRef(ref: string): Draft | undefined {
    return [...this.drafts.values()].find(({ sending }) => sending?.ref === ref);
  }

  private sendOff({ scene, version, step, view, subject, text, sending }: Draft) {
    const comment: NewComment = { version, step, text: text.trim(), ...subject, view };
    this.send({ type: "comment", ...sending!, id: scene, comment });
  }

  // by what was delivered, since an agent's command stops listening as soon as it has a comment
  private tell() {
    const has = this.sent!.number <= this.delivered;
    this.news = has ? "The agent has your comment." : "Your comment is kept for the agent.";
    clearTimeout(this.newsTimer);
    this.newsTimer = setTimeout(() => {
      this.news = "";
      this.sent = undefined;
      this.onchange();
    }, NEWS_TIME);
  }
}

// not randomUUID, which a page on another device, over plain HTTP, does not have
function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
