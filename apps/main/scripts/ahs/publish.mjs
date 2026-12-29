import assert from "node:assert/strict";
import { runApp } from "./remote.mjs";

// Sent to the running app so that only its replica owner performs the sync.
async function publishOrigin({ expectedCount, targets, samples, committedAt }) {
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
  const build = await api("/api/internal/search-candidate", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.SEARCH_INDEX_CANDIDATE_TOKEN,
    },
  });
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
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }), { flag: "wx" });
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
    Date.parse(searchIndex.builtAt) >= Date.parse(committedAt),
    "Search predates import",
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
  for (const { name, referenceId } of targets
    .slice(0, 2)
    .concat(samples.slice(0, 5))) {
    const query =
      "/api/v1/cultivars/search?cultivarName=" +
      encodeURIComponent(name) +
      "&limit=48&listingLimit=0";
    const data = await api(query);
    const row = data.results.find(
      (item) => item.cultivarReferenceId === referenceId,
    );
    assert(
      row?.name === name && row.canonicalUrl,
      "Missing search result for " + name,
    );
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
  for (const { path, query, referenceId, name, traits, imageUrl } of pages) {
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
