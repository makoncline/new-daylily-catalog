import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, rmSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClient } from "@libsql/client";
import { transact } from "./transaction.cjs";
import { integrity } from "./verify.mjs";

const database = "daylily-catalog";

function target(expectedHost) {
  const raw = execFileSync("turso", ["db", "show", database, "--url"], {
    encoding: "utf8",
  }).trim();
  const url = new URL(raw);
  assert(
    ["libsql:", "https:"].includes(url.protocol) &&
      /^daylily-catalog-[a-z0-9-]+(?:\.aws-[a-z0-9-]+)?\.turso\.io$/.test(
        url.hostname,
      ),
    "Unexpected Turso database",
  );
  const host = createHash("sha256").update(url.hostname).digest("hex");
  if (expectedHost)
    assert.equal(host, expectedHost, "Different Turso database");
  return { host, url: "libsql://" + url.hostname };
}

export function backup(file, expectedHost) {
  const { host } = target(expectedHost);
  const archive = file + ".sql.gz";
  assert(!existsSync(file) && !existsSync(archive), "Use a new backup path");
  const temp = file + ".tmp";
  try {
    execFileSync("bash", [
      "-e",
      "-o",
      "pipefail",
      "-c",
      'turso db shell "$1" .dump | gzip > "$2.gz"\ngzip -dc "$2.gz" | sqlite3 -bail "$2"',
      "backup",
      database,
      temp,
    ]);
    const db = new DatabaseSync(temp, { readOnly: true });
    try {
      integrity(db);
      db.prepare("SELECT id FROM V2AhsCultivar LIMIT 1").get();
    } finally {
      db.close();
    }
    renameSync(temp + ".gz", archive);
    renameSync(temp, file);
    return host;
  } finally {
    rmSync(temp, { force: true });
    rmSync(temp + ".gz", { force: true });
  }
}

export const runner = readFileSync(
  new URL("transaction.cjs", import.meta.url),
  "utf8",
);

export function runApp(code, input) {
  const sshHost = process.env.DAYLILY_VPS_SSH_HOST;
  assert(
    sshHost && !sshHost.startsWith("-"),
    "Set DAYLILY_VPS_SSH_HOST for publication",
  );
  const script = `(async()=>{const input=${JSON.stringify(input)};\n${code}\n})().catch(e=>{console.error(e.code||e.name, String(e.message).replace(/\\S+:\\/\\/\\S+/g,'[url]').slice(0,200));process.exitCode=1})`;
  return JSON.parse(
    execFileSync(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=15",
        sshHost,
        "cd /srv/stacks/daylilycatalog && docker compose exec -T app node -",
      ],
      { input: script, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
    ),
  );
}

export function checkOrigin(host) {
  runApp(
    `
    const url = new URL(process.env.DATABASE_URL);
    const db = require("node:crypto").createHash("sha256").update(url.hostname).digest("hex");
    if (db !== input || !process.env.SEARCH_INDEX_CANDIDATE_TOKEN) throw Error("Wrong origin or missing search configuration");
    console.log("true");
  `,
    host,
  );
}

export async function commit(commands, host, markStarted) {
  const { url } = target(host);
  const authToken = process.env.TURSO_DATABASE_AUTH_TOKEN;
  assert(authToken, "Supply TURSO_DATABASE_AUTH_TOKEN for the approved write");
  const client = createClient({ url, authToken });
  try {
    await client.execute("SELECT 1");
    markStarted();
    await transact(client, commands);
    return { committedAt: new Date().toISOString() };
  } finally {
    client.close();
  }
}
