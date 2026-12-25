// how a scene names the parts of a model: the name in the file, escaped, and then the viewer's own
// marks. The step checker (shared/scene_check.ts) knows the same form

const ESCAPES: Record<string, string> = { "/": "%2F", "#": "%23", ":": "%3A", "%": "%25" };

export function escapeName(name: string): string {
  // no step can hold a control character in an address, so one is dropped
  return name.replace(/[/#:%]/g, (c) => ESCAPES[c]).replace(/[\x00-\x1f]/g, "");
}

/** An address for each name, in file order: `Bolt`, then `Bolt#2`, and `#1` for the first unnamed. */
export function addressesFor(model: string, names: readonly (string | undefined)[]): string[] {
  const used = new Map<string, number>();
  return names.map((name) => {
    const plain = escapeName(name ?? "");
    const times = (used.get(plain) ?? 0) + 1;
    used.set(plain, times);
    return `${model}/${plain}${times > 1 || plain === "" ? `#${times}` : ""}`;
  });
}

/** The model an address is in. */
export function modelOf(address: string): string {
  return /^[^/:]*/.exec(address)![0];
}
