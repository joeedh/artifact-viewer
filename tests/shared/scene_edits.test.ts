import { expect, test } from "vitest";

import { movedBy, withEdits, type Edit } from "../../src/shared/scene_edits";

// an agent's edits, against a plain list that is changed as they come

/** Numbers that look random and are the same each time. */
function dice(seed: number) {
  return (sides: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % sides;
  };
}

test("the steps on disk and the edits after them make the list an agent has", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const roll = dice(seed * 7919);
    const added: string[] = [];
    const edits: Edit<string>[] = [];
    const list: { step: string; was: number }[] = [];
    // each step's place in the list before some of the edits, to see where it goes
    const seen: { revision: number; steps: typeof list }[] = [];
    for (let i = 0; i < 40; i++) {
      const at = roll(Math.max(1, list.length)) + 1;
      const what = list.length < 2 ? 0 : roll(4);
      if (what <= 1) {
        added.push(`s${i}`);
        list.push({ step: `s${i}`, was: i });
      } else if (what === 2) {
        edits.push({ after: added.length, at, step: `r${i}` });
        list[at - 1] = { ...list[at - 1], step: `r${i}` };
      } else {
        edits.push({ after: added.length, at, removed: true });
        list.splice(at - 1, 1);
      }
      seen.push({ revision: edits.length, steps: [...list] });
    }
    expect(withEdits(added, edits)).toEqual(list.map(({ step }) => step));

    for (const { revision, steps } of seen) {
      steps.forEach(({ was }, i) => {
        const now = list.findIndex((one) => one.was === was);
        const { step, changed } = movedBy(i + 1, edits.slice(revision));
        if (now >= 0) {
          expect(step).toBe(now + 1);
        }
        // unchanged means that everything up to it is as it was
        const same = steps.slice(0, i + 1).every((one, k) => list[k]?.step === one.step);
        expect(changed || same, `seed ${seed}`).toBe(true);
        expect(step).toBeGreaterThanOrEqual(1);
      });
    }
  }
});
