---
name: ahs-refresh
description: Check daylilies.org for new or changed cultivars, review AHS data, rehearse or recover a selected refresh, and apply to Turso only with explicit production approval.
---

# AHS refresh

Run from the repository root with Node 24.22.3 and pnpm. Use a new run name
(letters, digits, underscores and hyphens). Keep the private run directory
under `apps/main/local/ahs/NAME` out of Git. It contains member data.
Use only one operator per run. Run `pnpm ahs:review --help` for a command
summary. In a new checkout, first run `pnpm install --frozen-lockfile`.
To test offline, install Bash, gzip and sqlite3. No credentials or production copy are needed. Run
`pnpm main exec vitest run tests/ahs-refresh.integration.test.ts tests/ahs-review.test.ts tests/ahs-publish.test.ts`.

## 1. Discover

For a local review, use the existing local production copy. For a fresh
production comparison, use `--live` only with permission to read production.
Use an authenticated Turso CLI on the operator machine with access to
`daylily-catalog`. The CLI reads the database URL and runs
`turso db shell daylily-catalog .dump`. This step needs Bash, gzip and sqlite3.
It restores and checks a private copy before requesting any AHS pages.
If backup fails, fix access and retry the same command. Review requires no
SSH connection and leaves the shared local copy unchanged.

```sh
pnpm ahs:review --run NAME
pnpm ahs:review --run NAME --live
```

Pick one command. The local default reads
`apps/main/prisma/local-prod-copy-daylily-catalog.db`. Use `--baseline PATH`
for another SQLite copy. If production is the goal, start with an authorized
`--live` review. This still requires separate approval before writing.
Previous reports are private to each checkout. List `apps/main/local/ahs/`
and add `--previous PREVIOUS_NAME` only if the earlier report is available. For an offline replay
use `--pages PATH_TO_SAVED_PAGES --baseline PATH_TO_SQLITE` instead of
`--live`. Only a run started with `--live` can go to production.

AHS timestamps can miss award and photo changes. Fetch all 500-row pages.
Rerun the same command after an interrupted fetch. It reuses validated
pages for up to one hour if the first page and count still match. Use a
fresh run if those checks fail, if IDs repeat or if page boundaries move.
Review source format changes before updating the field contract. A stable
total cannot rule out all mid-scrape edits.

Read `summary.json` for change groups, common before/after pairs, listings
and image counts, previous holds, exceptions, missing IDs and award moves.
Inspect `report.json` for details, for example with
`jq '.rows[] | select(.group=="identity")' report.json` in the run directory.
Check affected grower listings first. Check repeated replacements as a
group. Sample the actual records and test any changed vocabulary against
app filters. For flower show discrepancies prefer the AHS search result and
check the rendered registration. Check credits, lost values, trait reversals,
photo reductions and paired awards. Preserve records missing from one snapshot.

Check `apps/main/scripts/ahs/exceptions.json` when a previous decision
reopens. Skip the empty Pink Sparkles 104523. Use Waldrop 105351. Preserve
Pink Kiss 33878 separately from Cinnamon Circle 16345. Keep the original
For All the Children reference cr-v2-ahs-104067 linked to 104648, preserve
the old registration and verify the corrected image. Reconsider decisions
when the evidence changes.

## 2. Select and rehearse

Edit only `selection.json` in the run directory. Keep its report hash.
Enter a reason. List approved groups in `groups`, individual IDs in
`include`, and exclusions from groups in `hold`. IDs are strings. Everything
else stays unchanged. If there are no changes, report that result and stop.
For example, to select only reviewed clean new registrations, set
`"groups": ["new"]` and give the reason. Link candidates and collisions
still require individual review. Inspect labels, additions and new entries before
selecting them. Never assume a group is safe by its name alone.

- Select identity, exception and transfer records individually. Check
  new names against each other and existing references. Check the hybridizer,
  seedling and registration year before linking an old reference.
- Add a normalized rename ID to `renames` only after reviewing the old URL
  and planning redirects if needed. The public page key changes.
