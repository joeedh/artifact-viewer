import { describe, expect, test } from "vitest";

import { SceneFeed } from "../../src/app/model/scene_feed";
import { Player } from "../../src/app/scene/player";
import { History } from "../../src/app/scene/state";
import type { ClientMessage } from "../../src/shared/protocol";
import type { SceneStep } from "../../src/shared/scene";
import { movedBy, type EditMark } from "../../src/shared/scene_edits";

// a scene whose steps the agent has changed, as the page takes it

const step = (title: string): SceneStep => ({ title, ms: 1000, hold: 500 });
const titles = (steps: readonly SceneStep[]) => steps.map(({ title }) => title).join("");

function told(names: string) {
  const history = new History("y");
  [...names].forEach((title) => history.add(step(title)));
  return history;
}

describe("the player after an edit", () => {
  function opened(names: string, at?: number) {
    const player = new Player(told(names));
    player.toEnd();
    if (at !== undefined) {
      player.seek(at);
    }
    const retell = (now: string, edits: EditMark[]) =>
      player.retell(told(now), movedBy(player.step, edits));
    return { player, retell };
  }

  test("moves to a step that was changed, from what is on the screen", () => {
    const { player, retell } = opened("abc");
    retell("abC", [{ at: 3 }]);
    expect(player.frame).toMatchObject({ to: 3, fraction: 0, from: { ms: 700 } });
    player.tick(700);
    expect([player.step, player.live, player.moving, player.time]).toEqual([3, true, false, 4000]);
  });

  test("goes to the step before when the last is removed, and stays live", () => {
    const { player, retell } = opened("abc");
    retell("ab", [{ at: 3, removed: true }]);
    expect([player.step, player.length]).toEqual([2, 2500]);
    player.tick(700);
    expect([player.step, player.live, player.time]).toEqual([2, true, 2500]);
  });

  test("shows steps that came with the edit after it", () => {
    const { player, retell } = opened("abc");
    retell("acde", [{ at: 2, removed: true }]);
    expect(player.step).toBe(2);
    player.tick(700);
    expect(player.step).toBe(3);
    player.tick(1000);
    player.tick(1000);
    expect([player.step, player.moving]).toEqual([4, false]);
  });

  test("stays where it is when only later steps have changed", () => {
    const { player, retell } = opened("abc", 1200);
    retell("aC", [{ at: 2, removed: true }, { at: 2 }]);
    expect([player.step, player.time, player.live, player.moving]).toEqual([1, 1200, false, false]);
    // even when that step is now the last
    retell("a", [{ at: 2, removed: true }]);
    expect([player.step, player.time]).toEqual([1, 1000]);
  });

  test("plays on", () => {
    const { player, retell } = opened("abc");
    player.play();
    player.tick(1700);
    expect(player.step).toBe(2);
    retell("Abc", [{ at: 1 }]);
    player.tick(700);
    expect([player.step, player.time, player.playing]).toEqual([2, 2500, true]);
    player.tick(600);
    expect(player.step).toBe(3);
  });

  test("a move that is under way goes on, unless its step has changed", () => {
    const { player, retell } = opened("abc");
    player.stepBy(-1);
    player.tick(400);
    retell("abX", [{ at: 3 }]);
    expect(player.frame).toMatchObject({ to: 2, fraction: 0.4 });
    retell("aX", [{ at: 2, removed: true }]);
    expect(player.frame).toMatchObject({ to: 1, fraction: 0 });
  });

  test("a scrub that is taken back ends inside a scene that has become shorter", () => {
    const { player, retell } = opened("abc");
    const saved = player.save();
    player.seek(0);
    retell("ab", [{ at: 3, removed: true }]);
    player.restore(saved);
    expect([player.step, player.time, player.live]).toEqual([2, 2500, true]);
  });
});

describe("the feed", () => {
  function opened() {
    const sent: ClientMessage[] = [];
    const feed = new SceneFeed("a/b/c", 1, (message) => sent.push(message));
    let news = 0;
    feed.onsteps = () => news++;
    const base = { id: "a/b/c", version: 1 };
    const log = (names: string, total = names.length, from = 1, more: object = {}) =>
      feed.receive({
        type: "scene-log",
        ...base,
        from,
        steps: [...names].map(step),
        total,
        ...more,
      });
    const add = (index: number, name: string, revision?: number) =>
      feed.receive({ type: "scene-step", ...base, index, step: step(name), revision });
    return { feed, sent, log, add, news: () => news };
  }

  test("keeps the old steps until every part of the new log is here", async () => {
    const { feed, sent, log, add, news } = opened();
    log("abc");
    const old = feed.steps;
    const edits = [{ at: 1, removed: true }] as const;
    log("b", 3, 1, { revision: 1, edits });
    expect([titles(feed.steps), feed.revision, news()]).toEqual(["abc", 0, 1]);
    log("cd", 3, 2, { revision: 1 });
    expect([titles(feed.steps), feed.revision, news()]).toEqual(["bcd", 1, 2]);
    expect(feed.edits).toEqual(edits);
    expect(titles(old)).toBe("abc");
    add(4, "e", 1);
    expect(titles(feed.steps)).toBe("bcde");
    expect(sent).toEqual([]);
    feed.ask();
    expect(sent).toMatchObject([{ from: 5, revision: 1 }]);
  });

  test("begins again when another edit comes in the middle", () => {
    const { feed, sent, log } = opened();
    log("abc");
    log("a", 3, 1, { revision: 1 });
    log("xy", 2, 1, { revision: 2 });
    expect([titles(feed.steps), feed.revision]).toEqual(["xy", 2]);
    expect(sent).toEqual([]);
  });

  test("asks again for what it cannot place", () => {
    const { feed, sent, log, add } = opened();
    log("ab");
    add(4, "d");
    add(3, "c", 1);
    log("c", 3, 3, { revision: 1 });
    expect(sent).toHaveLength(3);
    expect(sent).toMatchObject([{ from: 3 }, { from: 3 }, { from: 3 }]);
    expect(titles(feed.steps)).toBe("ab");
  });

  test("waits for steps of an edit, and gives up on a scene that is past it", async () => {
    const { feed, log } = opened();
    log("ab");
    const done: string[] = [];
    void feed.reach(2).then(() => done.push("here"));
    void feed.reach(1, 1).then(() => done.push("edited"));
    void feed.reach(9, 1).then(() => done.push("past"));
    await Promise.resolve();
    expect(done).toEqual(["here"]);
    log("a", 1, 1, { revision: 1 });
    await Promise.resolve();
    expect(done).toEqual(["here", "edited"]);
    log("a", 1, 1, { revision: 2 });
    await Promise.resolve();
    expect(done).toEqual(["here", "edited", "past"]);
  });
});
