import assert from "node:assert/strict";
import { runApp } from "./remote.mjs";

// Sent to the running app so that only its replica owner performs the sync.
async function publishOrigin({ expectedCount, targets, samples }) {
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const { execFileSync } = require("node:child_process");
  const origin = "http://127.0.0.1:3000";
  async function api(path, options) {
    const response = await fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(240_000),
      ...options,
    });
    assert(response.ok, path + " returned " + response.status);
    return response.json();
  }
  const rebuild = () =>
    api("/api/internal/search-candidate", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.SEARCH_INDEX_CANDIDATE_TOKEN,
      },
    });
  // POST joins an existing build, which may have synced before the commit.
  const started = Date.now();
  if ((await api("/api/v1/status")).searchIndex.refreshing) await rebuild();
  const build = await rebuild();
  assert.equal(build.quickCheck, "ok");
  assert.equal(
    build.cultivars,
    expectedCount,
    "Unexpected cultivar count after replica sync",
  );
  assert(
    build.linkedListings > 0,
    "No grower listings in rebuilt search index",
  );

  const lock = "/data/search/public-parentage.sqlite.refresh.lock";
  const root = process.cwd().endsWith("/apps/main") ? "." : "apps/main";
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }), {
      flag: "wx",
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const age = Math.floor((Date.now() - fs.statSync(lock).mtimeMs) / 60000);
    throw new Error(
      "Parentage lock is " +
        age +
        " minutes old. Check the running build before retrying. " +
        lock,
    );
  }
  try {
    execFileSync(
      process.execPath,
      [root + "/scripts/build-public-parentage-index.mjs"],
      {
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
  } finally {
    fs.unlinkSync(lock);
  }

  const { ok, searchIndex, parentageIndex } = await api("/api/v1/status");
  assert(
    ok && searchIndex.status === "fresh" && parentageIndex.status === "fresh",
    "Indexes unavailable or stale",
  );
  assert(
    Date.parse(searchIndex.builtAt) >= started,
    "Search predates publication",
  );
  assert(
    Date.parse(parentageIndex.builtAt) >= Date.parse(searchIndex.builtAt),
    "Parentage predates search",
  );
  assert.equal(searchIndex.counts.cultivars, expectedCount);
  assert.equal(searchIndex.counts.linkedListings, build.linkedListings);
  assert(parentageIndex.counts.parentageNodes > 0, "No parentage nodes");

  const checks = targets.concat(samples);
  for (let i = 0; i < checks.length; i += 180) {
    const batch = checks.slice(i, i + 180);
    const { results } = await api("/api/v1/cultivars/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: batch.map((target) => target.name) }),
    });
    assert.equal(results.length, batch.length);
    batch.forEach(({ referenceId, name }, index) => {
      assert.equal(
        results[index].exactMatch?.cultivarReferenceId,
        referenceId,
        "Wrong match for " + name,
      );
    });
  }
  const { options } = await api("/api/v1/cultivars/facets?facet=flowerShow");
  assert(options.length, "Missing flower show facets");
  const { results } = await api(
    "/api/v1/cultivars/search?hasListings=true&listingLimit=1&limit=1",
  );
  assert(
    results[0]?.catalogListings[0]?.listingUrl,
    "Missing public grower listing",
  );

  const pages = [];
  for (const expected of targets.filter((t) => t.traits).concat(samples)) {
    const { name, referenceId } = expected;
    const term = encodeURIComponent(name);
    const query =
      "/api/v1/cultivars/search?q=" +
      term +
      "&cultivarName=" +
      term +
      "&limit=48&listingLimit=0";
    const data = await api(query);
    const row = data.results.find(
      (item) => item.cultivarReferenceId === referenceId,
    );
    assert(
      row?.name === name && row.canonicalUrl,
      "Missing search result for " + name,
    );
    if (expected.traits) {
      assert.equal(
        row.v2AhsCultivarId,
        expected.cultivarId,
        "Wrong registration for " + name,
      );
      assert.equal(
        row.source.updatedAt,
        expected.updatedAt,
        "Stale source for " + name,
      );
      for (const [key, value] of Object.entries(expected.traits))
        assert.deepEqual(
          row.traits[key],
          value,
          "Wrong " + key + " for " + name,
        );
      if ("assetId" in expected) {
        assert.equal(
          row.imageAsset?.id ?? null,
          expected.assetId,
          "Wrong image asset for " + name,
        );
        assert.equal(
          row.imageUrl,
          expected.imageUrl,
          "Wrong relink image for " + name,
        );
      } else if (!row.imageAsset) {
        assert.equal(
          row.imageUrl,
          expected.fallback,
          "Wrong source image for " + name,
        );
      }
    }
    if (row.traits.parentage)
      assert(row.parentageTree?.tree, "Missing parentage for " + name);
    const path = new URL(row.canonicalUrl).pathname;
    assert(path.startsWith("/cultivar/"));
    const page = await fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    assert(
      page.ok && (await page.text()).includes('id="cultivar-metadata"'),
      "Missing origin page " + path,
    );
    pages.push({
      path,
      query,
      referenceId,
      name,
      imageUrl: row.imageUrl,
      assetId: row.imageAsset?.id ?? null,
      cultivarId: row.v2AhsCultivarId,
      updatedAt: row.source.updatedAt,
      traits: row.traits,
    });
  }
  assert(pages.length, "No cultivar samples supplied");
  return { searchIndex, parentageIndex, matched: checks.length, pages };
}

