import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";

const script = path.resolve(
  "scripts/image-processing/v2-ahs-image-review/cleanup-imported-artifacts.mjs",
);
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "daylily-cleanup-"));
  roots.push(temp);
  const data = path.join(temp, "data");
  const review = path.join(data, "v2-ahs-image-review");
  const home = path.join(review, "codex-image-home");
  const queue = path.join(review, "review.sqlite");
  const prod = path.join(temp, "snapshot.sqlite");
  fs.mkdirSync(home, { recursive: true });
  const db = new DatabaseSync(queue);
  db.exec(`
    CREATE TABLE v2_image_review_queue (
      id TEXT PRIMARY KEY, status TEXT, originalPath TEXT, editedPath TEXT, codexNativeAgentId TEXT
    );
    INSERT INTO v2_image_review_queue VALUES
      ('cr-a','imported',NULL,NULL,'agent-a'),
      ('cr-b','review',NULL,NULL,'agent-b'),
      ('cr-c','imported',NULL,NULL,'agent-c'),
      ('cr-d','imported',NULL,NULL,'shared'),
      ('cr-e','source_invalid',NULL,NULL,'shared');
  `);
  const file = (...parts: string[]) => {
    const name = path.join(...parts);
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, "data");
    return name;
  };
  const original = file(data, "v2-ahs-images", "cr-a.jpg");
  const edited = file(review, "edited", "cr-a.png");
  db.prepare(
    "UPDATE v2_image_review_queue SET originalPath=?, editedPath=? WHERE id='cr-a'",
  ).run(original, edited);
  db.prepare(
    "UPDATE v2_image_review_queue SET editedPath=? WHERE id='cr-d'",
  ).run(file(review, "edited", "cr-b.png"));
  db.close();

  const snapshot = new DatabaseSync(prod);
  snapshot.exec(`
    CREATE TABLE CultivarReference (id TEXT PRIMARY KEY, ahsId TEXT, v2AhsCultivarId TEXT);
    CREATE TABLE ImageAsset (cultivarReferenceId TEXT, kind TEXT, status TEXT);
    INSERT INTO ImageAsset VALUES
      ('cr-a','cultivar','ready'), ('cr-b','cultivar','ready'),
      ('cr-c','cultivar','superseded'), ('cr-d','cultivar','ready');
  `);
  snapshot.close();

  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        V2_AHS_IMAGE_REVIEW_DATA_ROOT: data,
        V2_AHS_PROD_COPY_DB_PATH: prod,
        CODEX_IMAGE_HOME: path.join(temp, ".codex"),
      },
    });
  return { run, queue, home, original, edited, temp, review, file };
}

it("cleans only covered imports and uniquely mapped worker artifacts", () => {
  const { run, queue, home, original, edited, temp, review, file } = fixture();
  const generated = (agent: string) =>
    file(home, "generated_images", agent, "result.png");
  const session = (agent: string) =>
    file(
      home,
      "sessions/2026/12/28",
      `rollout-2026-12-28T12-50-46-${agent}.jsonl`,
    );
  const empty = file(home, "generated_images/agent-a/empty.png");
  fs.truncateSync(empty);
  const remove = [
    empty,
    edited,
    file(review, "codex-native-candidates/cr-a-codex-native.png"),
    generated("agent-a"),
    session("agent-a"),
  ];
  const retain = [
    original,
    queue,
    path.join(review, "edited", "cr-b.png"),
    generated("agent-b"),
    generated("agent-c"),
    generated("shared"),
    session("agent-b"),
    session("agent-c"),
    session("shared"),
    session("other-agent-a"),
    file(home, "generated_images/agent-a/metadata.json"),
    file(home, "state_5.sqlite"),
    file(temp, ".codex/generated_images/agent-a/result.png"),
  ];
  const dry = run();
  expect(dry.status, dry.stderr).toBe(0);
  expect(dry.stdout).toContain("files=5");
  expect(remove.every((file) => fs.existsSync(file))).toBe(true);

  const applied = run("--apply");
  expect(applied.status, applied.stderr).toBe(0);
  expect(remove.some((file) => fs.existsSync(file))).toBe(false);
  expect(retain.every((file) => fs.existsSync(file))).toBe(true);
  const manifest = /manifest=(.+\.tsv)/.exec(applied.stdout)?.[1];
  expect(manifest).toBeTruthy();
  const paths = fs
    .readFileSync(manifest!, "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t")[4]);
  expect(paths.sort()).toEqual(remove.sort());
  expect(run("--include-originals", "--apply").stdout).toContain(
    "deletedFiles=1",
  );
  expect(fs.existsSync(original)).toBe(false);
  expect(run("--include-originals").stdout).toContain("files=0");
});

it("refuses to compete with a worker and does not follow symlinks", () => {
  const { run, review, home, edited, temp, file } = fixture();
  const lock = file(review, "codex-native-worker.lock");
  const other = file(temp, "outside/agent-a/result.png");
  fs.symlinkSync(
    path.join(temp, "outside"),
    path.join(home, "generated_images"),
    "dir",
  );
  const blocked = run("--apply");
  expect(blocked.status).not.toBe(0);
  expect(blocked.stderr).toContain("Check the worker lock");
  expect(fs.existsSync(edited)).toBe(true);
  expect(fs.readFileSync(lock, "utf8")).toBe("data");
  fs.unlinkSync(lock);
  const applied = run("--apply");
  expect(applied.status, applied.stderr).toBe(0);
  expect(fs.existsSync(other)).toBe(true);
  expect(fs.existsSync(lock)).toBe(false);
});
