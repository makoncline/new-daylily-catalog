# Generated cultivar image catch-up

Use this after a verified [AHS refresh](../../../.codex/skills/ahs-refresh/SKILL.md)
or when listings link to cultivars without images. The worker prioritizes
linked references and then fills the unlinked backlog. Generation, R2 uploads,
production SQL, and deletion are separate operations. Check authorization for
each. Stop after assessment if the request is read-only.

## 1. Refresh the snapshot and reconcile the queue

Run from the repository root with the Node version in `.nvmrc` and the locked
pnpm dependencies. Use the machine with the existing worker data and a signed-in
Codex CLI with image generation access. Check `CODEX_AUTH_PATH` if the CLI
uses a different path from `~/.codex/auth.json`. Use absolute paths for
overrides. Keep the shell variables in the same session. Stop on errors.

```bash
REVIEW=scripts/image-processing/v2-ahs-image-review
BACKFILL=scripts/image-assets/backfill-generated-cultivar-images-to-r2.mjs
DATA="${V2_AHS_IMAGE_REVIEW_DATA_ROOT:-$HOME/daylily-catalog-image-processing}"
QUEUE="$DATA/v2-ahs-image-review/review.sqlite"
SNAPSHOT="$PWD/apps/main/prisma/local-prod-copy-daylily-catalog.db"
export V2_AHS_PROD_COPY_DB_PATH="$SNAPSHOT"
CI=false pnpm env:dev bash scripts/db-backup.sh
```

