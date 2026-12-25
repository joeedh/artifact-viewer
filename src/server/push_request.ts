import { badFileList, slug } from "../shared/names";
import {
  MAX_FILES,
  MAX_PUSH,
  type FileInfo,
  type HelloMessage,
  type Labelled,
  type PushMessage,
  type SessionRef,
  type UpAxis,
} from "../shared/protocol";
import type { Heading, PushMeta, Upload } from "./incoming";
import { Refused } from "./refused";

const LABEL_MAX = 200;
const NOTE_MAX = 4000;

export function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Refused("bad-message", `"${field}" must be text.`);
  }
  const text = value.trim();
  return text === "" ? undefined : text.slice(0, max);
}

function labelled(value: unknown, field: string, fallback: string): Labelled {
  const label = optionalText(value, field, LABEL_MAX) ?? fallback;
  return { key: slug(label), label };
}

function sessionOf(ref: SessionRef | undefined): Labelled {
  if (ref === undefined) {
    return { key: "unnamed", label: "Unnamed session" };
  }
  if (typeof ref !== "object" || ref === null) {
    throw new Refused("bad-message", '"session" must be an object with a "label".');
  }
  const session = labelled(ref.label, "session.label", "Unnamed session");
  const key = optionalText(ref.key, "session.key", LABEL_MAX);
  return key === undefined ? session : { key: slug(key), label: session.label };
}

type Named = Pick<PushMessage, "name" | "project" | "session" | "title" | "note">;

/** Works out where a message files something, and what it calls it. */
export function readHeading(message: Named, hello: HelloMessage | undefined): Heading {
  const name = optionalText(message.name, "name", LABEL_MAX);
  if (name === undefined) {
    throw new Refused("bad-message", 'This needs a "name".');
  }
  const note = optionalText(message.note, "note", NOTE_MAX);
  return {
    project: labelled(message.project ?? hello?.project, "project", "Unsorted"),
    session: sessionOf(message.session ?? hello?.session),
    name   : slug(name),
    title  : optionalText(message.title, "title", LABEL_MAX) ?? name,
    ...(note === undefined ? {} : { note }),
  };
}

/** Checks the list of files that a message announces. */
export function readFiles(files: FileInfo[] | undefined, wanted: string | undefined): Upload {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Refused("bad-message", '"files" must list at least one file.');
  }
  if (files.length > MAX_FILES) {
    throw new Refused("too-large", `A push may hold at most ${MAX_FILES} files.`);
  }
  const clean = files.map((file) => {
    if (typeof file?.path !== "string" || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Refused("bad-message", "Each file needs a path and a size in bytes.");
    }
    return { path: file.path, size: file.size };
  });
  const badPath = badFileList(clean.map((file) => file.path));
  if (badPath !== undefined) {
    throw new Refused("bad-path", badPath);
  }
  if (clean.reduce((sum, file) => sum + file.size, 0) > MAX_PUSH) {
    throw new Refused("too-large", "A push may hold at most 1 GB.");
  }
  const entry = wanted ?? clean[0].path;
  if (!clean.some((file) => file.path === entry)) {
    throw new Refused("bad-message", '"entry" must be one of the files.');
  }
  return { files: clean, entry };
}

export function readUp(up: unknown): UpAxis | undefined {
  if (up !== undefined && up !== "y" && up !== "z") {
    throw new Refused("bad-message", '"up" must be "y" or "z".');
  }
  return up;
}

/** Checks a push and works out where it files, and the bytes it carries when it is a small one. */
export function readPush(
  message: PushMessage,
  hello: HelloMessage | undefined
): { meta: PushMeta; content: Buffer | undefined } {
  const heading = readHeading(message, hello);

  let content: Buffer | undefined;
  let files = message.files;
  if (files === undefined) {
    if (typeof message.text === "string") {
      content = Buffer.from(message.text, "utf8");
    } else if (typeof message.base64 === "string") {
      content = Buffer.from(message.base64, "base64");
    } else {
      throw new Refused("bad-message", 'A push needs "text", "base64" or "files".');
    }
    const path = optionalText(message.filename, "filename", 400) ?? message.name.trim();
    files = [{ path, size: content.length }];
  }
  const up = readUp(message.up);
  return {
    content,
    meta: { ...heading, ...readFiles(files, message.entry), ...(up === undefined ? {} : { up }) },
  };
}
