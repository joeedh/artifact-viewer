import type { ServerMessage } from "../../shared/protocol";
import type { SceneComment } from "../../shared/scene_comment";

/** What the person has said about the scene that is open, over all its versions. */
export class SceneComments {
  /** Whether an agent waits for the next one. */
  listening = false;
  /** The highest number that agents have fetched. */
  delivered = 0;
  /** The number of the comment whose text is shown on the stage, or 0. */
  shown = 0;

  private scene = "";
  private list: SceneComment[] = [];
  /** The highest number that an agent has said it read. */
  private read = 0;

  /** A scene opens. Its comments stay if it is another version of the same one. */
  open(scene: string) {
    if (scene !== this.scene) {
      Object.assign(this, { scene, list: [], listening: false, delivered: 0, read: 0, shown: 0 });
    }
  }

  /** The comments on a scene, the oldest first, or none if it is not the one that is open. */
  on(scene: string | undefined): readonly SceneComment[] {
    return scene === this.scene ? this.list : [];
  }

  /** What has become of a comment, in words. */
  fateOf({ number }: SceneComment): string {
    return number <= this.read
      ? "Read"
      : number <= this.delivered
        ? "Delivered"
        : "Waiting for the agent";
  }

  receive(message: ServerMessage) {
    if (!("id" in message) || message.id !== this.scene) {
      return;
    }
    if (message.type === "comment-added") {
      const { comment } = message;
      this.list = [...this.list.filter(({ number }) => number !== comment.number), comment];
    } else if (message.type === "comments" || message.type === "comment-state") {
      const { listening, delivered, read } = message;
      Object.assign(this, { listening, delivered, read });
      this.list = message.type === "comments" ? message.comments : this.list;
    }
  }
}
