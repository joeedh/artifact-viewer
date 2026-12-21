/**
 * Whether the viewer runs its phone shell, decided once at start: the page's `mobile` flag
 * (`?mobile=1` or `?mobile=0`) wins, then whether the primary pointer is coarse, as a finger is.
 */
export function chooseMobile(
  search = window.location.search,
  coarse = () => window.matchMedia?.("(pointer: coarse)").matches ?? false
): boolean {
  const flag = new URLSearchParams(search).get("mobile");
  return flag === "1" || flag === "0" ? flag === "1" : coarse();
}

export function prefersDark(): boolean {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

export function prefersStillness(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** What the Electron window offers its page, which a browser does not. */
export interface DesktopShell {
  showInFolder(id: string, version: number): Promise<void>;
}

export function desktopShell(): DesktopShell | undefined {
  return (window as { viewerShell?: DesktopShell }).viewerShell;
}
