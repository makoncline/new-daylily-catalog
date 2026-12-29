// @vitest-environment node

import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import {
  existsSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const APP_ROOT = process.cwd();
const RAW_PAGE_FIXTURE_PATH = path.join(
  APP_ROOT,
  "tests/fixtures/v2-ahs-raw-page.json",
);
const SOURCE_FIELD_CONTRACT_PATH = path.join(
  APP_ROOT,
  "scripts/scrape/v2-ahs-source-field-contract.json",
);
const SNAPSHOT_SCRIPT_PATH = path.join(APP_ROOT, "scripts/scrape/snapshot.mjs");
const CLI = path.join(APP_ROOT, "scripts/ahs/cli.mjs");
const SCHEMA_MIGRATION_PATH = path.join(
  APP_ROOT,
  "prisma/migrations/20260716203000_add_v2_ahs_source_classification_fields/migration.sql",
);

interface RawPageFixture {
  data: {
    total_count: number;
    results: Array<Record<string, unknown>>;
  };
}

interface SourceFieldContract {
  ignored: Record<string, { reason: string }>;
  rawCultivarKeyCount: number;
  storedDirectly: string[];
  transformed: Record<string, { reason: string; target: string }>;
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

async function combineFixture(
  tempRoot: string,
  fixture = readJson<RawPageFixture>(RAW_PAGE_FIXTURE_PATH),
) {
  const pageDirectory = path.join(tempRoot, "pages");
  const combinedDbPath = path.join(tempRoot, "cultivars.db");

  mkdirSync(pageDirectory, { recursive: true });
  writeFileSync(
    path.join(pageDirectory, "page_1.json"),
    JSON.stringify(fixture),
  );
  await execFileAsync(process.execPath, [
    SNAPSHOT_SCRIPT_PATH,
    "--dir",
    pageDirectory,
    "--output",
    combinedDbPath,
    "--offline",
  ]);

  return combinedDbPath;
}

function createPreMigrationProdDb(prodDbPath: string) {
  const db = new DatabaseSync(prodDbPath);

  db.exec(`
    CREATE TABLE "V2AhsCultivar" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "post_id" TEXT,
      "link_normalized_name" TEXT,
      "post_title" TEXT,
      "post_status" TEXT,
      "introduction_date" TEXT,
      "primary_hybridizer_id" TEXT,
      "primary_hybridizer_name" TEXT,
      "additional_hybridizers_ids" TEXT,
      "additional_hybridizers_names" TEXT,
      "hybridizer_code_legacy" TEXT,
      "seedling_number" TEXT,
      "bloom_season_ids" TEXT,
      "bloom_season_names" TEXT,
      "fragrance_ids" TEXT,
      "fragrance_names" TEXT,
      "bloom_habit_ids" TEXT,
      "bloom_habit_names" TEXT,
      "foliage_ids" TEXT,
      "foliage_names" TEXT,
      "ploidy_ids" TEXT,
      "ploidy_names" TEXT,
      "scape_height_in" REAL,
      "bloom_size_in" REAL,
      "bud_count" INTEGER,
      "branches" INTEGER,
      "color" TEXT,
      "rebloom" INTEGER,
      "flower_form_ids" TEXT,
      "flower_form_names" TEXT,
      "double_percentage" REAL,
      "polymerous_percentage" REAL,
      "spider_ratio" REAL,
      "petal_length_in" REAL,
      "petal_width_in" REAL,
      "unusual_forms_ids" TEXT,
      "unusual_forms_names" TEXT,
      "parentage" TEXT,
      "images_count" INTEGER,
      "last_updated" TEXT,
      "image_url" TEXT,
      "awards_json" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
    CREATE TABLE "CultivarReference" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "ahsId" TEXT,
      "v2AhsCultivarId" TEXT,
      "normalizedName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  db.close();
}

describe("AHS source ingestion", () => {
  it("rejects incomplete, malformed or duplicate pages without publishing a database", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "ahs-invalid-"));
    const fixture = readJson<RawPageFixture>(RAW_PAGE_FIXTURE_PATH);
    const first = fixture.data.results[0]!;
    try {
      fixture.data.results = Array.from({ length: 500 }, (_, i) => ({
        ...first,
        id: String(i + 1),
      }));
      fixture.data.total_count = 501;
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow(
        "Missing page 2",
      );

      const last = path.join(tempRoot, "pages/page_2.json");
      writeFileSync(last, "{");
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow("Page 2");
      const finalPage = (row: Record<string, unknown>, total = 501) =>
        writeFileSync(
          last,
          JSON.stringify({
            success: true,
            data: { total_count: total, results: [{ ...first, ...row }] },
          }),
        );
      finalPage({ id: "501" }, 502);
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow(
        "total_count changed",
      );
      finalPage({ id: "1" });
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow("UNIQUE");
      finalPage({ id: "501", bud_count: "N/A" });
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow(
        "Invalid bud_count",
      );
      finalPage({ id: "501", undocumented: true });
      await expect(combineFixture(tempRoot, fixture)).rejects.toThrow(
        "Source fields changed",
      );
      expect(existsSync(path.join(tempRoot, "cultivars.db"))).toBe(false);

      const color = `Multiple "quotes" and an apostrophe ' ; DROP TABLE cultivars;`;
      finalPage({ id: "501", color });
      const db = new DatabaseSync(await combineFixture(tempRoot, fixture), {
        readOnly: true,
      });
      try {
        expect(
          db.prepare("SELECT color FROM cultivars WHERE id='501'").get()?.color,
        ).toBe(color);
      } finally {
        db.close();
      }
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 20_000);

  it("checks the first page again and resumes only valid saved pages", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "ahs-resume-"));
    try {
      const stub = path.join(tempRoot, "stub.mjs");
      const dir = path.join(tempRoot, "pages");
      const output = path.join(tempRoot, "cultivars.db");
      writeFileSync(
        stub,
        `
        import { readFileSync } from "node:fs";
        const row = JSON.parse(readFileSync(${JSON.stringify(RAW_PAGE_FIXTURE_PATH)})).data.results[0];
        globalThis.fetch = async (url, { body }) => {
          if (!body) return new Response('var cultivar_search_ajax = {"nonce":"abc"}');
          const page = Number(body.get("page"));
          console.log("Requested", page);
          const results = Array.from({ length: page === 3 ? 1 : 500 }, (_, i) =>
            ({ ...row, id: String((page - 1) * 500 + i + 1) }));
          return Response.json({ success: true, data: { total_count: 1001, results } });
        };
      `,
      );
      const run = () =>
        execFileAsync(process.execPath, [
          "--import",
          stub,
          SNAPSHOT_SCRIPT_PATH,
          "--dir",
          dir,
          "--output",
          output,
        ]);
      await run();
      rmSync(output);
      writeFileSync(path.join(dir, "page_3.json"), "incomplete");
      const { stdout } = await run();
      expect(stdout.match(/Requested \d/g)).toEqual([
        "Requested 1",
        "Requested 3",
        "Requested 1",
      ]);
      expect(existsSync(output)).toBe(true);
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 20_000);

  it("accounts for and stores every captured cultivar-level source key", async () => {
    const fixture = readJson<RawPageFixture>(RAW_PAGE_FIXTURE_PATH);
    const contract = readJson<SourceFieldContract>(SOURCE_FIELD_CONTRACT_PATH);
    const documentedKeys = [
      ...contract.storedDirectly,
      ...Object.keys(contract.transformed),
      ...Object.keys(contract.ignored),
    ];

    expect(new Set(documentedKeys).size).toBe(documentedKeys.length);
    expect(contract.rawCultivarKeyCount).toBe(44);

    for (const row of fixture.data.results) {
      expect(Object.keys(row).sort()).toEqual([...documentedKeys].sort());
    }

    for (const transformation of Object.values(contract.transformed)) {
      expect(transformation.target).not.toBe("");
      expect(transformation.reason).not.toBe("");
    }

    for (const ignored of Object.values(contract.ignored)) {
      expect(ignored.reason).not.toBe("");
    }

    const tempRoot = mkdtempSync(path.join(tmpdir(), "ahs-contract-"));

    try {
      const combinedDbPath = await combineFixture(tempRoot);
      const combinedDb = new DatabaseSync(combinedDbPath, { readOnly: true });
      const storedColumns = new Set(
        combinedDb
          .prepare("PRAGMA table_info(cultivars)")
          .all()
          .map((column) => String(column.name)),
      );
      combinedDb.close();

      const contractColumns = [
        ...contract.storedDirectly,
        ...Object.values(contract.transformed).map(
          (transformation) => transformation.target,
        ),
      ];

      expect(
        contractColumns.filter((column) => !storedColumns.has(column)),
      ).toEqual([]);
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  });

  it("requires explicit identity decisions and guards a paired award move", async () => {
    const run = randomUUID();
    const dir = path.join(APP_ROOT, "local/ahs", run);
    const tempRoot = mkdtempSync(path.join(tmpdir(), "ahs-review-"));
    try {
      const baseline = path.join(tempRoot, "baseline.sqlite");
      createPreMigrationProdDb(baseline);
      const db = new DatabaseSync(baseline);
      db.exec(readFileSync(SCHEMA_MIGRATION_PATH, "utf8"));
      db.exec(`
        CREATE TABLE Listing(id TEXT PRIMARY KEY,cultivarReferenceId TEXT);
        CREATE TABLE ImageAsset(id TEXT PRIMARY KEY,cultivarReferenceId TEXT,kind TEXT,status TEXT);
        INSERT INTO V2AhsCultivar (id,post_title,link_normalized_name,awards_json,updatedAt)
        VALUES ('81276','Old Name','old name','[{"name":"DCS","year":"2023"}]',CURRENT_TIMESTAMP);
        INSERT INTO CultivarReference (id,v2AhsCultivarId,normalizedName,updatedAt)
        VALUES ('stable','81276','old name',CURRENT_TIMESTAMP);
      `);
      db.close();
      const fixture = readJson<RawPageFixture>(RAW_PAGE_FIXTURE_PATH);
      for (const row of fixture.data.results)
        row.awards = row.id === "81276" ? [] : [{ name: "DCS", year: "2023" }];
      await combineFixture(tempRoot, fixture);
      const command = (action: string, ...args: string[]) =>
        execFileAsync(process.execPath, [CLI, action, "--run", run, ...args]);
      await command(
        "review",
        "--pages",
        path.join(tempRoot, "pages"),
        "--baseline",
        baseline,
      );
      const file = path.join(dir, "selection.json");
      const initial = readJson<{ report: string }>(file);
      const select = (include: string[], renames: string[]) =>
        writeFileSync(
          file,
          JSON.stringify({
            ...initial,
            include,
            renames,
            reason: "Review award transfer",
          }),
        );
      select(["81276"], []);
      await expect(command("rehearse")).rejects.toThrow("Explicit rename");
      select(["81276"], ["81276"]);
      await expect(command("rehearse")).rejects.toThrow(
        "Partial award transfer",
      );
      select(["102174", "81276"], ["81276"]);
      await command("rehearse");
      const approved = new DatabaseSync(path.join(dir, "approved.sqlite"), {
        readOnly: true,
      });
      expect(
        approved
          .prepare(
            "SELECT normalizedName FROM CultivarReference WHERE id='stable'",
          )
          .get()?.normalizedName,
      ).toBe("a different kinda buzz");
      approved.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
      rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 20000);

  it("backs up before scraping and writes directly to Turso even when publication fails", async () => {
    const run = randomUUID();
    const dir = path.join(APP_ROOT, "local/ahs", run);
    const root = mkdtempSync(path.join(tmpdir(), "ahs-operator-"));
    const file = (name: string) => path.join(root, name);
    try {
      createPreMigrationProdDb(file("remote.db"));
      const db = new DatabaseSync(file("remote.db"));
      db.exec(readFileSync(SCHEMA_MIGRATION_PATH, "utf8"));
      db.exec(`
        CREATE TABLE Listing(id TEXT PRIMARY KEY,cultivarReferenceId TEXT);
        CREATE TABLE ImageAsset(id TEXT PRIMARY KEY,cultivarReferenceId TEXT,kind TEXT,status TEXT);
        INSERT INTO V2AhsCultivar (id,post_title,updatedAt) VALUES ('unindexed','No key',CURRENT_TIMESTAMP);
        INSERT INTO CultivarReference (id,v2AhsCultivarId,updatedAt) VALUES ('unindexed','unindexed',CURRENT_TIMESTAMP);
      `);
      db.close();
      writeFileSync(
        file("turso"),
        `#!/bin/sh
case "$*" in
  "db show daylily-catalog --url") echo libsql://daylily-catalog-test.turso.io ;;
  "db shell daylily-catalog .dump")
    test -e "$ROOT/ready" || { echo "backup unavailable" >&2; exit 1; }
    exec sqlite3 "$ROOT/remote.db" .dump ;;
  *) exit 1 ;;
esac
`,
        { mode: 0o700 },
      );
      writeFileSync(
        file("ssh"),
        `#!/bin/sh
case "$*" in
  *"fixture-vps "*) ;;
  *) exit 1 ;;
esac
cat > "$ROOT/origin.js"
if grep -q 'publishOrigin' "$ROOT/origin.js"; then exit 1; fi
exec node "$ROOT/origin.js"
`,
        { mode: 0o700 },
      );
      writeFileSync(
        file("services.mjs"),
        `
        import { registerHooks } from "node:module";
        import { readFileSync, writeFileSync } from "node:fs";
        globalThis.fetch = async (url, {body}) => {
          writeFileSync(process.env.ROOT+"/requested","yes");
          return new Response(body ? readFileSync(process.env.FIXTURE) : 'var cultivar_search_ajax = {"nonce":"abc"}');
        };
        registerHooks({resolve(id, context, next) {
          if(id === "@libsql/client" && context.parentURL.endsWith("/ahs/remote.mjs"))
            return {shortCircuit:true,url:new URL("client.mjs",import.meta.url).href};
          return next(id,context);
        }});
      `,
      );
      writeFileSync(
        file("client.mjs"),
        `
        import {createRequire} from "node:module";
        import assert from "node:assert/strict";
        export function createClient({url, authToken}){
          assert.equal(url, "libsql://daylily-catalog-test.turso.io");
          assert.equal(authToken, "fixture");
          return createRequire(process.env.CLI)("@libsql/client").createClient({url:"file:"+process.env.ROOT+"/remote.db"});
        }
      `,
      );
      const env = {
        PATH: root + ":" + process.env.PATH,
        NODE_ENV: "test" as const,
        ROOT: root,
        CLI,
        FIXTURE: RAW_PAGE_FIXTURE_PATH,
        NODE_OPTIONS: '--import "' + file("services.mjs") + '"',
        TURSO_DATABASE_AUTH_TOKEN: "fixture",
        SEARCH_INDEX_CANDIDATE_TOKEN: "fixture",
        DAYLILY_VPS_SSH_HOST: "fixture-vps",
        DATABASE_URL: "libsql://daylily-catalog-wrong.turso.io",
      };
      const command = (action: string, ...args: string[]) =>
        execFileAsync(process.execPath, [CLI, action, "--run", run, ...args], {
          env,
        });
      await expect(command("review", "--live")).rejects.toThrow(
        "backup unavailable",
      );
      expect(existsSync(file("requested"))).toBe(false);
      writeFileSync(file("ready"), "yes");
      await command("review", "--live");
      expect(existsSync(file("origin.js"))).toBe(false);
      const selection = path.join(dir, "selection.json");
      writeFileSync(
        selection,
        JSON.stringify({
          ...readJson<object>(selection),
          groups: ["new"],
          reason: "fixture registrations",
        }),
      );
      const { stdout } = await command("rehearse");
      expect(stdout).toContain("expectedCount: 2");
      const approval = /approval: '([a-f0-9]+)'/.exec(stdout)![1]!;
      const undo = /recoveryApproval: '([a-f0-9]+)'/.exec(stdout)![1]!;
      const apply = (...args: string[]) =>
        command("apply", "--production", "--approve", ...args);
      await expect(apply(approval)).rejects.toThrow("Wrong origin");
      expect(existsSync(path.join(dir, "forward.started"))).toBe(false);
      env.DATABASE_URL = "libsql://daylily-catalog-test.turso.io";
      await expect(apply(approval)).rejects.toThrow("Data already committed");
      expect(existsSync(path.join(dir, "forward.receipt"))).toBe(true);
      expect(readFileSync(file("origin.js"), "utf8")).not.toContain(
        "INSERT INTO",
      );
      await expect(apply(approval)).rejects.toThrow("Already attempted");
      await expect(apply(approval, "--publish-only")).rejects.toThrow(
        "Data already committed",
      );
      await expect(apply(undo, "--undo")).rejects.toThrow(
        "Data already committed",
      );
      const restored = new DatabaseSync(file("remote.db"), { readOnly: true });
      expect(restored.prepare("SELECT id FROM V2AhsCultivar").all()).toEqual([
        { id: "unindexed" },
      ]);
      restored.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  it("preserves flower_show and sculpted fields through combine, delta, import, and Prisma", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "ahs-refresh-"));
    const run = randomUUID();
    const runDir = path.join(APP_ROOT, "local/ahs", run);
    let prisma: PrismaClient | null = null;

    try {
      const combinedDbPath = await combineFixture(tempRoot);
      const combinedDb = new DatabaseSync(combinedDbPath, { readOnly: true });
      const combinedRows = combinedDb
        .prepare(
          `SELECT id, flower_show, sculpted_type_ids, sculpted_type_names
           FROM cultivars
           ORDER BY id`,
        )
        .all();
      combinedDb.close();

      expect(combinedRows).toEqual([
        {
          flower_show: "Unusual Form",
          id: "102174",
          sculpted_type_ids: null,
          sculpted_type_names: null,
        },
        {
          flower_show: "Large",
          id: "81276",
          sculpted_type_ids: "229,212",
          sculpted_type_names: "Cristate|Pleated",
        },
      ]);

      const prodDbPath = path.join(tempRoot, "prod.sqlite");
      createPreMigrationProdDb(prodDbPath);

      const migrationDb = new DatabaseSync(prodDbPath);
      migrationDb.exec(readFileSync(SCHEMA_MIGRATION_PATH, "utf8"));
      migrationDb.exec(
        "CREATE TABLE Listing(id TEXT PRIMARY KEY,cultivarReferenceId TEXT REFERENCES CultivarReference(id) ON DELETE SET NULL); CREATE TABLE ImageAsset(id TEXT PRIMARY KEY,cultivarReferenceId TEXT REFERENCES CultivarReference(id) ON DELETE CASCADE,kind TEXT,status TEXT);",
      );
      migrationDb.close();
      const command = (action: string, ...args: string[]) =>
        execFileAsync(process.execPath, [CLI, action, "--run", run, ...args]);
      await command(
        "review",
        "--pages",
        path.join(tempRoot, "pages"),
        "--baseline",
        prodDbPath,
      );
      const selectionPath = path.join(runDir, "selection.json");
      const selection = readJson<{ report: string }>(selectionPath);
      await expect(command("rehearse")).rejects.toThrow();
      writeFileSync(
        selectionPath,
        JSON.stringify({
          ...selection,
          groups: ["new"],
          reason: "Add both fixture registrations",
        }),
      );
      const { stdout } = await command("rehearse");
      expect(stdout).toContain("reverse verified");
      await expect(command("apply")).rejects.toThrow("Requires --production");
      const approval = /approval: '([a-f0-9]+)'/.exec(stdout)?.[1] ?? "";
      await expect(
        command("apply", "--production", "--approve", approval),
      ).rejects.toThrow("Offline rehearsals");
      const approved = path.join(runDir, "approved.sqlite");
      const exercise = `
        import assert from "node:assert/strict";
        import {readFileSync} from "node:fs";
        import {createClient} from "@libsql/client";
        import {transact} from "./scripts/ahs/transaction.cjs";
        import {verify} from "./scripts/ahs/verify.mjs";
        const dir=${JSON.stringify(runDir)};
        const json=name=>JSON.parse(readFileSync(dir+"/"+name+".json"));
        const file=dir+"/approved.sqlite";
        const c=createClient({url:"file:"+file});
        const count=async table=>(await c.execute("select count(*) from "+table)).rows[0][0];
        const reverse=json("reverse");
        await assert.rejects(transact(c,[...reverse,{sql:"select 0",expected:1}]));
        assert.equal(await count("CultivarReference"),2);
        await c.execute("insert into Listing select 'listing',id from CultivarReference limit 1");
        await c.execute("insert into ImageAsset select 'img',id,'cultivar','ready' from CultivarReference limit 1");
        await assert.rejects(transact(c,reverse),/mismatch/);
        assert.equal(await count("ImageAsset"),1);
        assert.equal(await count("Listing where cultivarReferenceId is not null"),1);
        await c.execute("update V2AhsCultivar set color='incorrect'");
        assert.throws(()=>verify(file,dir+"/baseline.sqlite",json("plan"),"forward"),/Incorrect V2AhsCultivar/);
        await assert.rejects(transact(c,json("forward")));
        c.close();
      `;
      await execFileAsync(process.execPath, [
        "--input-type=module",
        "-e",
        exercise,
      ]);
      prisma = new PrismaClient({
        adapter: new PrismaLibSql(
          { url: `file:${approved}` },
          { timestampFormat: "unixepoch-ms" },
        ),
      });
      await prisma.$connect();

      const importedRows = await prisma.v2AhsCultivar.findMany({
        orderBy: { id: "asc" },
        select: {
          flower_show: true,
          id: true,
          sculpted_type_ids: true,
          sculpted_type_names: true,
        },
      });

      expect(importedRows).toEqual([
        {
          flower_show: "Unusual Form",
          id: "102174",
          sculpted_type_ids: null,
          sculpted_type_names: null,
        },
        {
          flower_show: "Large",
          id: "81276",
          sculpted_type_ids: "229,212",
          sculpted_type_names: "Cristate|Pleated",
        },
      ]);
    } finally {
      await prisma?.$disconnect();
      rmSync(runDir, { force: true, recursive: true });
      rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 30_000);
});
