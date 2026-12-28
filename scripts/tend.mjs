#!/usr/bin/env node
// tend.mjs [--dry-run] -- finish the builds GitHub found no runner for.
//
// Run hourly, by .github/workflows/tend.yml or any cron: it needs only
// Node 18+ and the environment below. It looks at the newest
//
//   Build on main, Build on each open pull request, and Worker pool on
//   main, if that is still for main's head
//
// and for each that ended red:
//
//   no runner turned up     re-run those jobs, less often the longer
//                           none turn up; say so after each whole day
//   a job really failed     re-run it once; if it fails again, say so
//   anything else           say so, and leave it alone
//
// It starts nothing new. Releases are left out because re-running one
// publishes it, and forks because their code isn't ours to run again.
//
//   GH_TOKEN            actions: write, pull-requests: read
//   GITHUB_REPOSITORY   owner/repo
//   PUSHOVER_USER, PUSHOVER_TOKEN   without them, messages are only logged
//   TEND_STATE          file of messages already sent; without it, every
//                       run repeats them

import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// GitHub allows a run 50 re-runs.
const MAX_ATTEMPTS = 50;
// Schedules drift, and an hour's wait shouldn't become two for it.
const SLACK = HOUR / 6;

// verdict: the job that sums up the others. When it passes there is
// nothing to do, whatever the run says.
// shared: jobs are interchangeable workers, so a recipe that fails twice
// may do so under two different job names.
export const WORKFLOWS = {
  "build.yml": { verdict: "All recipes built" },
  "pool.yml": { verdict: "Filed", shared: true },
};

const good = (j) => ["success", "skipped", "neutral"].includes(j.conclusion);
const isMac = (j) => j.labels.some((l) => l.startsWith("macos"));
const isUnassigned = (j) => j.conclusion === "cancelled" && !j.runner_id && j.steps.length === 0;
const isFailure = (j) => ["failure", "timed_out"].includes(j.conclusion) && j.runner_id;
const names = (jobs) => jobs.map((j) => j.name.replace(/ \(.*\)$/, "")).sort().join(" ");

// run: GitHub's workflow run, jobs: its jobs from every attempt.
// noRunner(job) says whether GitHub gave up looking for a runner, as
// opposed to the job being cancelled some other way.
//
// Returns {act: "none" | "wait" | "rerun", why, tell?: {key, text}}.
export async function decide({ run, jobs, now, noRunner, verdict, shared = false }) {
  if (run.status !== "completed") return { act: "none", why: "still running" };
  if (run.conclusion === "success") return { act: "none", why: "green" };
  // Superseded by a newer push, or stopped by hand.
  if (run.conclusion === "cancelled") return { act: "none", why: "cancelled" };

  const attempts = [];
  for (let n = 1; n <= run.run_attempt; n++) attempts.push(jobs.filter((j) => j.run_attempt === n));
  const latest = attempts.at(-1);
  if (latest.some((j) => j.name === verdict && j.conclusion === "success")) {
    return { act: "none", why: `${verdict}: passed` };
  }

  const stuck = (why, text = why) =>
    ({ act: "none", why, tell: { key: `stuck:${run.id}:${run.run_attempt}`, text } });

  const bad = latest.filter((j) => !good(j) && j.name !== verdict);
  if (bad.length === 0) return stuck("red, but no job says why");

  const failures = bad.filter(isFailure);
  const starved = [];
  for (const j of bad) {
    if (failures.includes(j)) continue;
    if (!isUnassigned(j) || !(await noRunner(j))) return stuck(`${names([j])}: ${j.conclusion}, for no reason known here`);
    starved.push(j);
  }

  // A second failure is the recipe's fault, not the runner's.
  const failedIn = (match) => attempts.filter((a) => a.some((j) => isFailure(j) && match(j))).length;
  const twice = failures.filter((f) =>
    failedIn((j) => j.name !== verdict && (shared || j.name === f.name)) > 1);
  if (twice.length) return stuck(`failed twice: ${names(twice)}`);

  if (run.run_attempt > MAX_ATTEMPTS) return stuck(`out of re-runs, still waiting on: ${names(starved)}`);

  // Each attempt repeats the jobs that had already passed, with their
  // first times, so only what isn't in the attempt before is new.
  const ranIn = (i) => attempts[i].filter((j) => isMac(j) && j.runner_id &&
    !(attempts[i - 1] ?? []).some((p) => p.name === j.name && p.started_at === j.started_at));
  let idle = 0;
  while (idle < attempts.length && ranIn(attempts.length - 1 - idle).length === 0) idle++;

  const times = (list) => list.map((j) => +new Date(j.completed_at));
  const result = { act: "rerun", why: [
    starved.length && `no runner: ${names(starved)}`,
    failures.length && `failed once: ${names(failures)}`,
  ].filter(Boolean).join("; ") };

  if (starved.length) {
    // Nothing to back off from if the last attempt got any runner.
    const hours = [0, 1, 2, 4][Math.min(idle, 3)];
    const due = Math.max(...times(latest)) + hours * HOUR - SLACK;
    if (hours && now < due) {
      result.act = "wait";
      result.why += `; next try in ${Math.ceil((due - now) / 60_000)} min or so`;
    }
    const since = Math.max(+new Date(run.created_at),
      ...times(jobs.filter((j) => isMac(j) && j.runner_id)));
    const days = Math.floor((now - since) / DAY);
    if (days > 0) {
      result.tell = {
        key: `starved:${run.id}:${since}:${days}`,
        text: `No macOS runner for ${days} day${days > 1 ? "s" : ""}. Still trying: ${names(starved)}`,
      };
    }
  }
  return result;
}

