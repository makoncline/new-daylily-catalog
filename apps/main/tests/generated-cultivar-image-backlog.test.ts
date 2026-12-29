// @vitest-environment node

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import {
  findLinkedCultivarIds,
  selectBacklogRows,
  selectCatchupRows,
} from "../scripts/image-processing/v2-ahs-image-review/queue-backlog-source-images";
import {
  createQueueDatabase,
  createTestPng,
  createWorkerFixture,
} from "./helpers/codex-native-worker-fixture";

const databases: DatabaseSync[] = [];
const temporaryRoots: string[] = [];

function createDatabase(filename = ":memory:") {
  const database = new DatabaseSync(filename);
  databases.push(database);
  database.exec(`
    CREATE TABLE "CultivarReference" (
      "id" TEXT PRIMARY KEY,
      "ahsId" TEXT,
      "v2AhsCultivarId" TEXT,
      "normalizedName" TEXT
    );
    CREATE TABLE "V2AhsCultivar" (
      "id" TEXT PRIMARY KEY,
      "post_title" TEXT,
      "image_url" TEXT
    );
    CREATE TABLE "AhsListing" (
      "id" TEXT PRIMARY KEY,
      "name" TEXT,
      "ahsImageUrl" TEXT
    );
    CREATE TABLE "Listing" ("cultivarReferenceId" TEXT);
    CREATE TABLE "ImageAsset" (
      "cultivarReferenceId" TEXT,
      "kind" TEXT,
      "status" TEXT
    );
  `);
  return database;
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("generated cultivar image backlog selection", () => {
  it("reserves linked work for pending rows without blocking on manual retries", () => {
    const { temporaryRoot, dataRoot, databasePath } =
      createWorkerFixture("backlog-");
    temporaryRoots.push(temporaryRoot);
    const prodPath = path.join(temporaryRoot, "prod.sqlite");
    createDatabase(prodPath).exec(`
        INSERT INTO "Listing" VALUES ('linked');
        INSERT INTO "V2AhsCultivar" VALUES ('v2', 'Alpha', 'https://example.com/a.jpg');
        INSERT INTO "CultivarReference" VALUES ('cr-alpha', NULL, 'v2', 'alpha');
      `);
    const queue = createQueueDatabase(databasePath);
    databases.push(queue);
    queue.exec(`
        INSERT INTO v2_image_review_queue (id, originalPath, status, createdAt, updatedAt)
        VALUES ('linked', 'linked.jpg', 'failed', '2026-01-01', '2026-01-01');
      `);
    const select = () =>
      spawnSync(
        process.execPath,
        [
          "scripts/image-processing/v2-ahs-image-review/queue-backlog-source-images.ts",
          "--limit",
          "1",
          "--dry-run",
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            V2_AHS_IMAGE_REVIEW_DATA_ROOT: dataRoot,
            V2_AHS_PROD_COPY_DB_PATH: prodPath,
          },
        },
      );
    expect(select().stdout).toContain("cr-alpha");
    queue.exec("UPDATE v2_image_review_queue SET status = 'pending'");
    expect(select().stderr).toContain("Refusing to add backlog");
  });

  it("identifies which queue IDs are linked to listings", () => {
    const database = createDatabase();
    database.exec(`
      INSERT INTO "CultivarReference" VALUES
        ('cr-backlog', NULL, NULL, 'backlog'),
        ('cr-linked', NULL, NULL, 'linked');
      INSERT INTO "Listing" VALUES ('cr-linked');
    `);

    expect(
      findLinkedCultivarIds(database, ["cr-backlog", "cr-linked"]),
    ).toEqual(["cr-linked"]);
    expect(findLinkedCultivarIds(database, ["cr-backlog"])).toEqual([]);
  });

  it("takes the next alphabetical non-linked cultivars without ready assets or queue history", () => {
    const database = createDatabase();
    database.exec(`
      INSERT INTO "V2AhsCultivar" VALUES
        ('v2-alpha', 'Alpha Display', 'https://example.com/alpha.jpg'),
        ('v2-beta', 'Beta Display', 'https://example.com/beta.jpg'),
        ('v2-gamma', 'Gamma Display', 'https://example.com/gamma.jpg'),
        ('v2-zebra', 'Zebra Display', 'https://example.com/zebra.jpg');
      INSERT INTO "AhsListing" VALUES
        ('ahs-legacy', 'Legacy Display', 'https://example.com/legacy.jpg');
      INSERT INTO "CultivarReference" VALUES
        ('cr-alpha', NULL, 'v2-alpha', 'alpha'),
        ('cr-beta', NULL, 'v2-beta', 'beta'),
        ('cr-gamma', NULL, 'v2-gamma', 'gamma'),
        ('cr-history', 'ahs-legacy', NULL, 'aardvark'),
        ('cr-no-source', NULL, NULL, 'delta'),
        ('cr-zebra', NULL, 'v2-zebra', 'zebra');
      INSERT INTO "Listing" VALUES ('cr-beta');
      INSERT INTO "ImageAsset" VALUES ('cr-gamma', 'cultivar', 'ready');
    `);

    const rows = selectBacklogRows(database, new Set(["cr-history"]), 2);

    expect(rows).toEqual([
      {
        id: "cr-alpha",
        imageUrl: "https://example.com/alpha.jpg",
        postTitle: "Alpha Display",
        sourceKind: "v2",
      },
      {
        id: "cr-zebra",
        imageUrl: "https://example.com/zebra.jpg",
        postTitle: "Zebra Display",
        sourceKind: "v2",
      },
    ]);
  });

  it("selects every newly linked cultivar before backlog work", () => {
    const database = createDatabase();
    database.exec(`
      INSERT INTO "V2AhsCultivar" VALUES
        ('v2-new', 'New Linked', 'https://example.com/new.jpg'),
        ('v2-local', 'Already Local', 'https://example.com/local.jpg'),
        ('v2-ready', 'Already Ready', 'https://example.com/ready.jpg');
      INSERT INTO "CultivarReference" VALUES
        ('cr-new', NULL, 'v2-new', 'new linked'),
        ('cr-local', NULL, 'v2-local', 'already local'),
        ('cr-ready', NULL, 'v2-ready', 'already ready');
      INSERT INTO "Listing" VALUES
        ('cr-new'),
        ('cr-local'),
        ('cr-ready');
      INSERT INTO "ImageAsset" VALUES ('cr-ready', 'cultivar', 'ready');
    `);

    expect(selectCatchupRows(database, new Set(["cr-local"]))).toEqual([
      {
        id: "cr-new",
        imageUrl: "https://example.com/new.jpg",
        postTitle: "New Linked",
        sourceKind: "v2",
      },
    ]);
  });
});

