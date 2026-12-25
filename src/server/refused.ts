import type { ErrorCode } from "../shared/protocol";

/** A request the server turns down, with the reason a person can read. */
export class Refused extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message);
  }
}
