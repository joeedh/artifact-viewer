import { randomUUID } from "node:crypto";

import {
  MAX_SHOT_SIDE,
  type AnswerMessage,
  type AskMessage,
  type AskPageMessage,
} from "../shared/protocol";
import type { SceneComment } from "../shared/scene_comment";
import { Refused } from "./refused";

/** How long to wait for one page before asking another too, and for all of them, in milliseconds. */
export interface Patience {
  next: number;
  all: number;
}

const PATIENCE: Patience = { next: 10_000, all: 45_000 };
const LEAST_SIDE = 16;

/** An open page of the viewer that can be asked about a scene. */
export interface Page {
  /** Where it comes in the order of asking, the least first, or undefined if it cannot answer. */
  rank(id: string, version: number): number | undefined;
  send(message: AskPageMessage): void;
}

/** A page's answer, with its picture where it has one. */
export interface Answer {
  report: NonNullable<AnswerMessage["report"]>;
  data?: Buffer;
}

type Asking = { page: Page; done(answer: Answer | Refused): void };

/** Why an answer is not to the question, as from a page that is older than the server. */
function misses(
  { at, revision }: Omit<AskPageMessage, "ref">,
  { report }: Answer
): Refused | undefined {
  const isWhole =
    (at === undefined || ("at" in report && report.at === at)) && report.revision === revision;
  return isWhole
    ? undefined
    : new Refused("failed", "The open page is older than the viewer. Ask the user to reload it.");
}

/** The questions that pages have been asked and have not answered. */
export class Asks {
  private readonly open = new Map<string, Asking>();
  private readonly ends = new Set<(reason: Refused) => void>();

  constructor(private readonly patience = PATIENCE) {}

  /**
   * Asks one page after another until one answers. A page that says it cannot is passed over at
   * once. One that is only slow may still answer after the next has been asked.
   */
  ask(question: Omit<AskPageMessage, "ref">, pages: () => Iterable<Page>): Promise<Answer> {
    const { id, version } = question;
    const asked = new Set<Page>();
    const refs = new Set<string>();
    let reason = new Refused(
      "no-viewer",
      "No page of the viewer is open to look at the scene. Ask the user to open one."
    );
    return new Promise((resolve, reject) => {
      let nextTimer: NodeJS.Timeout | undefined;
      const end = (how: () => void) => {
        clearTimeout(nextTimer);
        clearTimeout(lastTimer);
        this.ends.delete(giveUp);
        refs.forEach((ref) => this.open.delete(ref));
        how();
      };
      const giveUp = (why: Refused) => end(() => reject(why));
      const askNext = () => {
        clearTimeout(nextTimer);
        const [page] = [...pages()]
          .filter((one) => !asked.has(one) && one.rank(id, version) !== undefined)
          .sort((a, b) => a.rank(id, version)! - b.rank(id, version)!);
        if (!page) {
          if (refs.size === 0) {
            giveUp(reason);
          }
          return;
        }
        asked.add(page);
        const ref = randomUUID();
        refs.add(ref);
        const done = (answer: Answer | Refused) => {
          this.open.delete(ref);
          refs.delete(ref);
          const wrong = answer instanceof Refused ? answer : misses(question, answer);
          if (wrong) {
            reason = wrong;
            askNext();
          } else {
            end(() => resolve(answer as Answer));
          }
        };
        this.open.set(ref, { page, done });
        nextTimer = setTimeout(askNext, this.patience.next);
        page.send({ ...question, ref });
      };
      const lastTimer = setTimeout(
        () => giveUp(new Refused("timeout", "No page of the viewer answered in time.")),
        this.patience.all
      );
      this.ends.add(giveUp);
      askNext();
    });
  }

  /** Whether `page` was asked `ref` and the answer is still wanted. */
  awaits(page: Page, ref: string): boolean {
    return this.open.get(ref)?.page === page;
  }

  /** Takes a page's answer. One that nobody waits for is left out. */
  answer(page: Page, ref: string, answer: Answer | Refused) {
    if (this.awaits(page, ref)) {
      this.open.get(ref)!.done(answer);
    }
  }

  /** Passes over a page that has gone. */
  drop(page: Page) {
    for (const asking of [...this.open.values()]) {
      if (asking.page === page) {
        asking.done(new Refused("failed", "The page that was asked was closed."));
      }
    }
  }

  close() {
    [...this.ends].forEach((giveUp) => giveUp(new Refused("failed", "The viewer is closing.")));
  }
}

/** The size of the stage a comment was written on, made smaller where a picture cannot have it. */
function sizeOf({ view }: SceneComment) {
  const shrink = Math.min(1, MAX_SHOT_SIDE / Math.max(...view.size));
  const [width, height] = view.size.map((side) => Math.max(LEAST_SIDE, Math.round(side * shrink)));
  return { width, height };
}

/**
 * Checks an agent's question, and fills in what it leaves out. `comment` is the one it names, which
 * brings its own step and size.
 */
export function readQuestion(
  message: AskMessage,
  steps: number,
  comment?: SceneComment
): Omit<AskPageMessage, "type" | "ref" | "id" | "version"> {
  const usual = comment ? sizeOf(comment) : { width: 1280, height: 800 };
  const { what, width = usual.width, height = usual.height, notes = true, at } = message;
  const step = comment?.step ?? message.step ?? steps;
  if (what !== "shot" && what !== "inspect") {
    throw new Refused("bad-message", '"what" must be "shot" or "inspect".');
  }
  if (steps === 0) {
    throw new Refused("not-found", "The scene has no steps yet.");
  }
  if (!Number.isSafeInteger(step) || step < 1 || step > steps) {
    throw new Refused("not-found", `There is no step ${step}. The scene has ${steps}.`);
  }
  for (const side of [width, height]) {
    if (!Number.isSafeInteger(side) || side < LEAST_SIDE || side > MAX_SHOT_SIDE) {
      const range = `from ${LEAST_SIDE} to ${MAX_SHOT_SIDE}`;
      throw new Refused("bad-message", `A picture's sides must be whole numbers ${range}.`);
    }
  }
  if (typeof notes !== "boolean") {
    throw new Refused("bad-message", '"notes" must be true or false.');
  }
  if (at !== undefined) {
    if (typeof at !== "number" || !(at >= 0 && at <= 1)) {
      throw new Refused("bad-message", '"at" must be a number from 0 to 1.');
    }
    if (what !== "shot" || comment) {
      throw new Refused("bad-message", '"at" goes with a shot of a step.');
    }
  }
  if (comment) {
    if (what !== "shot" || message.step !== undefined) {
      throw new Refused("bad-message", '"comment" goes with a shot, and not with "step".');
    }
    if (comment.version !== message.version) {
      const which = `Comment ${comment.number} is about version ${comment.version}`;
      throw new Refused("not-found", `${which} of the scene, and not ${message.version}.`);
    }
  }
  return {
    what,
    step,
    width,
    height,
    notes,
    ...(at === undefined ? {} : { at }),
    ...(comment ? { comment } : {}),
  };
}