// --- GitHub ------------------------------------------------------------

const REPO = process.env.GITHUB_REPOSITORY;
const API = process.env.GITHUB_API_URL ?? "https://api.github.com";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function github(path, method = "GET") {
  for (let left = method === "GET" ? 3 : 0; ; left--) {
    let problem;
    try {
      const res = await fetch(`${API}/repos/${REPO}/${path}`, {
        method,
        headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.text();
      if (res.ok) return body ? JSON.parse(body) : null;
      problem = new Error(`${method} ${path}: HTTP ${res.status} ${body.slice(0, 200)}`);
      if (res.status < 500) left = 0;
    } catch (e) { problem = e; }
    if (left <= 0) throw problem;
    await pause(5_000);
  }
}

async function all(path, field) {
  const found = [];
  for (let page = 1; ; page++) {
    const body = await github(`${path}${path.includes("?") ? "&" : "?"}per_page=50&page=${page}`);
    const items = field ? body[field] : body;
    found.push(...items);
    if (items.length < 50) return found;
  }
}

const noRunner = async (job) =>
  (await all(`check-runs/${job.id}/annotations`)).some((a) => a.message.includes("was not acquired by Runner"));

// The runs to look at: [{label, file, run}].
async function candidates() {
  const main = (await github("commits/main")).sha;
  const newest = async (file, query, keep) =>
    (await github(`actions/workflows/${file}/runs?per_page=20&${query}`)).workflow_runs.find((r) =>
      r.head_repository?.id === r.repository.id && keep(r));

  const found = [];
  for (const file of Object.keys(WORKFLOWS)) {
    // A pull request from a branch called main would be listed too.
    const run = await newest(file, "branch=main", (r) => r.event !== "pull_request");
    if (run?.head_sha === main) found.push({ label: `${run.name} on main`, file, run });
  }
  for (const pr of await all("pulls?state=open")) {
    if (pr.head.repo?.full_name !== REPO) continue;
    const run = await newest("build.yml", `event=pull_request&head_sha=${pr.head.sha}`, () => true);
    if (run) found.push({ label: `#${pr.number} ${pr.title}`, file: "build.yml", run });
  }
  return found;
}

// --- messages ----------------------------------------------------------

async function push(title, message, url) {
  const { PUSHOVER_USER: user, PUSHOVER_TOKEN: token } = process.env;
  if (!user || !token) {
    console.log("::warning::PUSHOVER_USER and PUSHOVER_TOKEN not set; nothing sent");
    return false;
  }
  const res = await fetch("https://api.pushover.net/1/messages.json", {
    method: "POST",
    body: new URLSearchParams({ user, token, title, message: message.slice(0, 1000), url, url_title: "The run" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Pushover: HTTP ${res.status} ${await res.text()}`);
  return true;
}

async function main() {
  const dry = process.argv.includes("--dry-run");
  const file = process.env.TEND_STATE;
  const sent = !file ? [] : (await readFile(file, "utf8").catch((e) => {
    if (e.code === "ENOENT") return "";
    throw e;
  })).split("\n").filter(Boolean);

  for (const { label, file: workflow, run } of await candidates()) {
    // One run that can't be dealt with shouldn't hold up the others.
    try {
      const jobs = run.status === "completed" && run.conclusion !== "success"
        ? await all(`actions/runs/${run.id}/jobs?filter=all`, "jobs") : [];
      const { act, why, tell } = await decide({ run, jobs, now: Date.now(), noRunner, ...WORKFLOWS[workflow] });
      console.log(`${label} (${run.id}, attempt ${run.run_attempt}): ${act} -- ${why}`);

      if (act === "rerun" && !dry) await github(`actions/runs/${run.id}/rerun-failed-jobs`, "POST");
      if (tell && !sent.includes(tell.key)) {
        console.log(`  message: ${tell.text}`);
        if (dry) continue;
        if (!(await push(`unflab: ${label}`, tell.text, run.html_url))) continue;
        sent.push(tell.key);
        // Saved as it goes, so a later failure can't repeat this one.
        if (file) await writeFile(file, `${sent.slice(-200).join("\n")}\n`);
      }
    } catch (e) {
      console.log(`::error::${label}: ${e.message}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
