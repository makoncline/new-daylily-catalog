// @vitest-environment node

import { DatabaseSync } from "node:sqlite";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { describe, expect, it } from "vitest";
import { withTempAppDb } from "@/lib/test-utils/app-test-db";

process.env.SKIP_ENV_VALIDATION = "1";
process.env.DATABASE_URL ??= "file:./tests/.tmp/member-read-bounds.sqlite";

function queryClient() {
  const database = new PrismaClient({
    adapter: new PrismaBetterSqlite3(
      { url: process.env.DATABASE_URL! },
      { timestampFormat: "unixepoch-ms" },
    ),
    log: [{ level: "query", emit: "event" }],
  });
  const events: Prisma.QueryEvent[] = [];
  database.$on("query", (event) => events.push(event));
  return { database, events };
}

async function explain(database: PrismaClient, event: Prisma.QueryEvent) {
  const params: unknown[] = JSON.parse(event.params);
  const plan = await database.$queryRawUnsafe<Array<{ detail: string }>>(
    `EXPLAIN QUERY PLAN ${event.query}`,
    ...params,
  );
  return plan.map((step) => step.detail).join(" ");
}

describe("member read bounds", () => {
  it("keeps a full named import within the production SQLite expression limit", async () => {
    await withTempAppDb(async ({ user }) => {
      const { createCaller } = await import("@/server/api/root");
      const { database, events } = queryClient();
      const options = { readOnly: true, limits: { exprDepth: 100 } };
      const sqlite = new DatabaseSync(
        process.env.DATABASE_URL!.replace(/^file:/, ""),
        options,
      );
      try {
        const member = await database.user.findUniqueOrThrow({
          where: { id: user.id },
        });
        const caller = createCaller({
          db: database,
          headers: new Headers({ "x-dashboard-member-id": user.id }),
          _authUser: { ...member, clerk: null },
          _confirmedActiveMembership: true,
        });
        const input = {
          list: { key: "full-batch", title: "Spring" },
          rows: Array.from({ length: 100 }, (_, i) => ({
            importKey: `spring:${i}`,
            title: `Bloom ${i}`,
            cultivarReferenceId: null,
            description: null,
            privateNote: null,
            price: null,
          })),
        };
        const first = await caller.dashboardV2.listing.importRows(input);
        const retry = await caller.dashboardV2.listing.importRows(input);
        expect(first.createdCount).toBe(100);
        expect(retry).toMatchObject({
          listId: first.listId,
          createdCount: 0,
          existingCount: 100,
        });
        expect(
          await database.listing.count({
            where: { lists: { some: { id: first.listId! } } },
          }),
        ).toBe(100);
        expect(events.length).toBeGreaterThan(0);
        for (const { query } of events) {
          expect(
            () => sqlite.prepare(query),
            query.slice(0, 160),
          ).not.toThrow();
        }
      } finally {
        sqlite.close();
        await database.$disconnect();
      }
    });
  });

  it("updates a large selection in one statement and rejects mixed owners", async () => {
    await withTempAppDb(async ({ user }) => {
      const { createCaller } = await import("@/server/api/root");
      const { database, events } = queryClient();
      try {
        const member = await database.user.findUniqueOrThrow({
          where: { id: user.id },
        });
        const { listing } = createCaller({
          db: database,
          headers: new Headers({ "x-dashboard-member-id": user.id }),
          _authUser: { ...member, clerk: null },
        }).dashboardV2;
        const other = await database.user.create({ data: {} });
        const updatedAt = new Date();
        const rows = Array.from({ length: 1001 }, (_, i) => ({
          id: `bulk-${i}`,
          expectedUpdatedAt: updatedAt.getTime(),
        }));
        await database.listing.createMany({
          data: rows.map(({ id }, index) => ({
            id,
            title: id,
            slug: id,
            updatedAt,
            userId: index === 1000 ? other.id : user.id,
          })),
        });
        await expect(
          listing.setVisibility({ rows, status: "HIDDEN" }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(
          await database.listing.count({ where: { status: "HIDDEN" } }),
        ).toBe(0);

        const owned = rows.slice(0, 1000);
        await expect(
          listing.setVisibility({
            rows: [owned[0]!, owned[0]!],
            status: "HIDDEN",
          }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        events.length = 0;
        const saved = await listing.setVisibility({
          rows: owned,
          status: "HIDDEN",
        });
        const writes = events.filter(({ query }) => /^\s*UPDATE/i.test(query));
        expect(writes).toHaveLength(1);
        const plan = await explain(database, writes[0]!);
        expect(plan).toContain("Listing_userId_id_idx (userId=? AND id=?)");
        expect(plan).not.toContain("SCAN Listing");
        await expect(
          listing.setVisibility({ rows: owned, status: "HIDDEN" }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        events.length = 0;
        const unchanged = await listing.setVisibility({
          rows: owned.map(({ id }) => ({
            id,
            expectedUpdatedAt: saved.updatedAt.getTime(),
          })),
          status: "HIDDEN",
        });
        expect(unchanged.changedIds).toEqual([]);
        expect(events.some(({ query }) => /^\s*UPDATE/i.test(query))).toBe(
          false,
        );
        expect(
          await database.listing.count({
            where: { userId: user.id, status: "HIDDEN" },
          }),
        ).toBe(1000);
      } finally {
        await database.$disconnect();
      }
    });
  });

  it("caps exact cultivar candidates and pages past empty windows without foreign rows", async () => {
    await withTempAppDb(async ({ user }) => {
      const { database, events } = queryClient();
      try {
        const { searchOwnedMemberListings } = await import(
          "@/server/services/member-listing-search"
        );
        const foreign = await database.user.create({ data: {} });
        const cultivar = await database.cultivarReference.create({ data: {} });
        await database.listing.createMany({
          data: Array.from({ length: 450 }, (_, index) => ({
            id: `owned-${String(index).padStart(3, "0")}`,
            userId: user.id,
            slug: `bloom-${index}`,
            title: `Bloom ${index}`,
            cultivarReferenceId: [300, 400].includes(index)
              ? cultivar.id
              : null,
          })),
        });
        await database.listing.createMany({
          data: Array.from({ length: 450 }, (_, index) => ({
            id: `foreign-${index}`,
            userId: foreign.id,
            slug: `foreign-${index}`,
            title: "Foreign bloom",
            cultivarReferenceId: cultivar.id,
          })),
        });

        events.length = 0;
        const missing = await searchOwnedMemberListings({
          database,
          userId: user.id,
          input: { cultivarReferenceId: "absent-cultivar", limit: 1 },
        });
        expect(missing).toEqual({ items: [], nextCursor: "i:owned-199" });
        const reads = events.filter((event) =>
          event.query.startsWith("SELECT"),
        );
        expect(reads).toHaveLength(2);
        expect(
          (JSON.parse(reads[0]!.params) as unknown[]).map(String),
        ).toContain("201");
        expect(await explain(database, reads[0]!)).toContain(
          "Listing_userId_id_idx (userId=? AND id>?)",
        );
        expect(await explain(database, reads[1]!)).toContain(
          "sqlite_autoindex_Listing_1 (id=?)",
        );

        const ids: string[] = [];
        let cursor: string | undefined;
        let pages = 0;
        do {
          const page = await searchOwnedMemberListings({
            database,
            userId: user.id,
            input: { cultivarReferenceId: cultivar.id, cursor, limit: 1 },
          });
          ids.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor ?? undefined;
          expect(++pages).toBeLessThanOrEqual(3);
        } while (cursor);
        expect(pages).toBe(3);
        expect(ids).toEqual(["owned-300", "owned-400"]);
      } finally {
        await database.$disconnect();
      }
    });
  }, 30_000);

  it("seeks the owner and ID for first and later list pages without sorting", async () => {
    await withTempAppDb(async ({ user }) => {
      const { database, events } = queryClient();
      try {
        const { pageOwnedMemberLists } = await import(
          "@/server/services/member-list-read"
        );
        const foreign = await database.user.create({ data: {} });
        await database.list.createMany({
          data: [user.id, foreign.id].flatMap((userId, ownerIndex) =>
            Array.from({ length: 500 }, (_, index) => ({
              id: `${ownerIndex ? "foreign" : "owned"}-${String(index).padStart(3, "0")}`,
              userId,
              title: `List ${index}`,
            })),
          ),
        });

        for (const cursor of [undefined, "owned-024"]) {
          events.length = 0;
          const page = await pageOwnedMemberLists({
            database,
            userId: user.id,
            cursor,
            limit: 25,
          });
          expect(page.items).toHaveLength(25);
          expect(page.items[0]?.id).toBe(cursor ? "owned-025" : "owned-000");
          expect(page.nextCursor).toBe(cursor ? "owned-049" : "owned-024");
          expect(events).toHaveLength(1);
          const plan = await explain(database, events[0]!);
          expect(plan).toContain("List_userId_id_idx (userId=? AND id>?)");
          expect(plan).not.toContain("TEMP B-TREE");
          expect(plan).not.toContain("SCAN");
        }
      } finally {
        await database.$disconnect();
      }
    });
  }, 30_000);
});
