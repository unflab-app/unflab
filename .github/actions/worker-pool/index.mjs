// The action around pool.mjs: GitHub's side of the store, and the build.
import { DefaultArtifactClient } from "@actions/artifact";
import { spawn } from "node:child_process";
import { appendFile, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runWorker } from "./pool.mjs";

const input = (n) => process.env[`INPUT_${n.toUpperCase()}`] ?? "";
const work = JSON.parse(input("work"));
const arch = input("arch");
const me = Number(input("worker"));
const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
const command = input("command");
const deadline = Date.now() + Number(input("minutes")) * 60_000;

const client = new DefaultArtifactClient();

// Marks are empty but for a note of who made them: only the name counts.
async function mark(name) {
  const dir = await mkdtemp(join(tmpdir(), "mark-"));
  const file = join(dir, "mark.txt");
  await writeFile(file, `${process.env.RUNNER_NAME}\n`);
  await client.uploadArtifact(name, [file], dir, { retentionDays: 1 });
}

async function file(name) {
  const dist = resolve("dist");
  const archives = (await readdir(dist)).filter((f) => f.endsWith(".tgz"));
  if (archives.length === 0) throw new Error(`${name}: no archives in dist/`);
  await client.uploadArtifact(name, archives.map((f) => join(dist, f)), dist);
}

// The workers whose jobs are still running, from the job names, which
// end in the worker's number.
async function alive() {
  const url = `${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}` +
    `/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${attempt}/jobs?per_page=100`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${input("token")}` } });
  if (!res.ok) throw new Error(`listing jobs: HTTP ${res.status}`);
  const { jobs } = await res.json();
  return new Set(jobs.filter((j) => j.status === "in_progress")
    .map((j) => /^Worker (\d+)$/.exec(j.name)?.[1]).filter(Boolean).map(Number));
}

// Upstream build scripts run under this, so it gets none of the
// credentials for filing artefacts: only this process needs those.
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => !k.startsWith("ACTIONS_") && !k.startsWith("INPUT_")));

function build(recipe) {
  console.log(`::group::${recipe}`);
  return new Promise((done) => {
    const p = spawn(command, [recipe, arch], { env, stdio: ["ignore", "inherit", "inherit"] });
    const end = (ok) => {
      console.log("::endgroup::");
      console.log(ok ? `${recipe}: built` : `::error::${recipe} failed to build`);
      done(ok);
    };
    p.on("error", (e) => { console.log(e.message); end(false); });
    p.on("close", (code) => end(code === 0));
  });
}

const { built, failed } = await runWorker({
  work, arch, me, attempt, alive, build,
  store: { mark, file, list: async () => (await client.listArtifacts()).artifacts },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  expired: () => Date.now() > deadline,
});

const summary = `Worker ${me} built ${built.length}: ${built.join(" ") || "-"}` +
  (failed.length ? `; failed: ${failed.join(" ")}` : "");
console.log(summary);
await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
if (failed.length) process.exitCode = 1;
