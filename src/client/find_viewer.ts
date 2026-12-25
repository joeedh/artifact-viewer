import { slug } from "../shared/names";
import type { SessionRef, UpAxis } from "../shared/protocol";
import { answers, readLock } from "../server/lock";
import { defaultRoot } from "../server/paths";
import { ViewerClient } from "./client";
import { findProject, findSession } from "./identity";

/** An error whose message is enough, with no stack. */
export class UserError extends Error {}

/** The options that say which viewer to use, and where in it to file things. */
export const WHERE = {
  project: { type: "string" },
  session: { type: "string" },
  url    : { type: "string" },
  key    : { type: "string" },
} as const;

export type Where = { [K in keyof typeof WHERE]?: string };

async function findViewer({ url, key }: Where): Promise<string> {
  if (url !== undefined) {
    const at = new URL(url.includes("://") ? url : `http://${url}`);
    at.protocol = at.protocol === "https:" || at.protocol === "wss:" ? "wss:" : "ws:";
    at.pathname = "/ws";
    if (key !== undefined) {
      at.searchParams.set("key", key);
    }
    return at.href;
  }
  const lock = await readLock(defaultRoot());
  if (!lock || !(await answers(lock.port))) {
    throw new UserError(
      "The artifact viewer is not running. Start it with `pnpm start`, or `pnpm serve` for no window."
    );
  }
  return `ws://127.0.0.1:${lock.port}/ws`;
}

/** Connects to the viewer, as this project and session unless the options name others. */
export async function connect(where: Where): Promise<ViewerClient> {
  const session: SessionRef | undefined =
    where.session === undefined
      ? findSession()
      : { key: slug(where.session), label: where.session };
  return ViewerClient.connect(await findViewer(where), {
    project: where.project ?? findProject(),
    ...(session === undefined ? {} : { session }),
  });
}

export function readUp(up: string | undefined): UpAxis | undefined {
  if (up !== undefined && up !== "y" && up !== "z") {
    throw new UserError("--up is y or z.");
  }
  return up;
}