it("validates cached and downloaded sources, falls back once, and preserves invalid rows on sync", async () => {
  const { dataRoot, databasePath, originalsRoot, temporaryRoot } =
    createWorkerFixture("image-sources-");
  temporaryRoots.push(temporaryRoot);
  const prodPath = path.join(temporaryRoot, "prod.sqlite");
  const prod = createDatabase(prodPath);
  const good = await createTestPng();
  const pixel = await sharp(await createTestPng(0, 1, 1))
    .jpeg()
    .toBuffer();
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    if (req.url === "/gone") res.statusCode = 404;
    res.setHeader("Content-Type", "image/jpeg");
    res.end(
      req.url === "/good" ? good : req.url === "/pixel" ? pixel : "404.html",
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing server port");
    const base = `http://127.0.0.1:${address.port}`;
    prod.exec(`
      INSERT INTO V2AhsCultivar VALUES
        ('a','A','${base}/html'),('b','B','${base}/gone'),
        ('c','C','${base}/pixel'),('d','D','${base}/cached'),
        ('e','E','${base}/good');
      INSERT INTO AhsListing VALUES
        ('a','A','${base}/good'),('b','B','${base}/good'),
        ('c','C','${base}/pixel'),('e','E','${base}/unused');
      INSERT INTO CultivarReference VALUES
        ('cr-a','a','a','a'),('cr-b','b','b','b'),
        ('cr-c','c','c','c'),('cr-d',NULL,'d','d'),('cr-e','e','e','e');
      INSERT INTO Listing VALUES ('cr-a'),('cr-b'),('cr-c'),('cr-d'),('cr-e');
      ALTER TABLE Listing ADD COLUMN title TEXT;
      ALTER TABLE V2AhsCultivar ADD COLUMN introduction_date TEXT;
      ALTER TABLE AhsListing ADD COLUMN year TEXT;
    `);
    const env = {
      ...process.env,
      V2_AHS_IMAGE_REVIEW_DATA_ROOT: dataRoot,
      V2_AHS_PROD_COPY_DB_PATH: prodPath,
    };
    const scripts = "scripts/image-processing/v2-ahs-image-review";
    const run = (...args: string[]) =>
      promisify(execFile)(process.execPath, args, { env });
    const refill = () =>
      run(`${scripts}/queue-backlog-source-images.ts`, "--mode", "catchup");
    const original = (id: string) => path.join(originalsRoot, `cr-${id}.jpg`);
    fs.writeFileSync(original("a"), "404.html");
    fs.writeFileSync(original("d"), good);
    await refill();
    expect(requests).toEqual([
      "/html",
      "/good",
      "/gone",
      "/good",
      "/pixel",
      "/good",
    ]);
    expect(fs.existsSync(original("c"))).toBe(false);
    expect(
      fs.readdirSync(originalsRoot).some((file) => file.endsWith(".part")),
    ).toBe(false);
    for (const id of ["a", "b", "d", "e"]) {
      expect(fs.readFileSync(original(id)).equals(good)).toBe(true);
    }
    fs.writeFileSync(original("c"), pixel);
    const { stdout } = await run(
      "--input-type=module",
      "-e",
      `import {syncQueue, getCounts} from "./${scripts}/review-db.mjs";
      syncQueue(); console.log(JSON.stringify(getCounts()));`,
    );
    expect(JSON.parse(stdout)).toMatchObject({
      pending: 4,
      sourceInvalid: 1,
      total: 5,
    });
    const queue = new DatabaseSync(databasePath, { readOnly: true });
    databases.push(queue);
    const invalid = queue
      .prepare(
        "SELECT status,lastError FROM v2_image_review_queue WHERE id='cr-c'",
      )
      .get();
    expect(invalid?.status).toBe("source_invalid");
    expect(invalid?.lastError).toContain("1x1");
    expect((await refill()).stdout).toContain("selected=0");
  } finally {
    server.close();
  }
});

