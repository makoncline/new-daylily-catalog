import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { DatabaseSync, backup as copyDatabase } from "node:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { review } from "./review.mjs";
import { prepare } from "./plan.mjs";
import { buildCommands } from "./sql.mjs";
import { integrity, verify } from "./verify.mjs";
import { backup, checkOrigin, commit, runner } from "./remote.mjs";
import { transact } from "./transaction.cjs";

process.umask(0o077);
const [action, ...args] = process.argv.slice(2);
const string = { type: "string" },
  flag = { type: "boolean" };
const options = {
  review: { previous: string, baseline: string, pages: string, live: flag },
  rehearse: {},
  apply: {
    production: flag,
    approve: string,
    undo: flag,
    "publish-only": flag,
  },
};
assert(Object.hasOwn(options, action), "Expected review, rehearse or apply");
const { values: opts } = parseArgs({
  args,
  options: { run: string, help: flag, ...options[action] },
});
if (opts.help) {
  console.log(`Run from the repository root. Use the same NAME for all three steps.
1. pnpm ahs:review --run NAME [--previous OLD_NAME] [--live | --baseline SQLITE] [--pages DIRECTORY]
   Default review needs the local production copy. Use --live for an authorized read-only backup.
   Live backup uses the authenticated Turso CLI, Bash, gzip and sqlite3 on this machine.
   Saved pages and local baselines are for offline rehearsal only.
2. Inspect apps/main/local/ahs/NAME/summary.json and report.json. Edit selection.json.
   pnpm ahs:rehearse --run NAME
3. Only after explicit production approval for this rehearsal
   Set DAYLILY_VPS_SSH_HOST for publication. Supply TURSO_DATABASE_AUTH_TOKEN for writes.
   pnpm ahs:apply --run NAME --production --approve APPROVAL_DIGEST
   See .codex/skills/ahs-refresh/SKILL.md for decisions, publication retries and recovery.`);
  process.exit(0);
}
const root = path.resolve(import.meta.dirname, "../../local/ahs");
function directory(name) {
  assert(
    /^[a-zA-Z0-9_-]+$/.test(name ?? ""),
    "Use --run NAME (letters, numbers, - or _)",
  );
  return path.join(root, name);
}
const dir = directory(opts.run);
const file = (name) => path.join(dir, name);
const read = (name) => JSON.parse(readFileSync(file(name), "utf8"));
const write = (name, data) =>
  writeFileSync(
    file(name),
    JSON.stringify(
      data,
      null,
      ["selection.json", "summary.json"].includes(name) ? 2 : 0,
    ) + "\n",
  );
const hash = (data) => createHash("sha256").update(data).digest("hex");
const digest = (name) => hash(readFileSync(file(name)));
const baseline = file("baseline.sqlite");
const source = file("source.sqlite");
function open() {
  const db = new DatabaseSync(baseline, { readOnly: true });
  db.prepare("attach ? as src").run(source);
  return db;
}
async function discover() {
  assert(
    !opts.live || (!opts.baseline && !opts.pages),
    "Use a fresh download for a live run",
  );
  mkdirSync(dir, { recursive: true });
  assert(
    !existsSync(file("report.json")),
    "Completed review. Use a new run name.",
  );
  const prior = opts.previous ? directory(opts.previous) : null;
  if (prior)
    assert(
      existsSync(path.join(prior, "report.json")),
      "Previous report unavailable in this checkout. Omit --previous or use a saved run name.",
    );
  const previous = prior
    ? JSON.parse(readFileSync(path.join(prior, "report.json")))
    : null;
  if (prior && existsSync(path.join(prior, "held.json")))
    previous.held = JSON.parse(readFileSync(path.join(prior, "held.json")));
  const input =
    opts.baseline ??
    path.resolve(
      import.meta.dirname,
      "../../prisma/local-prod-copy-daylily-catalog.db",
    );
  if (!opts.live)
    assert(
      existsSync(input),
      "Missing local baseline. Set --baseline PATH_TO_SQLITE or use --live with permission to read production.",
    );
  assert(!existsSync(source), "Start a fresh run after a completed download");
  let host = null;
  if (opts.live) {
    // An interrupted download can leave a baseline from an earlier attempt.
    rmSync(baseline, { force: true });
    rmSync(baseline + ".sql.gz", { force: true });
    host = backup(baseline);
  }
  execFileSync(
    process.execPath,
    [
      path.resolve(import.meta.dirname, "../scrape/snapshot.mjs"),
      "--dir",
      opts.pages ? path.resolve(opts.pages) : file("pages"),
      "--output",
      source,
      ...(opts.pages ? ["--offline"] : []),
    ],
    { stdio: "inherit" },
  );
  if (!opts.live) {
    const original = new DatabaseSync(input, { readOnly: true });
    try {
      await copyDatabase(original, baseline);
    } finally {
      original.close();
    }
  }
  const db = open();
  try {
    integrity(db);
    const report = review({ db, previous });
    Object.assign(report, {
      host,
      baseline: digest("baseline.sqlite"),
      source: digest("source.sqlite"),
    });
    write("report.json", report);
    write("selection.json", {
      report: digest("report.json"),
      reason: "",
      groups: [],
      include: [],
      hold: [],
      renames: [],
      relinks: {},
      omitAwards: {},
    });
    const { rows, ...summary } = report;
    write("summary.json", summary);
    console.log(dir, report.summary);
    if (!report.rows.length) {
      console.log(
        "No new or changed records. Check any missing IDs in summary.json.",
      );
    } else {
      console.log(
        "Review summary.json and report.json. Record decisions in selection.json, then run pnpm ahs:rehearse --run " +
          opts.run,
      );
      if (!host)
        console.log(
          "Local review only. A production import requires a new --live review.",
        );
    }
  } finally {
    db.close();
  }
}

