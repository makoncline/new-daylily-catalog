import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import {
  DATA_ROOT,
  ORIGINALS_DIR,
  PROD_COPY_DB_PATH,
  REVIEW_DB_PATH,
  REVIEW_EDITED_DIR,
  REVIEW_ROOT,
} from "./review-db.mjs";

const WORKER_LOCK = path.join(REVIEW_ROOT, "codex-native-worker.lock");
const IMAGE_HOME = path.join(REVIEW_ROOT, "codex-image-home");
const CANDIDATES_DIR = path.join(REVIEW_ROOT, "codex-native-candidates");
const MANIFESTS_DIR = path.join(REVIEW_ROOT, "manifests");

function parseArgs() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const options = {
    apply: false,
    includeOriginals: false,
  };

  for (const arg of args) {
    if (arg === "--apply") {
      options.apply = true;
      continue;
    }

    if (arg === "--include-originals") {
      options.includeOriginals = true;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function readCoveredIds() {
  const database = new DatabaseSync(PROD_COPY_DB_PATH, {
    open: true,
    readOnly: true,
  });

  try {
    const rows = database
      .prepare(
        `
          SELECT DISTINCT ia."cultivarReferenceId" AS "id"
          FROM "ImageAsset" ia
          WHERE ia."cultivarReferenceId" IS NOT NULL
            AND ia."kind" = 'cultivar'
            AND ia."status" = 'ready'
          UNION
          SELECT DISTINCT cr."ahsId" AS "id"
          FROM "ImageAsset" ia
          JOIN "CultivarReference" cr
            ON cr."id" = ia."cultivarReferenceId"
          WHERE cr."ahsId" IS NOT NULL
            AND ia."kind" = 'cultivar'
            AND ia."status" = 'ready'
          UNION
          SELECT DISTINCT cr."v2AhsCultivarId" AS "id"
          FROM "ImageAsset" ia
          JOIN "CultivarReference" cr
            ON cr."id" = ia."cultivarReferenceId"
          WHERE cr."v2AhsCultivarId" IS NOT NULL
            AND ia."kind" = 'cultivar'
            AND ia."status" = 'ready'
        `,
      )
      .all();

    return new Set(rows.map((row) => String(row.id)));
  } finally {
    database.close();
  }
}

function readImportedRows() {
  const database = new DatabaseSync(REVIEW_DB_PATH, {
    open: true,
    readOnly: true,
  });

  try {
    return database
      .prepare(
        `
          SELECT * FROM (
            SELECT "id", "originalPath", "editedPath", "status",
              CASE WHEN COUNT(*) OVER (PARTITION BY "codexNativeAgentId") = 1
                THEN "codexNativeAgentId" END AS "agentId"
            FROM "v2_image_review_queue"
          )
          WHERE "status" = 'imported'
          ORDER BY "id" ASC
        `,
      )
      .all();
  } finally {
    database.close();
  }
}

// Resolve the configured root once. Never follow symlinks below it.
const realRoot = fs.realpathSync(DATA_ROOT);

function isLocalPath(filePath) {
  const relative = path.relative(DATA_ROOT, filePath);
  return (
    !relative.startsWith("..") &&
    !path.isAbsolute(relative) &&
    fs.realpathSync(filePath) === path.join(realRoot, relative)
  );
}

function collectWorkerFiles(owners, filesByPath) {
  for (const kind of ["generated", "session"]) {
    const root = path.join(
      IMAGE_HOME,
      kind === "generated" ? "generated_images" : "sessions",
    );
    if (!fs.existsSync(root) || !isLocalPath(root)) continue;
    for (const entry of fs.readdirSync(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const agentId =
        kind === "generated"
          ? path.dirname(entry.parentPath) === root &&
            entry.name.endsWith(".png") &&
            path.basename(entry.parentPath)
          : /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)\.jsonl$/.exec(
              entry.name,
            )?.[1];
      const id = owners.get(agentId);
      if (!id) continue;
      const filePath = path.join(entry.parentPath, entry.name);
      filesByPath.set(filePath, { id, kind, path: filePath });
    }
  }
}

function collectFiles({ includeOriginals }) {
  const coveredIds = readCoveredIds();
  const importedRows = readImportedRows();
  const filesByPath = new Map();
  const owners = new Map();
  let skippedUncovered = 0;

  for (const row of importedRows) {
    if (!coveredIds.has(row.id)) {
      skippedUncovered += 1;
      continue;
    }

    if (path.basename(row.id) !== row.id) continue;
    if (row.agentId) owners.set(row.agentId, row.id);

    const entries = [
      ["edited", row.editedPath, REVIEW_EDITED_DIR],
      [
        "candidate",
        path.join(CANDIDATES_DIR, `${row.id}-codex-native.png`),
        CANDIDATES_DIR,
      ],
    ];

    if (includeOriginals) {
      entries.push(["original", row.originalPath, ORIGINALS_DIR]);
    }

    for (const [kind, filePath, dir] of entries) {
      if (typeof filePath !== "string" || path.dirname(filePath) !== dir)
        continue;
      if (kind !== "candidate" && path.parse(filePath).name !== row.id)
        continue;
      filesByPath.set(filePath, { id: row.id, kind, path: filePath });
    }
  }

  collectWorkerFiles(owners, filesByPath);

  return {
    files: [...filesByPath.values()],
    importedRows: importedRows.length,
    coveredImportedRows: importedRows.length - skippedUncovered,
    skippedUncovered,
  };
}

function fileSize(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && isLocalPath(filePath) ? stat.size : null;
  } catch {
    return null;
  }
}

function humanBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function writeManifestHeader(manifestPath) {
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  if (!isLocalPath(MANIFESTS_DIR)) {
    throw new Error("Unsafe manifests directory");
  }
  fs.writeFileSync(manifestPath, "deletedAt\tid\tkind\tbytes\tpath\n", {
    flag: "wx",
  });
}

function appendManifestRow(manifestPath, row) {
  fs.appendFileSync(
    manifestPath,
    [row.deletedAt, row.id, row.kind, String(row.bytes), row.path].join("\t") +
      "\n",
    "utf8",
  );
}

async function cleanup(options) {
  const { files, importedRows, coveredImportedRows, skippedUncovered } =
    collectFiles(options);
  const existingFiles = files
    .map((file) => ({ ...file, bytes: fileSize(file.path) }))
    .filter((file) => file.bytes !== null);
  const totalBytes = existingFiles.reduce((sum, file) => sum + file.bytes, 0);

  console.log(`[cleanup-imported-artifacts] reviewDb=${REVIEW_DB_PATH}`);
  console.log(`[cleanup-imported-artifacts] prodCopyDb=${PROD_COPY_DB_PATH}`);
  console.log(`[cleanup-imported-artifacts] importedRows=${importedRows}`);
  console.log(
    `[cleanup-imported-artifacts] coveredImportedRows=${coveredImportedRows}`,
  );
  console.log(
    `[cleanup-imported-artifacts] skippedUncovered=${skippedUncovered}`,
  );
  console.log(
    `[cleanup-imported-artifacts] includeOriginals=${String(options.includeOriginals)}`,
  );
  console.log(`[cleanup-imported-artifacts] files=${existingFiles.length}`);
  console.log(
    `[cleanup-imported-artifacts] reclaimable=${humanBytes(totalBytes)}`,
  );

  if (!options.apply) {
    console.log("[cleanup-imported-artifacts] dry run; pass --apply to delete");
    return;
  }

  const timestamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const manifestPath = path.join(
    MANIFESTS_DIR,
    `cleanup-imported-artifacts-${timestamp}.tsv`,
  );
  writeManifestHeader(manifestPath);

  let deletedFiles = 0;
  let deletedBytes = 0;

  for (const file of existingFiles) {
    // Let pending stop signals run between synchronous deletion batches.
    if (deletedFiles % 50 === 0) await setImmediate();
    if (process.exitCode) break;
    if (!isLocalPath(file.path)) {
      throw new Error(`Unsafe cleanup path: ${file.path}`);
    }
    appendManifestRow(manifestPath, {
      deletedAt: timestamp,
      id: file.id,
      kind: file.kind,
      bytes: file.bytes,
      path: file.path,
    });
    fs.unlinkSync(file.path);
    deletedFiles += 1;
    deletedBytes += file.bytes;
  }

  console.log(`[cleanup-imported-artifacts] manifest=${manifestPath}`);
  console.log(`[cleanup-imported-artifacts] deletedFiles=${deletedFiles}`);
  console.log(
    `[cleanup-imported-artifacts] deletedBytes=${humanBytes(deletedBytes)}`,
  );
}

const options = parseArgs();
if (!options.apply) {
  await cleanup(options);
} else {
  if (!isLocalPath(REVIEW_ROOT)) throw new Error("Unsafe review root");
  // Use the worker's PID lock so it cannot start during cleanup.
  const owner = JSON.stringify({
    pid: process.pid,
    runId: `cleanup-${process.pid}`,
  });
  process.on("SIGINT", () => {
    process.exitCode = 130;
  });
  process.on("SIGTERM", () => {
    process.exitCode = 143;
  });
  const temporaryLock = `${WORKER_LOCK}.${process.pid}`;
  // Publish a complete lock. The worker treats a partially written lock as stale.
  fs.writeFileSync(temporaryLock, owner, { flag: "wx" });
  try {
    fs.linkSync(temporaryLock, WORKER_LOCK);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(
      `Cleanup blocked. Check the worker lock at ${WORKER_LOCK}. Remove it only after confirming its owner has stopped.`,
    );
  } finally {
    fs.unlinkSync(temporaryLock);
  }
  try {
    await cleanup(options);
  } finally {
    if (fs.readFileSync(WORKER_LOCK, "utf8") === owner) {
      fs.unlinkSync(WORKER_LOCK);
    }
  }
}
