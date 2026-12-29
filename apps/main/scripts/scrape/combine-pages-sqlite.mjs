import assert from "node:assert/strict";
import { linkSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import contract from "./v2-ahs-source-field-contract.json" with { type: "json" };

export const pageSize = 500;
const keys = new Set([
  ...contract.storedDirectly,
  ...Object.keys(contract.transformed),
  ...Object.keys(contract.ignored),
]);
const columns = [
  "id",
  ...contract.storedDirectly.filter((name) => name !== "id"),
  "image_url",
  "awards_json",
];
const numeric = {
  scape_height_in: "REAL",
  bloom_size_in: "REAL",
  bud_count: "INTEGER",
  branches: "INTEGER",
  rebloom: "INTEGER",
  double_percentage: "REAL",
  polymerous_percentage: "REAL",
  spider_ratio: "REAL",
  petal_length_in: "REAL",
  petal_width_in: "REAL",
  images_count: "INTEGER",
};

function cultivarValues(row) {
  const fields = Object.keys(row);
  if (fields.length !== keys.size || fields.some((name) => !keys.has(name))) {
    const unexpected = fields.filter((name) => !keys.has(name));
    const missing = [...keys].filter((name) => !Object.hasOwn(row, name));
    throw new Error(
      `Source fields changed. Missing [${missing}], unexpected [${unexpected}]`,
    );
  }
  assert(
    typeof row.id === "string" && /^[1-9]\d*$/.test(row.id),
    "Invalid cultivar ID",
  );
  const image = row.first_image;
  const awards = row.awards;
  assert(
    image === null || typeof image.full === "string" || image.full === null,
    "Invalid image",
  );
  assert(
    awards === null ||
      (Array.isArray(awards) &&
        awards.every(
          (award) =>
            typeof award.name === "string" && typeof award.year === "string",
        )),
    "Invalid awards",
  );

  return columns.map((name) => {
    if (name === "awards_json")
      return awards === null ? null : JSON.stringify(awards);
    if (name === "image_url") {
      if (
        !Number(row.images_count) ||
        !image?.full ||
        image.title === "cultivar-search-placeholder" ||
        image.full.includes("cultivar-search-placeholder")
      )
        return null;
      return image.full;
    }
    const value = row[name];
    if (value === null) return null;
    if (numeric[name]) {
      const number = Number(value);
      if (
        !["string", "number"].includes(typeof value) ||
        !/^-?\d+(\.\d+)?$/.test(String(value)) ||
        !Number.isFinite(number) ||
        (numeric[name] === "INTEGER" && !Number.isSafeInteger(number))
      ) {
        throw new Error(`Invalid ${name} on cultivar ${row.id}`);
      }
      return number;
    }
    assert(
      typeof value === "string" && !value.includes("\0"),
      `Invalid ${name} on cultivar ${row.id}`,
    );
    // Preserve the SQLite shell's newline convention for earlier snapshots.
    return value.replaceAll("\r\n", "\n");
  });
}

export function parsePage(raw, page, expectedTotal) {
  try {
    const { success, data } = JSON.parse(raw);
    assert(
      success === true && Array.isArray(data?.results),
      "Invalid AHS response",
    );
    const total = data.total_count;
    assert(Number.isSafeInteger(total) && total > 0, "Invalid total_count");
    if (expectedTotal !== undefined)
      assert.equal(total, expectedTotal, "Source total_count changed");
    const expected = Math.min(pageSize, total - (page - 1) * pageSize);
    assert.equal(data.results.length, expected, "Unexpected page length");
    return { total, rows: data.results.map(cultivarValues) };
  } catch (error) {
    throw new Error(`Page ${page}: ${error.message}`);
  }
}

export function combinePages(dir, output) {
  const read = (page, total) =>
    parsePage(
      readFileSync(path.join(dir, `page_${page}.json`), "utf8"),
      page,
      total,
    );
  const { total } = read(1);
  const count = Math.ceil(total / pageSize);
  const files = new Set(
    readdirSync(dir).filter((file) => /^page_.*\.json$/.test(file)),
  );
  for (let page = 1; page <= count; page++) {
    assert(files.delete(`page_${page}.json`), `Missing page ${page}`);
  }
  assert(!files.size, `Unexpected pages: ${[...files]}`);

  const temp = `${output}.${process.pid}.tmp`;
  const db = new DatabaseSync(temp);
  try {
    const fields = columns.map(
      (name) =>
        `"${name}" ${name === "id" ? "TEXT PRIMARY KEY" : (numeric[name] ?? "TEXT")}`,
    );
    db.exec(`BEGIN; CREATE TABLE cultivars (${fields}) STRICT`);
    const insert = db.prepare(
      `INSERT INTO cultivars VALUES (${columns.map(() => "?")})`,
    );
    for (let page = 1; page <= count; page++) {
      for (const values of read(page, total).rows) {
        try {
          insert.run(...values);
        } catch (error) {
          throw new Error(
            `Page ${page}, cultivar ${values[0]}: ${error.message}`,
          );
        }
      }
    }
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM cultivars").get().n,
      total,
    );
    db.exec("COMMIT");
    linkSync(temp, output);
    console.log(`Validated ${count} pages and ${total} unique cultivars`);
  } finally {
    db.close();
    rmSync(temp, { force: true });
  }
}
