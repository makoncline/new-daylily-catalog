// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

it("stages one private record and reads it from the production mount until expiry or deletion", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), "catalog-stage-"));
  const input = join(root, "input.json");
  const output = join(root, "stage");
  const stage = (mode = "--production") => {
    const run = spawnSync(process.execPath, [
      "scripts/stage-catalog-preview.mjs",
      mode,
      input,
      output,
    ]);
    expect(run.stdout.length).toBe(0);
    if (run.status === 0) expect(run.stderr.length).toBe(0);
    return run.status;
  };
  const source = {
    sourceName: "Test",
    sourceUrl: "https://garden.example/list",
    checkedAt: "2026-12-01",
    season: "Spring",
    rows: [{ name: "Sample", priceCents: 500, unit: "fan", sourceRow: "1" }],
  };
  try {
    await fs.writeFile(input, JSON.stringify({ ...source, notes: "omit" }));
    expect(stage()).toBe(1);
    await fs.writeFile(input, JSON.stringify(source));
    expect(stage("--other")).toBe(1);
    await fs.mkdir(join(root, ".git"));
    expect(stage()).toBe(1);
    await fs.rmdir(join(root, ".git"));
    const beforeIssue = Date.now();
    expect(stage()).toBe(0);
    const afterIssue = Date.now();
    expect(stage()).toBe(1);
    const access = join(output, "access.md");
    const text = await fs.readFile(access, "utf8");
    const code =
      /^https:\/\/daylilycatalog\.com\/playground\?catalog=([\w-]{43})\n/.exec(
        text,
      )?.[1];
    if (!code) throw new Error("Invalid access file");
    const name = createHash("sha256").update(code).digest("hex") + ".json";
    const record = join(output, name);
    expect((await fs.readdir(output)).sort()).toEqual(
      [name, "access.md"].sort(),
    );
    expect((await fs.stat(output)).mode & 0o777).toBe(0o700);
    for (const file of [record, access])
      expect((await fs.stat(file)).mode & 0o777).toBe(0o600);

    vi.stubEnv("NODE_ENV", "production");
    vi.doMock("node:fs/promises", () => ({
      readFile(path: string) {
        if (path !== "/data/catalog-previews/" + name)
          throw new Error("Unexpected mount");
        return fs.readFile(record, "utf8");
      },
    }));
    const { readPreview } = await import("@/server/catalog-importer/preview");
    const catalog = await readPreview(code);
    expect(catalog?.rows).toEqual(source.rows);
    expect(catalog && text.includes(catalog.previewId)).toBe(true);
    const data = await fs.readFile(record, "utf8");
    expect(data.includes(code)).toBe(false);
    const saved = JSON.parse(data) as { expiresAt: number };
    const thirtyDays = 30 * 86_400_000;
    expect(saved.expiresAt).toBeGreaterThanOrEqual(beforeIssue + thirtyDays);
    expect(saved.expiresAt).toBeLessThanOrEqual(afterIssue + thirtyDays);
    expect(text.includes(new Date(saved.expiresAt).toISOString())).toBe(true);
    expect(
      text.includes("Send this unlisted link directly to the grower."),
    ).toBe(true);
    const originalExpiry = beforeIssue + 7 * 86_400_000;
    await fs.writeFile(
      record,
      JSON.stringify({ ...saved, expiresAt: originalExpiry }),
    );
    const clock = vi.spyOn(Date, "now").mockReturnValue(originalExpiry - 1);
    expect(await readPreview(code)).not.toBeNull();
    clock.mockReturnValue(originalExpiry);
    expect(await readPreview(code)).toBeNull();
    clock.mockRestore();
    await fs.writeFile(record, JSON.stringify({ ...saved, notes: "omit" }));
    expect(await readPreview(code)).toBeNull();
    await fs.writeFile(record, data);
    expect(await readPreview(code)).not.toBeNull();
    await fs.unlink(record);
    expect(await readPreview(code)).toBeNull();
  } finally {
    vi.restoreAllMocks();
    vi.doUnmock("node:fs/promises");
    vi.unstubAllEnvs();
    await fs.rm(root, { force: true, recursive: true });
  }
});
