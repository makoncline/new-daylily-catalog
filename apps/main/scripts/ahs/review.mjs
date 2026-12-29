import { createHash } from "node:crypto";
import { COMPARABLE_COLUMNS, normalizeCultivarName } from "./columns.mjs";
import rules from "./exceptions.json" with { type: "json" };

function matches(row, fields) {
  return (
    !!row && Object.entries(fields).every(([key, value]) => row[key] === value)
  );
}

function checkExceptions(db) {
  const source = db.prepare("SELECT * FROM src.cultivars WHERE id = ?");
  const current = db.prepare("SELECT * FROM V2AhsCultivar WHERE id = ?");
  const reference = db.prepare("SELECT * FROM CultivarReference WHERE id = ?");
  return rules.flatMap((rule) => {
    const next = source.get(rule.id);
    const old = current.get(rule.id);
    if (!next && !old) return [];
    const ref = rule.referenceId && reference.get(rule.referenceId);
    const applies =
      matches(next, rule.source) &&
      (!rule.current || matches(old, rule.current)) &&
      (!rule.related || matches(source.get(rule.related.id), rule.related)) &&
      (!rule.referenceId ||
        (ref?.normalizedName === normalizeCultivarName(next.post_title) &&
          [rule.id, rule.replaces].includes(ref.v2AhsCultivarId) &&
          !source.get(rule.replaces)));
    return [
      {
        id: rule.id,
        reason: rule.reason,
        status: !applies
          ? "revisit"
          : ref?.v2AhsCultivarId === rule.id
            ? "linked"
            : "hold",
      },
    ];
  });
}

function empty(x) {
  return x == null || String(x).trim() === "" || x === "[]";
}

function classify(key, old, next) {
  const from = old[key];
  const to = next[key];
  if (!empty(from) && empty(to)) return "loss";
  if (key === "images_count" && to < from) return "loss";
  if (
    key === "bloom_season_names" &&
    old.bloom_season_ids &&
    old.bloom_season_ids === next.bloom_season_ids &&
    !empty(from)
  )
    return "label";
  if (
    key === "flower_show" &&
    from === "Miniature" &&
    old.bloom_size_in == null
  ) {
    if (to === "No size provided" && next.bloom_size_in == null) return "label";
    if (next.bloom_size_in && ["Small", "Large", "Extra-Large"].includes(to))
      return "addition";
  }
  if (key === "primary_hybridizer_name" && !empty(to)) {
    if (
      !empty(from) &&
      old.primary_hybridizer_id &&
      old.primary_hybridizer_id === next.primary_hybridizer_id
    )
      return "same-hybridizer";
    // The app shows the primary credit in place of the legacy code.
    if (empty(from) && old.hybridizer_code_legacy) {
      const code = old.hybridizer_code_legacy;
      const letters = (s) =>
        s
          .toLowerCase()
          .normalize("NFKD")
          .replace(/[^\p{L}]/gu, "");
      if (
        /[&]|-\p{L}{3}/u.test(code) ||
        !code
          .split(/[- ]/)
          .some(
            (part) =>
              letters(part).length >= 3 && letters(to).includes(letters(part)),
          )
      )
        return "credit";
    }
  }
  if ((empty(from) && !empty(to)) || (key === "images_count" && to > from))
    return "addition";
  return "edit";
}

function awardChanges(id, old, next, changes) {
  const awards = (raw) =>
    new Set(
      JSON.parse(raw || "[]").map(({ name, year }) =>
        JSON.stringify([name, String(year)]),
      ),
    );
  const before = awards(old?.awards_json);
  const after = awards(next.awards_json);
  const added = after.difference(before);
  const removed = before.difference(after);
  for (const [direction, keys] of [
    ["added", added],
    ["removed", removed],
  ]) {
    for (const key of keys) {
      if (!changes.has(key)) {
        const [name, year] = JSON.parse(key);
        changes.set(key, { name, year, added: [], removed: [] });
      }
      changes.get(key)[direction].push(id);
    }
  }
  return removed.size ? "loss" : added.size ? "addition" : "edit";
}

function countsByReference(db, table) {
  return new Map(
    db
      .prepare(
        `SELECT cultivarReferenceId, count(*) n FROM ${table}
    WHERE cultivarReferenceId IS NOT NULL GROUP BY cultivarReferenceId`,
      )
      .all()
      .map((r) => [r.cultivarReferenceId, r.n]),
  );
}

function count(counts, key, amount = 1) {
  counts[key] = (counts[key] ?? 0) + amount;
}