export async function publish(input, run = runApp) {
  let result;
  try {
    result = await run(
      `console.log(JSON.stringify(await (${publishOrigin.toString()})(input)))`,
      input,
    );
  } catch (error) {
    throw new Error(
      "Data already committed. Check the origin and both index builds. Retry publication only. " +
        error.message,
      { cause: error },
    );
  }

  const { pages, ...report } = result;
  const base = "https://daylilycatalog.com";
  let images = 0;
  for (const sample of pages) {
    const { path, query, referenceId, name, traits, imageUrl } = sample;
    const hint =
      "Origin passed. Check the CDN cache for " +
      path +
      " and " +
      query +
      ". Do not reapply the database changes.";
    try {
      const response = await fetch(base + query, {
        signal: AbortSignal.timeout(20_000),
      });
      assert(response.ok, "Public search returned " + response.status);
      const data = await response.json();
      const row = data.results.find(
        (item) => item.cultivarReferenceId === referenceId,
      );
      assert.equal(row?.name, name);
      assert.equal(row.v2AhsCultivarId, sample.cultivarId);
      assert.equal(row.source.updatedAt, sample.updatedAt);
      assert.equal(row.imageAsset?.id ?? null, sample.assetId);
      assert.deepEqual(row.traits, traits);
      assert.equal(row.imageUrl, imageUrl);
      const page = await fetch(base + path, {
        signal: AbortSignal.timeout(20_000),
      });
      assert(
        page.ok && (await page.text()).includes('id="cultivar-metadata"'),
        "Missing cultivar page",
      );
      if (imageUrl) {
        const url = new URL(imageUrl);
        assert(
          url.protocol === "https:" &&
            [
              "media.daylilycatalog.com",
              "daylilies.org",
              "daylily-wordpress-dev.s3.us-east-2.amazonaws.com",
            ].includes(url.host),
          "Check unfamiliar image origin manually",
        );
        const image = await fetch(url, {
          redirect: "error",
          signal: AbortSignal.timeout(20_000),
        });
        await image.body?.cancel();
        assert(
          image.ok && image.headers.get("content-type")?.startsWith("image/"),
          "Image unavailable for " + name,
        );
        images++;
      }
    } catch (error) {
      throw new Error(hint + " " + error.message, { cause: error });
    }
  }
  return { ...report, pages: pages.map((item) => item.path), images };
}