Follow the [linked worktree copy step](./db-backup-readme.md#linked-worktrees)
if needed. Confirm the backup succeeded and the snapshot is fresh. If the
queue is missing, check the data root before creating a new queue. On a
confirmed first run, initialize it with `pnpm main exec node "$REVIEW/sync.mjs"`.
Never sync during generation or before recovering interrupted jobs. Sync can
reset processing rows and rediscover old files.

Count the gaps by queue status. This checks URL presence. The worker tests
the actual downloads later. Run this query again after generation and import.

```bash
sqlite3 -bail -header :memory: <<SQL
ATTACH 'file:$SNAPSHOT?mode=ro' AS prod;
ATTACH 'file:$QUEUE?mode=rw' AS local;
PRAGMA query_only=ON;
SELECT status, count(*) AS jobs FROM local.v2_image_review_queue GROUP BY status;
SELECT coalesce(q.status, 'unqueued') AS queue_status, count(*) AS gaps,
       sum(EXISTS (SELECT 1 FROM prod.Listing l WHERE l.cultivarReferenceId=c.id)) AS linked
FROM prod.CultivarReference c
LEFT JOIN prod.V2AhsCultivar v ON v.id=c.v2AhsCultivarId
LEFT JOIN prod.AhsListing a ON a.id=c.ahsId
LEFT JOIN local.v2_image_review_queue q ON q.id=c.id
WHERE coalesce(nullif(v.image_url,''),nullif(a.ahsImageUrl,'')) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM prod.ImageAsset i WHERE i.cultivarReferenceId=c.id
                  AND i.kind='cultivar' AND i.status='ready')
GROUP BY coalesce(q.status, 'unqueued');
SQL
```

- Count `pending` and `unqueued` for normal generation. Check all pending
  IDs against the snapshot. The worker claims pending rows before it checks
  for new work and skips every ID with queue history during refill.
- `review` and `approved` already have output. Verify their files before upload.
  Inspect `lastError` on failed, rejected, or invalid rows. Retry a checked
  failed or rejected row with `pnpm images:generate --id "$ID"`.
- Investigate any `imported` gap, especially after a registration replacement
  kept its reference ID. Confirm the current registration, source and old
  asset status. The worker cannot infer this replacement. For a confirmed
  replacement or repaired invalid source, stop the worker, move obsolete
  cached originals and edits outside the scanned directories, then use the
  review server from step 3 to requeue only that ID. Set `ID` to the exact
  queue ID and confirm the original path belongs to this reference. Use the
  printed server port if it differs from 4310. The next run fetches the
  current source.

```bash
curl --fail --json "{\"id\":\"$ID\",\"status\":\"requeue\"}" http://127.0.0.1:4310/api/status
pnpm images:generate --id "$ID"
```

## 2. Generate a bounded batch

```bash
pnpm images:generate --limit 20
```

Use a positive attempt limit within the requested budget. This can include
unlinked work. For one specific job use `--id`. The defaults are GPT-6 Luna,
low reasoning effort and 33 concurrent jobs. The worker uses this prompt.

```text
generate an edited image (do not edit the original. do not reframe or crop original. do not use code execution to edit reference image). remove all text, zoom out slightly, improve quality, square aspect ratio.
```

Use `pnpm images:control status` while running and `pnpm images:control drain`
to finish active jobs and stop. Check the final queue counts and the
`codex-native-runs` log, including `recoveryFailed` and `recoveryPreserved`.
Repeat the gap check before increasing the limit or reporting completion.

The worker decodes cached and downloaded sources. Both dimensions must be
at least 32 pixels. It tries V2 first, then a distinct legacy AHS URL if
necessary. Invalid sources stay `source_invalid` across syncs. Temporary
outages produce `failed` rows that can be retried by ID.

On restart, the worker checks mapped outputs before starting new jobs.
Incomplete files retain their mapping until the worker timeout (15 minutes
by default). A corrupt, nearly uniform or undersized PNG (either dimension
below 256 pixels) fails validation. Valid non-square images can enter review.

## 3. Compare the flowers

```bash
pnpm main exec node "$REVIEW/server.mjs"
```

Open the printed root URL (`/`) to compare originals and edits side by side.
The `/gallery` page shows only edits. Sample across the batch and check
replacements. Compare flower color, markings, petal shape and flower count.
Reject or requeue failures before upload. Both `review` and `approved` are
eligible for upload. Stop the review server when finished.

## 4. Stage the upload

Use a private working directory outside Git. Preserve the snapshot as the
baseline. Never point queue sync or cleanup at the staging database.

```bash
RUN="$(mktemp -d "$DATA/cultivar-images.XXXXXXXX")"
sqlite3 -readonly "$SNAPSHOT" ".backup '$RUN/staging.db'"
LIMIT=50
DATABASE_URL="file:$RUN/staging.db" pnpm main exec node "$BACKFILL" --dry-run --limit "$LIMIT"
```

Set `LIMIT` to the intended positive batch size. The default is 50 and zero
also selects the default. Inspect candidate IDs, missing references and file
paths. The dry run does not read the PNGs. By default the script skips
**any** existing cultivar asset. If a replacement is missing, compare a
second dry run with `--retry-failed`. This includes all non-ready statuses,
including `superseded`. Review every additional ID. Use the same flags for
the approved upload. A ready asset always blocks a duplicate.

With upload approval and production R2 credentials available, run the
following against the **local staging file**. Never use `--allow-remote-db`.

```bash
DATABASE_URL="file:$RUN/staging.db" IMAGE_ASSET_BACKFILL_CONCURRENCY=1 \
  pnpm env:prod node "$BACKFILL" --limit "$LIMIT"
```

The script writes the original, display, thumb and blur objects before
creating a ready local row. Save the successful IDs. After a partial run,
keep the staging file and dry-run again against it. Check the remaining
IDs before resuming. A fresh staging file would lose the record of successes.

## 5. Review and import the exact delta

List new ready assets and compare them with the approved upload IDs.

```bash
sqlite3 -bail -readonly "$RUN/staging.db" <<SQL
ATTACH 'file:$SNAPSHOT?mode=ro' AS baseline;
SELECT i.id, i.cultivarReferenceId FROM main.ImageAsset i
WHERE i.kind='cultivar' AND i.status='ready'
  AND NOT EXISTS (SELECT 1 FROM baseline.ImageAsset b WHERE b.id=i.id)
ORDER BY i.cultivarReferenceId;
SQL
```

Export only these rows as SQL with explicit column names and original IDs,
keys, URLs and timestamps. Guard each insert against a missing reference or
an existing ready cultivar image. Preserve superseded rows. Rehearse the
SQL on a separate copy of the baseline. Check the exact ID pairs, one ready
asset per affected reference, and `PRAGMA foreign_key_check`.

Show the delta and obtain explicit approval before applying the reviewed
SQL to production Turso (`daylily-catalog`). Verify the same ID pairs and
counts in production. Check sample public images. Keep staging and the
reviewed SQL private until verification succeeds.

## 6. Sync and clean up

Stop the worker. Refresh the snapshot from verified production as in step 1,
including the worktree copy if needed. Sync, repeat the gap check and inspect
the cleanup dry run.

```bash
pnpm main exec node "$REVIEW/sync.mjs"
pnpm main exec node "$REVIEW/cleanup-imported-artifacts.mjs"
```

For deletion, append `--apply` only after checking the scope. To remove
downloaded originals too, add `--include-originals` to both the dry run and
the approved deletion. Cleanup requires an imported queue row and a ready
asset in the refreshed snapshot. It removes edited files, old candidates
and uniquely mapped worker PNGs and session logs. It keeps the queue,
unmapped sessions and custom Codex homes. Check the deletion manifest
and rerun the same dry run to verify the result. The private staging copy
contains production data. Remove it after verified import and approved cleanup.
