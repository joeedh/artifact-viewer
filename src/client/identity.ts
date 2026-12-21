import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type { SessionRef } from "../shared/protocol";

const KEY_LENGTH = 8;

/** The project a git common directory belongs to. Every worktree of a repo shares that directory. */
export function projectOfGitDir(commonDir: string): string {
  const name = basename(commonDir);
  // a submodule's is .git/modules/<name>, and a bare repo's is <name>.git
  return name === ".git" ? basename(dirname(commonDir)) : name.replace(/\.git$/, "");
}

/** The project a folder belongs to: its git repo, or else the folder itself. */
export function findProject(cwd = process.cwd()): string {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio   : ["ignore", "pipe", "ignore"],
    });
    return projectOfGitDir(resolve(out.trim()));
  } catch {
    return basename(resolve(cwd));
  }
}

interface SessionFile {
  sessionId?: unknown;
  name?: unknown;
  updatedAt?: unknown;
}

/** The name Claude Code gave a session, from the file it keeps for each running one. */
export function sessionName(
  id: string,
  dir = join(homedir(), ".claude", "sessions")
): string | undefined {
  let best: { name: string; at: number } | undefined;
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((file) => file.endsWith(".json"));
  } catch {
    return undefined;
  }
  for (const file of files) {
    try {
      const data = JSON.parse(readFileSync(join(dir, file), "utf8")) as SessionFile;
      const at = typeof data.updatedAt === "number" ? data.updatedAt : 0;
      if (data.sessionId === id && typeof data.name === "string" && at >= (best?.at ?? 0)) {
        best = { name: data.name, at };
      }
    } catch {
      // a file being rewritten is skipped
    }
  }
  return best?.name;
}

/** The session this process runs in, or undefined outside Claude Code. */
export function findSession(env = process.env): SessionRef | undefined {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!id) {
    return undefined;
  }
  const key = id.slice(0, KEY_LENGTH);
  return { key, label: sessionName(id) ?? `Session ${key}` };
}
