const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long ago `time` was, in as few words as a thumbnail's caption can hold. */
export function ago(time: number, now = Date.now()): string {
  const past = now - time;
  if (past < MINUTE) {
    return "just now";
  }
  if (past < HOUR) {
    return `${Math.floor(past / MINUTE)} min ago`;
  }
  const then = new Date(time);
  const today = new Date(now);
  const days = Math.round((startOfDay(today) - startOfDay(then)) / (24 * HOUR));
  if (days === 0) {
    return `${Math.floor(past / HOUR)} h ago`;
  }
  if (days === 1) {
    return "yesterday";
  }
  const sameYear = then.getFullYear() === today.getFullYear();
  return then.toLocaleDateString(undefined, {
    day  : "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** The full date and time, for the details. */
export function fullTime(time: number): string {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} bytes`;
  }
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1000;
  let unit = 0;
  while (size >= 999.5 && unit < units.length - 1) {
    size /= 1000;
    unit++;
  }
  return `${size >= 99.5 ? Math.round(size) : Number(size.toFixed(1))} ${units[unit]}`;
}
