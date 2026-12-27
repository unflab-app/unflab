// node --test .github/actions/worker-pool/*.test.mjs
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { runWorker } from "./pool.mjs";

// A pretend run. Uploads take a random while to be listed, ids are in no
// order, and createdAt is in whole seconds, all as on GitHub. Time runs
// 100 times faster: much more, and timers couldn't keep to a 5 s settle.
const FAST = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms / FAST));

function run({ recipes, workers, dies = {}, fails = [], startAt = () => 0, old = [] }) {
  const listed = [...old], running = new Set(), builds = [];
  const work = recipes.map((recipe) => ({ recipe, key: "k" }));
  const t0 = Date.now();
  const add = async (name) => {
    await sleep(300 + Math.random() * 900);
    const secs = Math.floor(((Date.now() - t0) * FAST) / 1000);
    listed.push({ name, id: Math.floor(Math.random() * 1e9), createdAt: new Date(secs * 1000) });
  };
  const store = { list: async () => { await sleep(200); return [...listed]; }, mark: add, file: add };
  const worker = async (me) => {
    await sleep(startAt(me));
    running.add(me);
    try {
      return await runWorker({
        work, arch: "a", me, attempt: 1, store, sleep, log() {},
        alive: async () => new Set(running),
        build: async (recipe) => {
          builds.push(recipe);
          if (dies[me] === recipe) throw new Error("runner lost");
          await sleep(10_000 + Math.random() * 20_000);
          return !fails.includes(recipe);
        },
      });
    } catch { return null; } finally { running.delete(me); }
  };
  return Promise.all(workers.map(worker)).then((results) => ({ results, builds, listed }));
}
const names = (n) => Array.from({ length: n }, (_, i) => `r${i}`);
const filed = (r) => r.listed.filter((a) => a.name.startsWith("pkg.")).map((a) => a.name.split(".")[1]).sort();

describe("pool", { concurrency: true }, () => {
test("one worker does everything", async () => {
  const r = await run({ recipes: names(6), workers: [1] });
  assert.deepEqual([...r.builds].sort(), names(6));
  assert.deepEqual(filed(r), names(6));
});

test("five workers build each recipe once", async () => {
  const r = await run({ recipes: names(15), workers: [1, 2, 3, 4, 5] });
  assert.deepEqual([...r.builds].sort(), names(15).sort());
});

test("simultaneous rivals for one recipe: one builds", async () => {
  for (let i = 0; i < 10; i++) {
    const r = await run({ recipes: ["r0"], workers: [1, 2, 3, 4, 5] });
    assert.deepEqual(r.builds, ["r0"]);
  }
});

test("a dead worker's recipe is taken over", async () => {
  const r = await run({ recipes: names(4), workers: [1, 2], dies: { 2: "r1" } });
  assert.deepEqual(filed(r), names(4));
  assert.equal(r.builds.filter((b) => b === "r1").length, 2);
});

test("a late worker finds nothing to do", async () => {
  const r = await run({ recipes: names(2), workers: [1, 2], startAt: (me) => (me === 2 ? 120_000 : 0) });
  assert.deepEqual(r.results[1], { built: [], failed: [] });
});

test("a failed build is reported once, and the rest go on", async () => {
  const r = await run({ recipes: names(5), workers: [1, 2], fails: ["r3"] });
  assert.equal(r.builds.filter((b) => b === "r3").length, 1);
  assert.deepEqual(filed(r), ["r0", "r1", "r2", "r4"]);
  assert.deepEqual(r.results.flatMap((x) => x.failed), ["r3"]);
});

test("claims from an earlier attempt don't count", async () => {
  const old = [{ name: "claim.r0.0.1", id: 1, createdAt: new Date(0) }];
  const r = await run({ recipes: ["r0"], workers: [1], old });
  assert.deepEqual(filed(r), ["r0"]);
});
});
