import type { HeardComment } from "../shared/scene_comment";
import { RefusedByViewer, type ViewerClient } from "./client";

/** How long to go on trying when the viewer has gone, since it may only be restarting. */
const GIVE_UP = 5 * 60_000;
const RETRY = 2000;

export interface Listening {
  name: string;
  after?: number;
  /** In seconds. Without it there is no limit. */
  wait?: number;
}

/**
 * Waits for comments on a scene, and answers them with the connection they came by. It connects
 * again when the connection is lost, but not when the first one fails or the viewer refuses.
 */
export async function listen(
  connect: () => Promise<ViewerClient>,
  { name, after, wait }: Listening,
  { giveUp = GIVE_UP, retry = RETRY } = {}
): Promise<{ comments: HeardComment[]; client: ViewerClient }> {
  const start = Date.now();
  const leftOf = (seconds: number) => Math.max(0, seconds - (Date.now() - start) / 1000);
  let client = await connect();
  for (;;) {
    try {
      const left = wait === undefined ? undefined : leftOf(wait);
      const comments = await client.listen(name, {
        ...(after === undefined ? {} : { after }),
        ...(left === undefined ? {} : { wait: left }),
      });
      return { comments, client };
    } catch (error) {
      client.close();
      if (error instanceof RefusedByViewer) {
        throw error;
      }
    }
    const patience = wait === undefined ? giveUp : Math.min(giveUp, leftOf(wait) * 1000);
    client = await connectAgain(connect, patience, retry);
  }
}

async function connectAgain(
  connect: () => Promise<ViewerClient>,
  giveUp: number,
  retry: number
): Promise<ViewerClient> {
  const lost = Date.now();
  for (;;) {
    await new Promise((done) => setTimeout(done, retry));
    try {
      return await connect();
    } catch (error) {
      if (Date.now() - lost >= giveUp) {
        const why = error instanceof Error ? error.message : String(error);
        throw new Error(`The connection to the viewer was lost, and it has not come back. ${why}`);
      }
    }
  }
}

/** The command that says these comments have been read, and waits for the next one. */
export function nextCommand(
  name: string,
  after: number | undefined,
  options: Record<string, string | undefined>
): string {
  const words = ["artifact", "scene", "listen", name];
  for (const [option, value] of Object.entries(options)) {
    if (value !== undefined) {
      words.push(`--${option}`, value);
    }
  }
  if (after !== undefined) {
    words.push("--after", String(after));
  }
  // single quotes keep a word whole in both sh and PowerShell, which differ on one inside them
  return words
    .map((word) =>
      /^[\w./:=-]+$/.test(word) ? word : word.includes("'") ? `"${word}"` : `'${word}'`
    )
    .join(" ");
}
