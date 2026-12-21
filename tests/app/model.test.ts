import { expect, test } from "vitest";

import { qrPath, withoutKey } from "../../src/app/editors/connect/qr_path";
import { layoutRamp } from "../../src/app/editors/library/ramp_layout";
import { Library } from "../../src/app/model/library";
import { ago, fileSize } from "../../src/app/model/time";
import { resolveMarkdownSource } from "../../src/app/stage/markdown_source";
import type { ArtifactInfo, VersionInfo } from "../../src/shared/protocol";

const OPTIONS = { width: 600, first: 300, floor: 80, gap: 10, caption: 40 };

test("the ramp gives the newest a row to itself and shrinks down the page", () => {
  const ratios = Array.from({ length: 60 }, (_, i) => [1.5, 0.75, 1, 2, 1.33][i % 5]);
  const rows = layoutRamp(ratios, OPTIONS);
  expect(rows[0].cells).toEqual([{ index: 0, x: 0, width: 600 }]);
  expect(rows.flatMap((r) => r.cells.map((c) => c.index))).toEqual(ratios.map((_, i) => i));
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i].height).toBeLessThanOrEqual(Math.max(rows[i - 1].height, 100));
    expect(rows[i].y).toBe(rows[i - 1].y + rows[i - 1].height + 50);
  }
  // every full row reaches the right edge, to within rounding
  for (const row of rows.slice(1, -1)) {
    const last = row.cells.at(-1)!;
    expect(Math.abs(last.x + last.width - 600)).toBeLessThanOrEqual(row.cells.length);
  }
  // no full row is much shorter than the floor
  expect(Math.min(...rows.slice(1, -1).map((r) => r.height))).toBeGreaterThanOrEqual(
    OPTIONS.floor * 0.75
  );
});

test("the ramp keeps a very tall or wide picture to a sensible shape", () => {
  const rows = layoutRamp([0.05, 40, 40, 0.01], OPTIONS);
  expect(rows[0].height).toBe(300);
  for (const cell of rows.slice(1).flatMap((r) => r.cells)) {
    expect(cell.width).toBeGreaterThan(20);
  }
  expect(layoutRamp([], OPTIONS)).toEqual([]);
  expect(layoutRamp([1], { ...OPTIONS, width: 0 })).toEqual([]);
});

function version(time: number, extra: Partial<VersionInfo> = {}): VersionInfo {
  return {
    version: 1,
    token  : `t${time}`,
    time,
    kind : "image",
    entry: "a.png",
    title: "a.png",
    bytes: 10,
    files: [{ path: "a.png", size: 10 }],
    ...extra,
  } as VersionInfo;
}

function info(id: string, project: string, time: number): ArtifactInfo {
  return {
    id,
    name    : id.split("/").at(-1)!,
    project : { key: project, label: project },
    session : { key: "s", label: "Session" },
    versions: [version(time)],
  } as ArtifactInfo;
}

test("the library sorts by recency, and a project keeps its hue as others arrive", () => {
  const library = new Library();
  library.replaceAll([info("a/s/one", "a", 1), info("b/s/two", "b", 2)]);
  expect(library.shown.map((a) => a.name)).toEqual(["two", "one"]);
  const hues = library.projects.map((p) => [p.key, p.hue]);

  library.upsert(info("c/s/three", "c", 3));
  for (const [key, hue] of hues) {
    expect(library.projects.find((p) => p.key === key)!.hue).toBe(hue);
  }
  const all = library.projects.map((p) => p.hue).sort((x, y) => x - y);
  expect(Math.min(...all.slice(1).map((h, i) => h - all[i]))).toBeGreaterThan(30);

  library.project = library.projects.find((p) => p.key === "b")!.uid;
  expect(library.shown.map((a) => a.name)).toEqual(["two"]);
  library.project = -1;
  library.search = "THR";
  expect(library.shown.map((a) => a.name)).toEqual(["three"]);
});

test("times and sizes read as a caption would say them", () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime();
  expect(ago(now - 5_000, now)).toBe("just now");
  expect(ago(now - 7 * 60_000, now)).toBe("7 min ago");
  expect(ago(now - 3 * 3_600_000, now)).toBe("3 h ago");
  expect(ago(new Date(2026, 11, 19, 23, 0).getTime(), now)).toBe("yesterday");
  expect(fileSize(999)).toBe("999 bytes");
  expect(fileSize(1_850)).toBe("1.9 KB");
  expect(fileSize(999_999)).toBe("1 MB");
});

test("a document's pictures come only from the files pushed with it", () => {
  const v = version(1, {
    entry: "docs/notes.md",
    files: [
      { path: "docs/notes.md", size: 1 },
      { path: "docs/img/a b.png", size: 1 },
      { path: "top.png", size: 1 },
    ],
  });
  expect(resolveMarkdownSource(v, "img/a%20b.png")).toMatch(/\/docs\/img\/a%20b\.png$/);
  expect(resolveMarkdownSource(v, "../top.png")).toMatch(/\/top\.png$/);
  expect(resolveMarkdownSource(v, "../../../etc/passwd")).toBeUndefined();
  expect(resolveMarkdownSource(v, "https://tracker.example/pixel.png")).toBeUndefined();
  expect(resolveMarkdownSource(v, "//tracker.example/pixel.png")).toBeUndefined();
  expect(resolveMarkdownSource(v, "missing.png")).toBeUndefined();
  expect(resolveMarkdownSource(v, "data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
});

test("the Tailscale QR code has its quiet zone, and the shown address has no key", () => {
  const { size, d } = qrPath("http://100.101.2.3:7787/?key=abcdefghijklmnopqrstuvwxyz012345");
  // version 3 is 29 modules across, and the quiet zone adds 4 on each side
  expect(size).toBeGreaterThanOrEqual(29 + 8);
  expect(d.startsWith("M4 4h1v1h-1z")).toBe(true);
  expect(d).not.toMatch(/M[0-3] /);
  expect(withoutKey("http://100.101.2.3:7787/?key=secret")).toBe("http://100.101.2.3:7787/");
});
