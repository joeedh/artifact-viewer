import { describe, expect, test } from "vitest";

import { kindOf, mimeOf } from "../../src/shared/kinds";
import { badFileList, badFilePath, plainLabel, slug, SLUG_MAX } from "../../src/shared/names";

describe("slug", () => {
  test("folds case and spaces without a hash", () => {
    expect(slug("Render 02.PNG")).toBe("render-02.png");
  });

  test("keeps names apart that differ only in what was lost", () => {
    const names = ["图.png", "画.png", "a/b", "a:b", "é", "e"];
    expect(new Set(names.map(slug)).size).toBe(names.length);
  });

  test("puts the extension last when it adds a hash", () => {
    expect(slug("图 one.png")).toMatch(/^one-[a-z0-9]{6}\.png$/);
  });

  test("never makes a name Windows reserves, or one that could leave a folder", () => {
    for (const name of ["CON", "con.txt", "nul", "lpt1.png", "..", ".", "", "...", "../../x"]) {
      const made = slug(name);
      expect(made).toMatch(/^[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$/);
      expect(made).not.toMatch(/^(con|nul|lpt1)(\.|$)/);
    }
  });

  test("stays within its length, and apart from another long name", () => {
    const long = "x".repeat(300);
    expect(slug(long).length).toBeLessThanOrEqual(SLUG_MAX);
    expect(slug(long)).not.toBe(slug(long + "y"));
  });

  test("is settled: a slug is its own slug", () => {
    for (const name of ["图.png", "CON", "x".repeat(300), "A b", "a..b-"]) {
      expect(slug(slug(name))).toBe(slug(name));
    }
  });
});

describe("file paths", () => {
  test("accepts ordinary ones", () => {
    expect(badFileList(["index.html", "textures/wood 1.png", "图.png"])).toBeUndefined();
  });

  test.each([
    "",
    "../x",
    "a/../../x",
    "/etc/passwd",
    "C:/x",
    "C:x",
    "a\\b",
    "a//b",
    "./a",
    "a/.",
    "x.txt:stream",
    "con",
    "a/NUL.txt",
    "COM¹",
    "a.",
    "a ",
    "a\nb",
    "a\x00b",
    "a?",
    "y".repeat(500),
  ])("refuses %j", (path) => {
    expect(badFilePath(path)).toBeTypeOf("string");
  });

  test("refuses files that would land on each other", () => {
    expect(badFileList(["a.png", "A.png"])).toMatch(/share/);
    expect(badFileList(["a/b", "a"])).toMatch(/both/);
  });
});

test("plainLabel leaves nothing that opens an element or an entity", () => {
  expect(plainLabel("<img src=x onerror=alert(1)>&lt;b")).not.toMatch(/[<>&]/);
});

test("kinds do not trip over names on Object.prototype", () => {
  expect(kindOf("x.constructor")).toBe("other");
  expect(mimeOf("x.constructor")).toBe("application/octet-stream");
  expect(kindOf("a/b.GLB")).toBe("model");
  expect(kindOf(".png")).toBe("other");
});
