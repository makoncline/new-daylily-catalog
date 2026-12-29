import assert from "node:assert/strict";
import { toSqlValue as literal } from "./columns.mjs";

export const indexedCountSql = `SELECT count(*) AS n FROM CultivarReference c
  JOIN V2AhsCultivar v ON v.id = c.v2AhsCultivarId
  WHERE c.normalizedName IS NOT NULL AND c.id > ''`;

function tuple(values) {
  assert(
    !values.some((v) => v === undefined || String(v).includes("\0")),
    "Invalid SQLite value",
  );
  return "(" + values.map(literal).join(",") + ")";
}

// Compare every old value inside the write transaction, including during recovery.
function statement(table, pairs) {
  const [before, after] = pairs[0];
  const keys = Object.keys(before ?? after);
  assert(keys.every((k) => /^\w+$/.test(k)));
  if (!before)
    return (
      "INSERT INTO " +
      table +
      " (" +
      keys +
      ") VALUES " +
      pairs.map(([, next]) => tuple(keys.map((k) => next[k]))).join(",")
    );
  const oldKeys = keys.map((k) => "old_" + k);
  const match = keys.map((k) => 't."' + k + '" IS d.old_' + k).join(" AND ");
  const changed = after
    ? keys.filter((k) => pairs.some(([a, b]) => a[k] !== b[k]))
    : [];
  const values = pairs
    .map(([a, b]) =>
      tuple([...keys.map((k) => a[k]), ...changed.map((k) => b[k])]),
    )
    .join(",");
  const cte =
    "WITH d(" + [...oldKeys, ...changed] + ") AS (VALUES " + values + ") ";
  if (!after) {
    const unused =
      table === "CultivarReference"
        ? "NOT EXISTS(SELECT 1 FROM Listing WHERE cultivarReferenceId=t.id) AND NOT EXISTS(SELECT 1 FROM ImageAsset WHERE cultivarReferenceId=t.id)"
        : "NOT EXISTS(SELECT 1 FROM CultivarReference WHERE v2AhsCultivarId=t.id)";
    return (
      cte +
      "DELETE FROM " +
      table +
      " AS t WHERE t.id IN (SELECT old_id FROM d) AND EXISTS(SELECT 1 FROM d WHERE " +
      match +
      ") AND " +
      unused
    );
  }
  assert(changed.length, "Empty update");
  return (
    cte +
    "UPDATE " +
    table +
    " AS t SET " +
    changed.map((k) => k + "=d." + k).join(",") +
    " FROM d WHERE " +
    match
  );
}

export function buildCommands(db, plan, undo) {
  const commands = [];
  const check = (sql, expected) => commands.push({ sql, expected });
  const refIds = plan.changes.CultivarReference.map(([, r]) => r.id);
  for (let i = 0; i < refIds.length; i += 1000) {
    for (const table of ["Listing", "ImageAsset"]) {
      const sql =
        "SELECT id,cultivarReferenceId FROM " +
        table +
        " WHERE cultivarReferenceId IN " +
        tuple(refIds.slice(i, i + 1000)) +
        " ORDER BY id";
      commands.push({ sql, links: db.prepare(sql).all() });
    }
  }
  const tables = Object.entries(plan.changes);
  if (undo) tables.reverse();
  for (const [table, pairs] of tables) {
    for (const insert of [true, false]) {
      const batch = pairs.filter(([old]) => (old === null) === insert);
      for (let i = 0; i < batch.length; i += 150) {
        const rows = batch
          .slice(i, i + 150)
          .map(([a, b]) => (undo ? [b, a] : [a, b]));
        commands.push({ sql: statement(table, rows), affected: rows.length });
      }
    }
  }
  const publication = undo ? plan.reverse : plan.forward;
  check(indexedCountSql, publication.expectedCount);
  if (!undo) {
    const ids = plan.changes.V2AhsCultivar.map(([, r]) => r.id);
    for (let i = 0; i < ids.length; i += 1000) {
      const batch = ids.slice(i, i + 1000);
      check(
        "SELECT count(*) FROM V2AhsCultivar v JOIN CultivarReference c ON c.v2AhsCultivarId=v.id AND c.normalizedName=v.link_normalized_name WHERE v.id IN " +
          tuple(batch),
        batch.length,
      );
    }
  }
  return commands;
}