- For a reviewed identity replacement, set `relinks[NEW_ID]` to the object
  `{"referenceId":"EXISTING_REF","from":"OLD_ID","supersede":["OLD_IMAGE_ID"]}`.
  List all ready cultivar image IDs. Use an empty array if there are none.
- Apply both sides of award transfers together or hold both. To keep an
  unrelated new award while holding the transferred award, use for example
  `"omitAwards":{"61564":[{"name":"DCS","year":"2023"}]}`.

```sh
pnpm ahs:rehearse --run NAME
```

Check the counts, selected values, SQL in `forward.json` and `reverse.json`,
and the local result in `approved.sqlite`. Rehearsal verifies every changed
value, the held records, references, image and listing associations, integrity
and foreign keys. It rehearses the inverse on the same disposable copy.
Save both digests from the output. Give the user the proposed changes,
exceptions, remaining risks and rehearsal results. Stop before production
unless the user explicitly approves this production operation.

## 3. Apply and verify

Keep the Turso CLI signed in. Set `DAYLILY_VPS_SSH_HOST` to the SSH
destination of the production Daylily VPS. It needs non-interactive Docker
Compose access in `/srv/stacks/daylilycatalog`. SSH checks the origin and
publishes indexes. The operator machine sends the transaction directly to
Turso with `TURSO_DATABASE_AUTH_TOKEN`. Use the existing production
credential only for the approved write. On the Mac, use the
[Daylily production environment](../../../apps/main/docs/deploy-vps.md#production-values-and-updates).

```sh
op run --environment kbms3dbpzhwvwiicxcnuh64uoa -- pnpm ahs:apply --run NAME --production --approve APPROVAL_DIGEST
```

The command checks the app database host against the rehearsal and restores
a fresh backup before writing. It verifies the baseline, checks old
values and associations in one write transaction,
then reads back a fresh dump. Large payloads above the 24 MiB operator limit
need separate reviewed runs. Keep related changes together. This is a local
precaution to limit writer contention. Never fall back to chunked shell SQL.

After commit, the app syncs the replica and rebuilds search, then parentage.
The command requests another sync if a build was already running. It checks
sampled updates, identity changes and restored data against the rehearsal
before comparing the origin with the public site. Check the receipt for
fresh indexes, exact new matches, pages, grower listings, facets and images.
Check exceptional records manually. Report any incomplete checks. Run the separate
[image catch-up](../../../apps/main/docs/generated-cultivar-image-catchup.md)
after the data is verified. Do not import a full snapshot to stage. Publish
and sync the realistic seed separately if requested.

## Failure and recovery

- Before commit, failure rolls back the transaction. A lost connection can
  leave the result unknown. Keep all files. Never blindly replay a write
  or remove a started marker. Compare a fresh dump against the rehearsal.
- For an uncertain commit or failed publication, repeat the approved command
  with `--publish-only`. The retry needs the Turso CLI and SSH host only.
  It checks the full result before rebuilding indexes
  and does not rerun SQL. If the result differs, stop and investigate.
  Check the previous validated index and any active build before retrying.
  Compare origin and public responses. If only the CDN is stale, purge only
  affected URLs when authorized. See [search operations](../../../apps/main/docs/search-candidate-rollout.md).
- For bad data, review the inverse and get separate explicit recovery approval.
  Use the same production credential wrapper with
  `pnpm ahs:apply --run NAME --production --undo --approve RECOVERY_DIGEST`.
  This reverses only this run. It refuses drift, including new listing or
  image associations on changed references. If blocked, prepare and rehearse
  a narrower correction to preserve later work. Verify public results again.
  For a publication retry retain `--undo` and add `--publish-only`.
- Keep the pre-write compressed dump, plan, commands, decisions and receipts
  in private storage through the recovery window. Remove redundant local
  copies. Never restore an entire production database over later member
  edits as a routine rollback. See [backup recovery](../../../apps/main/docs/db-backup-readme.md).
