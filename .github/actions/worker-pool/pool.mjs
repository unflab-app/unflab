// The worker pool's loop: take a recipe nobody has, build it, file it,
// repeat until there is nothing left to take.
//
// Artefacts are the only channel the jobs of a run share without giving
// a machine that runs upstream build scripts a token that can write.
// Three kinds, all listed by name:
//
//   pkg.<recipe>.<arch>.<key>            finished archives
//   claim.<recipe>.<attempt>.<worker>    being built
//   failed.<recipe>.<attempt>.<worker>   built, and didn't work
//
// Artefact names are not unique between the jobs of a run, so filing a
// claim proves nothing by itself. A worker files its claim, waits long
// enough for any rival's to be listed, and yields unless its own is the
// earliest. A claim takes about a second to file and to be listed;
// SETTLE is several times that. If it is ever not enough, a recipe is
// built twice, which wastes time and harms nothing.

export const SETTLE = 5_000;

export const pkgName = (item, arch) => `pkg.${item.recipe}.${arch}.${item.key}`;

// claim.<recipe>.<attempt>.<worker>, read from the right: a recipe name
// may contain dots.
function parse(artifact) {
  const m = /^(claim|failed)\.(.+)\.(\d+)\.(\d+)$/.exec(artifact.name);
  return m && {
    kind: m[1], recipe: m[2], attempt: +m[3], worker: +m[4],
    at: +new Date(artifact.createdAt ?? 0), id: artifact.id,
  };
}

const earliest = (a, b) => a.at - b.at || a.id - b.id;

// store:  list() -> [{name, id, createdAt}], mark(name), file(name)
// alive:  () -> the worker numbers whose jobs are still running
// build:  (recipe) -> true if it built
export async function runWorker({
  work, arch, me, attempt, store, alive, build,
  sleep, log = console.log, settle = SETTLE, expired = () => false,
}) {
  const built = [], failed = [];

  // Each worker starts at a different place in the list, so that a full
  // pool rarely wants the same recipe at the same moment.
  const at = (me - 1) % Math.max(work.length, 1);
  const order = [...work.slice(at), ...work.slice(0, at)];

  async function look() {
    const artifacts = await store.list();
    const names = new Set(artifacts.map((a) => a.name));
    // Marks from an earlier attempt of this run are history: those jobs
    // are over, and a re-run is a request to try again.
    const marks = artifacts.map(parse).filter((m) => m && m.attempt === attempt);
    return {
      done: (i) => names.has(pkgName(i, arch)) ||
        marks.some((m) => m.kind === "failed" && m.recipe === i.recipe),
      claims: (i) => marks.filter((m) => m.kind === "claim" && m.recipe === i.recipe)
        .sort(earliest),
    };
  }

  // The next recipe to try: an unclaimed one, or failing that one whose
  // every claimant has gone without filing anything.
  async function next(skip) {
    const seen = await look();
    const open = order.filter((i) => !skip.has(i.recipe) && !seen.done(i));
    const free = open.find((i) => seen.claims(i).length === 0);
    if (free || open.length === 0) return free;
    const running = await alive();
    return open.find((i) => seen.claims(i).every((c) => !running.has(c.worker)));
  }

  async function claim(item) {
    await store.mark(`claim.${item.recipe}.${attempt}.${me}`);
    await sleep(settle);
    const seen = await look();
    if (seen.done(item)) return false;
    const claims = seen.claims(item);
    if (claims[0]?.worker === me) return true;
    // Earlier claims by workers that have gone don't count.
    const running = await alive();
    return claims.find((c) => c.worker === me || running.has(c.worker))?.worker === me;
  }

  // Recipes this worker has dealt with, or lost to another.
  const skip = new Set();
  while (!expired()) {
    const item = await next(skip);
    if (!item) break;
    skip.add(item.recipe);
    if (!(await claim(item))) {
      log(`${item.recipe}: another worker has it`);
      continue;
    }
    if (await build(item.recipe)) {
      await store.file(pkgName(item, arch));
      built.push(item.recipe);
    } else {
      await store.mark(`failed.${item.recipe}.${attempt}.${me}`);
      failed.push(item.recipe);
    }
  }
  return { built, failed };
}
