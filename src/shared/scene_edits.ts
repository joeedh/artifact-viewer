// steps are kept as they came, and what an agent changes in them is kept as edits.
// docs/plans/2026-12-25-trial-requests.md has the reasons

/** What an edit does to the numbers of steps. The step at `at` is replaced or removed. */
export interface EditMark {
  at: number;
  removed?: true;
}

/** An edit with what it needs to be made again. */
export interface Edit<T> extends EditMark {
  /** How many steps had been added when it was made, with those that had been removed. */
  after: number;
  /** What it puts there, unless it removes. */
  step?: T;
}

/** The steps that are left of all that were `added`, once every edit has been made in its turn. */
export function withEdits<T>(added: readonly T[], edits: readonly Edit<T>[]): T[] {
  const steps: T[] = [];
  let taken = 0;
  for (const { after, at, removed, step } of edits) {
    steps.push(...added.slice(taken, after));
    taken = after;
    if (removed) {
      steps.splice(at - 1, 1);
    } else {
      steps[at - 1] = step!;
    }
  }
  return steps.concat(added.slice(taken));
}

/** The number that step `step` has after `edits`, and whether they touched anything up to it. */
export function movedBy(
  step: number,
  edits: readonly EditMark[]
): { step: number; changed: boolean } {
  let changed = false;
  for (const { at, removed } of edits) {
    if (at <= step) {
      changed = true;
      step = removed ? Math.max(1, step - 1) : step;
    }
  }
  return { step, changed };
}
