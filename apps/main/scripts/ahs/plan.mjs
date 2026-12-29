import assert from "node:assert/strict";
import { z } from "zod";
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
  const names = new Set(),
    touchedRefs = new Set(),
    targets = [],
    samples = [];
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
        for (const asset of assets)
          changes.ImageAsset.push([
            asset,
            { ...asset, status: "superseded", updatedAt: now },
          ]);
      } else assert(!relinks[id], "Unexpected relink " + id);
      changes.CultivarReference.push([
        ref ?? null,
        { ...reference, v2AhsCultivarId: id, updatedAt: timestamp },
      ]);
    } else {
      assert(
        current &&
          current.normalizedName === old.link_normalized_name &&
          (!ref || ref.id === current.id) &&
          !relinks[id],
        "Review existing reference " + id,
      );
      if (rename)
        changes.CultivarReference.push([
          current,
          { ...current, normalizedName: name, updatedAt: timestamp },
        ]);
    }
    assert(
      !touchedRefs.has(reference.id),
      "Two changes to one reference " + reference.id,
    );
    touchedRefs.add(reference.id);
    changes.V2AhsCultivar.push([old, next]);
    const target = { name: next.post_title, referenceId: reference.id };
    if (relinks[id] || rename) targets.unshift(target);
    else if (isNew) targets.push(target);
    else if (samples.length < 4) samples.push(target);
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
  const count = db
    .prepare(
      "select count(*) n from CultivarReference where v2AhsCultivarId is not null",
    )
    .get().n;
  const expectedCount =
    count +
    changes.CultivarReference.filter(([old]) => !old?.v2AhsCultivarId).length;
  const controls = db
    .prepare(
      "select v.post_title as name,c.id as referenceId from CultivarReference c join V2AhsCultivar v on v.id=c.v2AhsCultivarId join Listing l on l.cultivarReferenceId=c.id where v.post_title is not null group by c.id order by c.id limit 12",
    )
    .all()
    .filter((x) => !touchedRefs.has(x.referenceId))
    .slice(0, 2);
  const priorTargets = changes.CultivarReference.flatMap(([old]) =>
    old?.v2AhsCultivarId
      ? [
          {
            referenceId: old.id,
            name: read.get(old.v2AhsCultivarId).post_title,
          },
        ]
      : [],
  );
  return {
    changes,
    held: report.rows.filter((r) => !selected.has(r.id)).map((r) => r.id),
    forward: { expectedCount, targets, samples: [...controls, ...samples] },
    reverse: { expectedCount: count, targets: priorTargets, samples: controls },
  };
}
