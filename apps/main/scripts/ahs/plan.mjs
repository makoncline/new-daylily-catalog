import assert from "node:assert/strict";
import { z } from "zod";
import { indexedCountSql } from "./sql.mjs";
import { COMPARABLE_COLUMNS, normalizeCultivarName } from "./columns.mjs";

const ids = z.array(z.string().min(1)).default([]);
const choices = z
  .object({
    report: z.string(),
    reason: z.string().trim().min(1),
    groups: ids,
    include: ids,
    hold: ids,
    renames: ids,
    relinks: z
      .record(
        z.string(),
        z
          .object({
            referenceId: z.string(),
            from: z.string(),
            supersede: ids,
          })
          .strict(),
      )
      .default({}),
    omitAwards: z
      .record(
        z.string(),
        z.array(z.object({ name: z.string(), year: z.string() })),
      )
      .default({}),
  })
  .strict();

export function prepare(db, report, selection) {
  const { groups, include, hold, renames, relinks, omitAwards } =
    choices.parse(selection);
  const allowed = new Set(report.rows.map((r) => r.group));
  for (const group of groups)
    assert(
      allowed.has(group) &&
        !["identity", "exception", "transfer"].includes(group),
      "Unknown or individual-review group: " + group,
    );
  const chosen = report.rows.filter(
    (r) =>
      (groups.includes(r.group) || include.includes(r.id)) &&
      !hold.includes(r.id),
  );
  const selected = new Set(chosen.map((r) => r.id));
  assert(selected.size > 0, "No records selected");
  for (const id of [
    ...include,
    ...renames,
    ...Object.keys(relinks),
    ...Object.keys(omitAwards),
  ])
    assert(selected.has(id), "Missing or held selection " + id);
  const known = new Set(report.rows.map((r) => r.id));
  for (const id of hold) assert(known.has(id), "Unknown hold " + id);
  const changes = { V2AhsCultivar: [], CultivarReference: [], ImageAsset: [] };
  const now = Date.now(),
    timestamp = new Date(now).toISOString().slice(0, 19).replace("T", " ");
  const read = db.prepare("select * from V2AhsCultivar where id=?");
  const source = db.prepare("select * from src.cultivars where id=?");
  const linked = db.prepare(
    "select * from CultivarReference where v2AhsCultivarId=?",
  );
  const byName = db.prepare(
    "select * from CultivarReference where normalizedName=?",
  );
  const ready = db.prepare(
    "select * from ImageAsset where cultivarReferenceId=? and kind='cultivar' and status='ready' order by id",
  );
  // Search exposes the greater of the two SQLite timestamps, cast to text.
  const sourceDate = db.prepare(
    "select cast(max(coalesce(?, '1970-01-01'), coalesce(?, '1970-01-01')) as text) as value",
  );
  const sqliteDate = (value) =>
    Number.isInteger(value) ? BigInt(value) : value;
  function sample(reference, cultivar, relinkAssets) {
    const text = (value) => value?.trim() || null;
    const target = {
      referenceId: reference.id,
      name: cultivar.post_title.trim(),
      cultivarId: cultivar.id,
      updatedAt: sourceDate.get(
        sqliteDate(reference.updatedAt),
        sqliteDate(cultivar.updatedAt),
      ).value,
      fallback: text(cultivar.image_url),
      traits: {
        color: text(cultivar.color),
        parentage: text(cultivar.parentage),
        flowerShow: text(cultivar.flower_show),
        hybridizer:
          text(cultivar.primary_hybridizer_name) ||
          text(cultivar.hybridizer_code_legacy),
        bloomSizeIn: cultivar.bloom_size_in,
        scapeHeightIn: cultivar.scape_height_in,
        budCount: cultivar.bud_count,
        ploidy: text(cultivar.ploidy_names),
        awards: JSON.parse(cultivar.awards_json ?? "[]")
          .filter((a) => a.name)
          .map(({ name, year, award_url }) => ({
            name,
            year: year == null ? null : String(year) || null,
            url: award_url || null,
          })),
      },
    };
    if (relinkAssets) {
      const first = relinkAssets.length
        ? db
            .prepare(
              `SELECT * FROM ImageAsset WHERE cultivarReferenceId=? AND kind='cultivar' AND status='ready' ORDER BY "order", createdAt LIMIT 1`,
            )
            .get(reference.id)
        : null;
      const image = text(first?.displayUrl) || text(first?.originalUrl);
      target.assetId = image ? first.id : null;
      target.imageUrl = image || target.fallback;
    }
    return target;
  }
  const names = new Set(),
    touchedRefs = new Set(),
    targets = [],
    samples = [],
    priorSamples = [],
    priorTargets = [];
  const awardSets = new Map();
  for (const { id, isNew, group } of chosen) {
    assert(group !== "exception" || relinks[id], "Standing hold on " + id);
    const old = read.get(id) ?? null;
    const raw = source.get(id);
    assert(raw && isNew === !old, "Baseline changed: " + id);
    const name = normalizeCultivarName(raw.post_title);
    assert(name && !names.has(name), "Empty or duplicate selected name: " + id);
    names.add(name);
    raw.link_normalized_name = name;
    const next = {
      id,
      createdAt: old?.createdAt ?? timestamp,
      updatedAt: timestamp,
      last_updated: raw.last_updated,
    };
    for (const key of COMPARABLE_COLUMNS) next[key] = raw[key];
    if (omitAwards[id]) {
      const awards = JSON.parse(raw.awards_json);
      for (const { name, year } of omitAwards[id]) {
        assert(
          !JSON.parse(old?.awards_json ?? "[]").some(
            (a) => a.name === name && String(a.year) === year,
          ),
          "Cannot omit existing award on " + id,
        );
        const index = awards.findIndex(
          (a) => a.name === name && String(a.year) === year,
        );
        assert(index >= 0, "Missing award on " + id);
        awards.splice(index, 1);
      }
      next.awards_json = JSON.stringify(awards);
    }
    awardSets.set(id, JSON.parse(next.awards_json ?? "[]"));
    const ref = byName.get(name),
      current = linked.get(id);
    const rename = old && old.link_normalized_name !== name;
    assert.equal(
      renames.includes(id),
      !!rename,
      "Explicit rename required or unexpected: " + id,
    );
    let reference = current;
    if (isNew) {
      assert(!current, "Already linked: " + id);
      reference = ref ?? {
        id: "cr-v2-ahs-" + id,
        ahsId: null,
        createdAt: timestamp,
        normalizedName: name,
      };
      if (ref?.v2AhsCultivarId) {
        const link = relinks[id];
        assert(
          link &&
            link.referenceId === ref.id &&
            link.from === ref.v2AhsCultivarId &&
            !selected.has(link.from),
          "Unexpected identity collision: " + id,
        );
        const assets = ready.all(ref.id);
        assert.deepEqual(
          assets.map((a) => a.id),
          [...link.supersede].sort(),
          "Review existing image IDs for " + id,
        );
        priorTargets.push(sample(ref, read.get(ref.v2AhsCultivarId), assets));
        for (const asset of assets)
          changes.ImageAsset.push([
            asset,
            { ...asset, status: "superseded", updatedAt: now },
          ]);
      } else assert(!relinks[id], "Unexpected relink " + id);
      reference = { ...reference, v2AhsCultivarId: id, updatedAt: timestamp };
      changes.CultivarReference.push([ref ?? null, reference]);
    } else {
      assert(
        current &&
          current.normalizedName === old.link_normalized_name &&
          (!ref || ref.id === current.id) &&
          !relinks[id],
        "Review existing reference " + id,
      );
      if (rename) {
        priorTargets.push(sample(current, old));
        reference = { ...current, normalizedName: name, updatedAt: timestamp };
        changes.CultivarReference.push([current, reference]);
      }
    }
    assert(
      !touchedRefs.has(reference.id),
      "Two changes to one reference " + reference.id,
    );
    touchedRefs.add(reference.id);
    changes.V2AhsCultivar.push([old, next]);
    if (isNew || rename) {
      targets.push(
        relinks[id] || rename || targets.length < 2
          ? sample(reference, next, relinks[id] ? [] : undefined)
          : { name: next.post_title.trim(), referenceId: reference.id },
      );
    } else if (samples.length < 4) {
      samples.push(sample(reference, next));
      priorSamples.push(sample(reference, old));
    }
  }
  for (const { name, year, removed, added } of report.awardTransfers) {
    const moved = [...removed, ...added].map((id) => {
      if (!selected.has(id)) return false;
      const present = awardSets
        .get(id)
        .some((a) => a.name === name && String(a.year) === String(year));
      return removed.includes(id) ? !present : present;
    });
    assert(
      moved.every(Boolean) || !moved.some(Boolean),
      "Partial award transfer: " + name + " " + year,
    );
  }
  const count = db.prepare(indexedCountSql).get().n;
  const expectedCount =
    count +
    changes.CultivarReference.filter(([old]) => !old?.v2AhsCultivarId).length;
  const controls = db
    .prepare(
      "select trim(v.post_title) as name,c.id as referenceId from CultivarReference c join V2AhsCultivar v on v.id=c.v2AhsCultivarId join Listing l on l.cultivarReferenceId=c.id where c.normalizedName is not null and trim(v.post_title) <> '' group by c.id order by c.id limit 12",
    )
    .all()
    .filter((x) => !touchedRefs.has(x.referenceId))
    .slice(0, 2);
  return {
    changes,
    held: report.rows.filter((r) => !selected.has(r.id)).map((r) => r.id),
    forward: { expectedCount, targets, samples: [...controls, ...samples] },
    reverse: {
      expectedCount: count,
      targets: priorTargets,
      samples: [...controls, ...priorSamples],
    },
  };
}