it("keeps a temporary outage retryable even if the other source is invalid", async () => {
  const {
    dataRoot,
    databasePath,
    temporaryRoot,
    originalsRoot,
    fakeCodexPath,
  } = createWorkerFixture("image-outage-");
  temporaryRoots.push(temporaryRoot);
  const prodPath = path.join(temporaryRoot, "prod.sqlite");
  const prod = createDatabase(prodPath);
  const good = await createTestPng();
  let offline = true;
  const server = createServer((req, res) => {
    if (req.url === "/gone") res.writeHead(404).end();
    else if (offline) res.writeHead(503).end();
    else res.end(good);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing port");
    const base = `http://127.0.0.1:${address.port}`;
    prod.exec(`
      INSERT INTO V2AhsCultivar VALUES ('a','A','${base}/outage');
      INSERT INTO AhsListing VALUES ('a','A','${base}/gone');
      INSERT INTO CultivarReference VALUES ('cr-a','a','a','a');
      INSERT INTO Listing VALUES ('cr-a');
    `);
    const auth = path.join(temporaryRoot, "auth.json");
    fs.writeFileSync(auth, "{}");
    fs.writeFileSync(
      fakeCodexPath,
      `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
console.log(JSON.stringify({type:"thread.started",thread_id:"retry"}));
const dir = path.join(process.env.CODEX_GENERATED_IMAGES_ROOT, "retry");
fs.mkdirSync(dir,{recursive:true});
fs.copyFileSync(process.argv[process.argv.indexOf("-i")+1], path.join(dir,"result.png"));
`,
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      V2_AHS_IMAGE_REVIEW_DATA_ROOT: dataRoot,
      V2_AHS_PROD_COPY_DB_PATH: prodPath,
      CODEX_AUTH_PATH: auth,
      CODEX_BIN: fakeCodexPath,
      CODEX_IMAGE_HOME: path.join(temporaryRoot, "worker-home"),
      CODEX_GENERATED_IMAGES_ROOT: path.join(temporaryRoot, "generated"),
      CODEX_USAGE_CHECK_DISABLED: "1",
    };
    const run = (script: string, ...args: string[]) =>
      promisify(execFile)(
        process.execPath,
        [`scripts/image-processing/v2-ahs-image-review/${script}`, ...args],
        { env },
      );
    await run("queue-backlog-source-images.ts", "--mode", "catchup");
    const queue = new DatabaseSync(databasePath, { readOnly: true });
    databases.push(queue);
    const get = () =>
      queue
        .prepare(
          "SELECT status,lastError FROM v2_image_review_queue WHERE id='cr-a'",
        )
        .get();
    expect(get()?.status).toBe("failed");
    expect(get()?.lastError).toContain("v2: HTTP 503, legacy: HTTP 404");
    const retry = () => run("run-codex-native-worker.mjs", "--id", "cr-a");
    await retry();
    expect(get()?.status).toBe("failed");
    expect(get()?.lastError).toContain("HTTP 503");
    offline = false;
    fs.rmdirSync(originalsRoot);
    await retry();
    expect(get()?.status).toBe("review");
    expect(
      fs.readFileSync(path.join(originalsRoot, "cr-a.jpg")).equals(good),
    ).toBe(true);
  } finally {
    server.close();
  }
}, 15000);
