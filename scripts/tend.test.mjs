// node --test scripts/tend.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, WORKFLOWS } from "./tend.mjs";

const T0 = Date.parse("2026-01-01T00:00:00Z");
const HOUR = 3_600_000;
const iso = (h) => new Date(T0 + h * HOUR).toISOString();

// One job; h is the hour it ended.
const job = (name, conclusion, h, over = {}) => ({
  name, conclusion, labels: ["macos-latest"], runner_id: 7, steps: [{}],
  started_at: iso(h - 0.1), completed_at: iso(h), ...over,
});
const ok = (name, h) => job(name, "success", h);
const broke = (name, h) => job(name, "failure", h);
const none = (name, h) => job(name, "cancelled", h, { runner_id: 0, steps: [] });

// attempts: the jobs of each; each gets a red verdict unless it has one.
function ask(attempts, at, { file = "build.yml", run = {}, noRunner = async () => true } = {}) {
  const { verdict } = WORKFLOWS[file];
  const jobs = attempts.flatMap((list, i) => {
    const has = list.some((j) => j.name === verdict);
    const end = has ? [] : [job(verdict, "failure", 0, { labels: ["ubuntu-latest"], completed_at: list.at(-1).completed_at })];
    return [...list, ...end].map((j) => ({ ...j, run_attempt: i + 1 }));
  });
  return decide({
    run: { id: 1, status: "completed", conclusion: "failure", run_attempt: attempts.length, created_at: iso(0), ...run },
    jobs, now: T0 + at * HOUR, noRunner, ...WORKFLOWS[file],
  });
}

test("running, green and cancelled runs are left alone", async () => {
  for (const run of [{ status: "queued", conclusion: null }, { conclusion: "success" }, { conclusion: "cancelled" }]) {
    const d = await ask([[none("jq", 1)]], 50, { run });
    assert.equal(d.act, "none");
    assert.equal(d.tell, undefined);
  }
});

test("some runners turned up: re-run the rest at once, quietly", async () => {
  const d = await ask([[ok("jq", 1), none("tree", 1)]], 1.1);
  assert.equal(d.act, "rerun");
  assert.equal(d.tell, undefined);
});

test("no runners at all: wait 1, 2, then 4 hours", async () => {
  const attempts = [[ok("jq", 1), none("tree", 1)]];
  for (const [end, hours] of [[2, 1], [4, 2], [7, 4], [12, 4]]) {
    // jq's success is repeated in each attempt, with its first times.
    attempts.push([ok("jq", 1), none("tree", end)]);
    assert.equal((await ask(attempts, end + hours - 0.5)).act, "wait", `${hours}h, early`);
    assert.equal((await ask(attempts, end + hours)).act, "rerun", `${hours}h, due`);
  }
});

test("a day without a runner is mentioned once a day, and tried still", async () => {
  const attempts = [[ok("jq", 1), none("tree", 1)], [ok("jq", 1), none("tree", 20)]];
  assert.equal((await ask(attempts, 24.9)).tell, undefined);
  const one = await ask(attempts, 25.1), later = await ask(attempts, 40), two = await ask(attempts, 49.1);
  assert.equal(one.act, "rerun");
  assert.match(one.tell.text, /1 day\. .*tree/);
  assert.equal(later.tell.key, one.tell.key);
  assert.notEqual(two.tell.key, one.tell.key);
});

test("a real failure is re-run once, then reported", async () => {
  const once = await ask([[ok("jq", 1), broke("tree", 1)]], 1.1);
  assert.equal(once.act, "rerun");
  assert.equal(once.tell, undefined);
  const twice = await ask([[broke("tree", 1)], [broke("tree", 2)]], 2.1);
  assert.equal(twice.act, "none");
  assert.match(twice.tell.text, /failed twice: tree/);
});

test("a failure, then no runner, then a failure is still two", async () => {
  const d = await ask([[broke("tree", 1)], [none("tree", 2)], [broke("tree", 4)]], 4.1);
  assert.match(d.tell.text, /failed twice/);
});

test("two recipes failing once each are not one failing twice", async () => {
  const d = await ask([[broke("jq", 1), none("tree", 1)], [ok("jq", 2), broke("tree", 2)]], 2.1);
  assert.equal(d.act, "rerun");
});

test("pool workers are interchangeable, so any two failures count", async () => {
  const d = await ask([[broke("Worker 1", 1)], [broke("Worker 2", 2)]], 2.1, { file: "pool.yml" });
  assert.match(d.tell.text, /failed twice/);
});

test("a pool round that filed everything is done, though its run is red", async () => {
  const d = await ask([[ok("Worker 1", 1), none("Worker 2", 1), ok("Filed", 1)]], 50, { file: "pool.yml" });
  assert.equal(d.act, "none");
  assert.equal(d.tell, undefined);
});

test("anything unrecognised is reported and left alone", async () => {
  const cases = [
    ask([[none("jq", 1)]], 50, { noRunner: async () => false }),
    ask([[job("jq", "cancelled", 1)]], 50),
    ask([[job("jq", "startup_failure", 1)]], 50),
    ask([[ok("jq", 1)]], 50),
  ];
  for (const d of await Promise.all(cases)) {
    assert.equal(d.act, "none");
    assert.ok(d.tell);
  }
});

test("out of re-runs is reported", async () => {
  const d = await ask(Array.from({ length: 51 }, (_, i) => [none("jq", i + 1)]), 60);
  assert.equal(d.act, "none");
  assert.match(d.tell.text, /out of re-runs/);
});
