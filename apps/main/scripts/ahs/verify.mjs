import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";

export function integrity(db) {
  assert.equal(
    db.prepare("pragma integrity_check").get().integrity_check,
    "ok",
  );
  assert(
    !db.prepare("pragma foreign_key_check").get(),
    "Foreign key violation",
  );
}

export function verify(file, baseline, plan, side, { strict = false } = {}) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    integrity(db);
    db.prepare("attach ? as baseline").run(baseline);
    for (const [table, changes] of Object.entries(plan.changes)) {
      const expected = new Map(
        changes.map(([old, next]) => [
          next.id,
          side === "forward" ? next : old,
        ]),
      );
      const read = db.prepare("select * from main." + table + " where id=?");
      for (const [id, row] of expected) {
        const actual = read.get(id);
        assert(
          row
            ? actual &&
                Object.keys(actual).length === Object.keys(row).length &&
                Object.keys(row).every((k) => row[k] === actual[k])
            : !actual,
          "Incorrect " + table + " value at " + id,
        );
      }
      if (!strict && table === "ImageAsset") continue;
      for (const [lhs, rhs] of [
        ["main", "baseline"],
        ["baseline", "main"],
      ]) {
        const diff = db.prepare(
          "select id from (select * from " +
            lhs +
            "." +
            table +
            " except select * from " +
            rhs +
            "." +
            table +
            ")",
        );
        for (const { id } of diff.iterate())
          assert(expected.has(id), "Unexpected " + table + " change at " + id);
      }
    }
    if (strict) {
      for (const [lhs, rhs] of [
        ["main", "baseline"],
        ["baseline", "main"],
      ]) {
        assert(
          !db
            .prepare(
              "select id,cultivarReferenceId from " +
                lhs +
                ".Listing except select id,cultivarReferenceId from " +
                rhs +
                ".Listing limit 1",
            )
            .get(),
          "Listing link changed",
        );
      }
    }
  } finally {
    db.close();
  }
}
