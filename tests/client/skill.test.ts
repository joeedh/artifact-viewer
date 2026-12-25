import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

import { readSteps, withAssets } from "../../src/client/scene_cli";
import { checkStep } from "../../src/shared/scene_check";

// the examples that teach agents to write steps must be steps that the viewer takes

const DIR = "skills/show-scene";

test("every example in the show-scene skill passes the step checker", async () => {
  let count = 0;
  for (const name of (await readdir(DIR)).filter((file) => file.endsWith(".md"))) {
    const text = (await readFile(join(DIR, name), "utf8")).replaceAll("\r\n", "\n");
    for (const [, body] of text.matchAll(/^```jsonl?\n([\s\S]*?)^```$/gm)) {
      for (const step of readSteps(body)) {
        const ready = withAssets(step, () => ({ asset: `${"0".repeat(32)}/file` }));
        expect(() => checkStep(ready), `${name}: ${body}`).not.toThrow();
        count++;
      }
    }
  }
  expect(count).toBeGreaterThan(10);
});