export function review({ db, previous }) {
  const previousRows = new Map(previous?.rows.map((r) => [r.id, r]));
  const held = new Set(previous?.held);
  const exceptions = checkExceptions(db);
  const refs = db
    .prepare(
      "SELECT id, normalizedName, v2AhsCultivarId FROM CultivarReference",
    )
    .all();
  const byName = new Map(
    refs.filter((r) => r.normalizedName).map((r) => [r.normalizedName, r]),
  );
  const byId = new Map(refs.map((r) => [r.v2AhsCultivarId, r]));
  const listings = countsByReference(db, "Listing");
  const images = countsByReference(db, "ImageAsset");
  const names = new Map();
  for (const { id, post_title } of db
    .prepare("SELECT id, post_title FROM src.cultivars ORDER BY id")
    .iterate()) {
    const key = normalizeCultivarName(post_title);
    if (!names.has(key)) names.set(key, []);
    names.get(key).push(id);
  }
  const prodOnlyIds = db
    .prepare(
      "SELECT id FROM V2AhsCultivar EXCEPT SELECT id FROM src.cultivars ORDER BY id",
    )
    .all()
    .map((row) => row.id);
  const summary = {
    sourceRows: 0,
    newRows: 0,
    changedRows: 0,
    prodOnlyRows: prodOnlyIds.length,
    ignoredLastUpdatedOnlyRows: 0,
    groups: {},
    prior: {},
    listingsByGroup: {},
    imagesByGroup: {},
    fields: {},
    patterns: [],
  };
  const rows = [];
  const patterns = new Map();
  const awards = new Map();
  const lookup = db.prepare("SELECT * FROM V2AhsCultivar WHERE id = ?");
  for (const next of db
    .prepare("SELECT * FROM src.cultivars ORDER BY id")
    .iterate()) {
    summary.sourceRows++;
    const { id, post_title: name } = next;
    const normalized = normalizeCultivarName(name);
    next.link_normalized_name = normalized;
    const old = lookup.get(id);
    const keys = COMPARABLE_COLUMNS.filter((k) => !old || old[k] !== next[k]);
    if (!keys.length) {
      if (old.last_updated !== next.last_updated)
        summary.ignoredLastUpdatedOnlyRows++;
      continue;
    }
    count(summary, old ? "changedRows" : "newRows");
    const before = {};
    const after = old ? {} : next;
    const categories = new Set();
    for (const key of keys) {
      if (key === "awards_json")
        categories.add(awardChanges(id, old, next, awards));
      if (!old) continue;
      before[key] = old[key];
      after[key] = next[key];
      if (key !== "awards_json") categories.add(classify(key, old, next));
      count(summary.fields, key);
      const pattern = JSON.stringify([key, old[key], next[key]]);
      patterns.set(pattern, (patterns.get(pattern) ?? 0) + 1);
    }
    const target = byName.get(normalized);
    const linked = byId.get(id);
    const referenceId = linked?.id ?? target?.id ?? null;
    const peers = names.get(normalized).filter((peer) => peer !== id);
    const exception = exceptions.find((rule) => rule.id === id);
    let group = old
      ? ["loss", "edit", "credit", "same-hybridizer", "addition", "label"].find(
          (k) => categories.has(k),
        )
      : "new";
    if (
      !normalized ||
      peers.length ||
      (target && target.id !== linked?.id) ||
      (old &&
        (!linked ||
          linked.normalizedName !== normalized ||
          "post_title" in after ||
          "link_normalized_name" in after)) ||
      exception?.status === "revisit"
    )
      group = "identity";
    if (exception?.status === "hold") group = "exception";
    const row = {
      id,
      name,
      isNew: !old,
      group,
      before,
      after,
      referenceId,
      listings: listings.get(referenceId) ?? 0,
      images: images.get(referenceId) ?? 0,
      ...(peers.length && { otherIncomingIds: peers }),
      ...(target && target.id !== linked?.id && { target }),
      ...(old &&
        "primary_hybridizer_name" in after && {
          displayCredit: [old, next].map(
            (v) =>
              v.primary_hybridizer_name ||
              v.hybridizer_code_legacy ||
              "unknown",
          ),
        }),
    };
    const evidence = [
      id,
      name,
      linked,
      target,
      peers,
      exception,
      COMPARABLE_COLUMNS.map((k) => [old?.[k], next[k]]),
    ];
    row.fingerprint = createHash("sha256")
      .update(JSON.stringify(evidence))
      .digest("hex");
    rows.push(row);
  }
  const awardTransfers = [...awards.values()].filter(
    (a) => a.added.length && a.removed.length,
  );
  const transfers = new Set(
    awardTransfers.flatMap((a) => [...a.added, ...a.removed]),
  );
  for (const row of rows) {
    if (transfers.has(row.id) && !["identity", "exception"].includes(row.group))
      row.group = "transfer";
    const prior = previousRows.get(row.id);
    row.prior = !prior
      ? "unseen"
      : prior.fingerprint !== row.fingerprint || prior.group !== row.group
        ? "changed"
        : held.has(row.id)
          ? "held"
          : "same";
    count(summary.groups, row.group);
    count(summary.prior, row.prior);
    count(summary.listingsByGroup, row.group, row.listings);
    count(summary.imagesByGroup, row.group, row.images);
  }
  summary.patterns = [...patterns]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([pattern, n]) => {
      const [field, before, after] = JSON.parse(pattern);
      return { field, before, after, count: n };
    });
  return { summary, rows, prodOnlyIds, awardTransfers, exceptions };
}