async function rehearse() {
  assert(!existsSync(file("forward.started")), "Run already attempted");
  const report = read("report.json"),
    selection = read("selection.json");
  assert(
    selection.report === digest("report.json") &&
      report.baseline === digest("baseline.sqlite") &&
      report.source === digest("source.sqlite"),
    "Review inputs changed",
  );
  const db = open();
  let plan;
  try {
    plan = prepare(db, report, selection);
    plan.host = report.host;
    plan.selection = digest("selection.json");
    plan.baseline = report.baseline;
    plan.runner = hash(runner);
    for (const side of ["forward", "reverse"]) {
      write(side + ".json", buildCommands(db, plan, side === "reverse"));
      plan[side].sha256 = digest(side + ".json");
    }
  } finally {
    db.close();
  }
  const scratch = file("rehearsal.sqlite");
  rmSync(scratch, { force: true });
  copyFileSync(baseline, scratch);
  for (const side of ["forward", "reverse"]) {
    const client = createClient({ url: "file:" + scratch });
    try {
      await transact(client, read(side + ".json"));
    } finally {
      client.close();
    }
    verify(scratch, baseline, plan, side, { strict: true });
    console.log(side, "verified");
    if (side === "forward") copyFileSync(scratch, file("approved.sqlite"));
  }
  rmSync(scratch);
  const held = new Set(plan.held);
  write("held.json", plan.held);
  write("plan.json", plan);
  console.log({
    run: opts.run,
    productionEligible: !!plan.host,
    changes: Object.fromEntries(
      Object.entries(plan.changes).map(([t, a]) => [t, a.length]),
    ),
    inserted: plan.changes.V2AhsCultivar.filter(([old]) => !old).length,
    updated: plan.changes.V2AhsCultivar.filter(([old]) => old).length,
    heldNew: report.rows.filter((r) => r.isNew && held.has(r.id)).length,
    heldUpdates: report.rows.filter((r) => !r.isNew && held.has(r.id)).length,
    expectedCount: plan.forward.expectedCount,
    approval: digest("plan.json"),
    recoveryApproval: hash("undo:" + digest("plan.json")),
  });
}

async function apply() {
  const side = opts.undo ? "reverse" : "forward";
  const opposite = opts.undo ? "forward" : "reverse";
  assert(
    opts.production && opts.approve,
    "Requires --production --approve DIGEST after explicit approval",
  );
  const raw = readFileSync(file("plan.json"));
  const approval = hash(raw);
  assert.equal(
    opts.approve,
    opts.undo ? hash("undo:" + approval) : approval,
    "Approval does not match this rehearsal",
  );
  const plan = JSON.parse(raw);
  assert(plan.host, "Offline rehearsals cannot target production");
  assert(
    plan.baseline === digest("baseline.sqlite") &&
      plan.selection === digest("selection.json") &&
      hash(runner) === plan.runner,
    "Baseline, selection or transaction code changed",
  );
  const sql = readFileSync(file(side + ".json"));
  assert(hash(sql) === plan[side].sha256, "Command payload changed");
  const started = side + ".started";
  if (opts.undo) assert(existsSync(file("forward.started")), "No prior apply");
  if (!opts.undo)
    assert(!existsSync(file("reverse.started")), "Recovery already attempted");
  if (!opts["publish-only"]) {
    assert(
      sql.length <= 24 * 1024 * 1024,
      "Unusually large write. Split independent groups and rehearse again.",
    );
    assert(
      !existsSync(file(started)),
      "Already attempted. Check state with --publish-only.",
    );
    checkOrigin(plan.host);
    const before = file(side + "-before-" + Date.now() + ".sqlite");
    backup(before, plan.host);
    verify(before, baseline, plan, opposite);
    const receipt = await commit(JSON.parse(sql), plan.host, () =>
      writeFileSync(
        file(started),
        JSON.stringify({ approval, startedAt: new Date().toISOString() }),
        { flag: "wx" },
      ),
    );
    write(side + ".receipt", receipt);
    console.log("Committed", side, receipt);
  }
  const attempt = read(started);
  assert.equal(attempt.approval, approval);
  const after = file(side + "-after-" + Date.now() + ".sqlite");
  backup(after, plan.host);
  verify(after, baseline, plan, side);
  checkOrigin(plan.host);
  const { publish } = await import("./publish.mjs");
  const result = await publish(plan[side]);
  write(side + ".published", result);
  console.log("Readback and publication verified", result);
}
await { review: discover, rehearse, apply }[action]();
