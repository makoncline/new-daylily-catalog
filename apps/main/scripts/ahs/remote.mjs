import { execFileSync } from "node:child_process";
import { openSync, closeSync, readFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { integrity } from "./verify.mjs";
import assert from "node:assert/strict";

const app = [
  "-o",
  "BatchMode=yes",
  "makon-dev-0",
  "cd /srv/stacks/daylilycatalog && docker compose exec -T app node -",
];
const target = `
 const url=new URL(process.env.DATABASE_URL);
 if(url.protocol!=='libsql:' || !/^daylily-catalog-[a-z0-9-]+(?:\\.aws-[a-z0-9-]+)?\\.turso\\.io$/.test(url.hostname)) throw Error("Wrong production database");
 const authToken=process.env.TURSO_DATABASE_AUTH_TOKEN;
 if(!authToken)throw Error("Missing database credential");
 const hostId=require("node:crypto").createHash("sha256").update(url.hostname).digest("hex");
`;

export function runApp(code, input) {
  const script = `(async()=>{const input=JSON.parse(${JSON.stringify(JSON.stringify(input ?? null))});\n${code}\n})().catch(e=>{console.error(e.code||e.name, String(e.message).replace(/\\S+:\\/\\/\\S+/g,'[url]').slice(0,200));process.exitCode=1})`;
  return JSON.parse(
    execFileSync("ssh", app, {
      input: script,
      maxBuffer: 16 * 1024 * 1024,
      encoding: "utf8",
    }),
  );
}

export function backup(file, expectedHost) {
  const host =
    expectedHost ??
    runApp(target + "console.log(JSON.stringify(hostId))", null);
  assert(!existsSync(file), "Use a new backup path");
  const path = file + ".sql.gz";
  const fd = openSync(path, "wx", 0o600);
  try {
    const script = `(async()=>{${target}
   if(hostId!==${JSON.stringify(host)})throw Error("Wrong host");
   const res=await fetch("https://"+url.hostname+"/dump",{headers:{Authorization:"Bearer "+authToken},redirect:"error"});
   if(!res.ok)throw Error("Dump failed");
   await require("node:stream/promises").pipeline(res.body,require("node:zlib").createGzip(),process.stdout)
  })().catch(e=>{console.error(e.name);process.exitCode=1})`;
    execFileSync("ssh", app, { input: script, stdio: ["pipe", fd, "inherit"] });
  } finally {
    closeSync(fd);
  }
  execFileSync("bash", [
    "-o",
    "pipefail",
    "-c",
    'gzip -dc "$1" | sqlite3 -bail "$2"',
    "restore",
    path,
    file,
  ]);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    integrity(db);
  } finally {
    db.close();
  }
  return host;
}

export const runner = readFileSync(
  new URL("transaction.cjs", import.meta.url),
  "utf8",
);
export function commit(commands, host) {
  return runApp(
    target +
      runner +
      `
 if(hostId!==input.host)throw Error("Different database host");
 const client=require('@libsql/client').createClient({url:url.href,authToken});
 try{await transact(client,input.commands);console.log(JSON.stringify({committedAt:new Date().toISOString()}))}finally{client.close()}
 `,
    { commands, host },
  );
}
