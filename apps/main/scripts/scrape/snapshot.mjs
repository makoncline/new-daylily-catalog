import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { combinePages, pageSize, parsePage } from "./combine-pages-sqlite.mjs";

const origin = "https://daylilies.org";
const search = `${origin}/search/`;

async function request(url, body, validate) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
          ...(body && {
            Origin: origin,
            Referer: search,
            "X-Requested-With": "XMLHttpRequest",
          }),
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`AHS response ${response.status}`);
      return validate(await response.text());
    } catch (error) {
      if (attempt === 4) throw error;
      console.warn(`Retrying AHS request: ${error.message}`);
      await delay(2000 * attempt);
    }
  }
}

async function download(dir) {
  mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, "snapshot.json");
  const saved = existsSync(marker)
    ? JSON.parse(readFileSync(marker, "utf8"))
    : null;
  const fresh = "Start a new snapshot in an empty directory.";
  assert(
    saved ? Date.now() - saved.startedAt < 3600000 : !readdirSync(dir).length,
    fresh,
  );
  const nonce = await request(search, undefined, (html) => {
    const match =
      /var cultivar_search_ajax\s*=\s*\{[^}]*"nonce":"([^"]+)"/.exec(html);
    assert(match, "Missing cultivar search nonce");
    return match[1];
  });
  const getPage = async (page, total) => {
    const result = await request(
      `${origin}/wp-admin/admin-ajax.php`,
      new URLSearchParams({
        action: "cultivar_search",
        nonce,
        search_type: "advanced",
        page: String(page),
        per_page: String(pageSize),
      }),
      (raw) => ({ raw, ...parsePage(raw, page) }),
    );
    if (total !== undefined)
      assert.equal(result.total, total, `Source total_count changed. ${fresh}`);
    return result;
  };
  const first = await getPage(1);
  const digest = ({ rows }) =>
    createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const anchor = digest(first);
  if (saved) {
    assert(saved.anchor === anchor && saved.total === first.total, fresh);
  } else {
    writeFileSync(
      marker,
      JSON.stringify({ anchor, total: first.total, startedAt: Date.now() }),
      { flag: "wx" },
    );
  }
  const file = (page) => path.join(dir, `page_${page}.json`);
  function save(page, raw) {
    const temporary = `${file(page)}.tmp`;
    writeFileSync(temporary, raw);
    renameSync(temporary, file(page));
  }
  save(1, first.raw);
  const count = Math.ceil(first.total / pageSize);
  console.log(`Fetching ${count} pages with ${first.total} cultivars`);
  let next = 2;
  let nextRequestAt = Date.now() + 1000;
  async function worker() {
    while (next <= count) {
      const page = next++;
      if (saved && existsSync(file(page))) {
        try {
          parsePage(readFileSync(file(page), "utf8"), page, first.total);
          continue;
        } catch (error) {
          console.warn(`Replacing invalid saved page: ${error.message}`);
        }
      }
      const start = Math.max(Date.now(), nextRequestAt);
      nextRequestAt = start + 1000;
      await delay(start - Date.now());
      const result = await getPage(page, first.total);
      save(page, result.raw);
      console.log(`Saved page ${page}/${count}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(count - 1, 5) }, worker));
  assert.equal(
    digest(await getPage(1, first.total)),
    anchor,
    `First page changed. ${fresh}`,
  );
}

process.umask(0o077);
const {
  values: { dir, output, offline },
} = parseArgs({
  options: {
    dir: { type: "string" },
    output: { type: "string" },
    offline: { type: "boolean" },
  },
});
assert(
  dir && output,
  "Usage: snapshot.mjs --dir PAGES --output DATABASE [--offline]",
);
assert(!existsSync(output), `Output already exists: ${output}`);
if (!offline) await download(dir);
combinePages(dir, output);
