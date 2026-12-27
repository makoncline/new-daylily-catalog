// @vitest-environment node

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TRPCInternalContext } from "@/server/api/trpc";
import { APP_CONFIG } from "@/config/constants";
import { withTempAppDb } from "@/lib/test-utils/app-test-db";

process.env.SKIP_ENV_VALIDATION = "1";
process.env.DATABASE_URL ??=
  "file:./tests/.tmp/dashboard-db-listing-entitlements.sqlite";

const getStripeSubscriptionResult = vi.hoisted(() => vi.fn());
const getStripeSubscription = vi.hoisted(() => vi.fn());

vi.mock("@/server/stripe/sync-subscription", () => ({
  getStripeSubscription,
  getStripeSubscriptionResult,
}));

async function createAuthedCaller(userId: string) {
  const { db } = await import("@/server/db");
  const { createCaller } = await import("@/server/api/root");
  const caller = createCaller(async () => {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    return {
      db,
      headers: new Headers({ "x-dashboard-member-id": user.id }),
      _authUser: user as unknown as TRPCInternalContext["_authUser"],
    } satisfies TRPCInternalContext;
  });

  return { caller, db } satisfies {
    caller: ReturnType<typeof createCaller>;
    db: TRPCInternalContext["db"];
  };
}

async function seedFreeTierLimit(
  db: TRPCInternalContext["db"],
  userId: string,
  count: number = APP_CONFIG.LISTING.FREE_TIER_MAX_LISTINGS,
) {
  await db.listing.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      userId,
      title: `Listing ${index + 1}`,
      slug: `listing-${index + 1}`,
    })),
  });
}

describe("dashboard listing creation entitlements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("checks the public garden and visible rows for just this grower and import before sharing", async () => {
    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const other = await db.user.create({
        data: { clerkUserId: "another-member" },
      });
      const projectId = "sale_jan";
      const link = () =>
        caller.dashboardV2.listing.publicCatalogLink({ projectId });
      const row = {
        title: "Morning Mist",
        slug: "morning-mist",
        importKey: projectId + ":1",
        price: 15,
      };
      await db.listing.createMany({
        data: [
          { ...row, userId: other.id },
          { ...row, userId: user.id, status: "HIDDEN" },
          {
            ...row,
            userId: user.id,
            slug: "another-mist",
            importKey: "saleXjan:1",
          },
        ],
      });
      expect(await link()).toEqual({ userId: user.id, catalog: null });
      const where = { userId: user.id };
      await db.userProfile.create({
        data: { ...where, slug: "cedar-hill", title: "Cedar Hill Daylilies" },
      });
      const first = await db.listing.create({
        data: {
          ...row,
          ...where,
          slug: "new-bloom",
          privateNote: "Bed 17",
          importKey: projectId + ":2",
        },
      });
      const saved = await link();
      expect(saved).toEqual({
        userId: user.id,
        catalog: {
          name: "Cedar Hill Daylilies",
          path: expect.stringMatching(/^\/cedar-hill\?live=1#listings$/),
        },
      });
      expect(await link()).toEqual(saved);
      await db.listing.update({ where: { id: first.id }, data: { price: 17 } });
      const changed = await link();
      expect(changed.catalog?.path).toEqual(saved.catalog?.path);
      await db.userProfile.update({ where, data: { title: "Cedar Hill" } });
      const renamed = await link();
      expect(renamed.catalog?.name).toBe("Cedar Hill");
      expect(renamed.catalog?.path).toEqual(changed.catalog?.path);
      await db.userProfile.update({ where, data: { slug: "cultivars" } });
      expect((await link()).catalog?.path).toMatch(
        new RegExp("^/" + user.id + "[?]live=1#listings$"),
      );
      await db.userProfile.create({
        data: { userId: other.id, slug: user.id.toLowerCase() },
      });
      expect((await link()).catalog).toBeNull();
    });
  });

  it("lets the owner get the same live link after adding inventory without an import draft", async () => {
    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const where = { userId: user.id };
      const link = () => caller.dashboardV2.listing.publicCatalogLink({});
      expect((await link()).catalog).toBeNull();
      const first = await db.listing.create({
        data: {
          ...where,
          title: "Tulip Time",
          slug: "tulip-time",
          importKey: "spring:1",
          price: 10,
        },
      });
      const saved = await link();
      expect(saved).toMatchObject({
        userId: user.id,
        catalog: { path: "/" + user.id + "?live=1#listings" },
      });
      expect(
        await caller.dashboardV2.listing.publicCatalogLink({
          projectId: "spring",
        }),
      ).toEqual(saved);
      await db.listing.update({ where: { id: first.id }, data: { price: 14 } });
      const second = await db.listing.create({
        data: { ...where, title: "Solo", slug: "solo" },
      });
      await db.listing.update({
        where: { id: first.id },
        data: { status: "HIDDEN" },
      });
      expect(
        (
          await caller.dashboardV2.listing.publicCatalogLink({
            projectId: "spring",
          })
        ).catalog,
      ).toBeNull();
      expect(await link()).toEqual(saved);
      await db.listing.delete({ where: { id: second.id } });
      expect((await link()).catalog).toBeNull();
    });
  });

  it("waits for the public copy to have the same name, prices and visible rows", async () => {
    await withTempAppDb(async ({ user }) => {
      const { getDashboardCatalogLink } = await import(
        "@/server/catalog-importer/public-catalog"
      );
      const { db } = await createAuthedCaller(user.id);
      const project = "spring";
      const where = { userId: user.id };
      const when = new Date("2026-04-01T01:00:00Z");
      const profile = {
        ...where,
        slug: "spring-hill",
        title: "Spring Hill",
        updatedAt: when,
      };
      await db.userProfile.create({ data: profile });
      const first = await db.listing.create({
        data: {
          ...where,
          title: "Tulip Time",
          slug: "tulip-time",
          price: 12.5,
          importKey: "spring:1",
          updatedAt: when,
        },
      });
      const directory = await mkdtemp(join(tmpdir(), "daylily-public-"));
      const file = join(directory, "public.sqlite");
      const published = new PrismaClient({
        adapter: new PrismaLibSql(
          { url: "file:" + file },
          { timestampFormat: "unixepoch-ms" },
        ),
      });
      try {
        await db.$executeRaw`VACUUM INTO ${file}`;
        const check = () =>
          getDashboardCatalogLink(db, published, user.id, project);
        const saved = await check();
        expect(saved?.name).toBe(profile.title);
        const data = { title: "New Spring Hill", updatedAt: when };
        await db.userProfile.update({ where, data });
        expect(await check()).toBeNull();
        await published.userProfile.update({ where, data });
        const renamed = await check();
        expect(renamed?.name).toBe(data.title);
        expect(renamed?.path).toBe(saved?.path);

        const change = {
          where: { id: first.id },
          data: { price: 28, updatedAt: when },
        };
        await db.listing.update(change);
        expect(await check()).toBeNull();
        await published.listing.update(change);
        expect((await check())?.path).toBe(renamed?.path);

        const second = await db.listing.create({
          data: {
            ...where,
            title: "Spring Mist",
            slug: "spring-mist",
            price: 18,
            importKey: "spring:2",
          },
        });
        expect(await check()).toBeNull();
        await published.listing.create({ data: second });
        expect((await check())?.name).toBe(data.title);
      } finally {
        await published.$disconnect();
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  it("blocks a confirmed free account at the server-side listing limit", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "none" },
      confirmed: true,
    });

    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      await seedFreeTierLimit(db, user.id);

      await expect(
        caller.dashboardV2.listing.create({ title: "One Too Many" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        db.listing.count({ where: { userId: user.id } }),
      ).resolves.toBe(APP_CONFIG.LISTING.FREE_TIER_MAX_LISTINGS);
    });
  });

  it.each([
    {
      name: "active Pro account",
      result: {
        subscription: { status: "active" },
        confirmed: true,
      },
    },
    {
      name: "temporarily unconfirmed Stripe lookup",
      result: {
        subscription: { status: "none" },
        confirmed: false,
      },
    },
  ])("allows creation for an $name", async ({ result }) => {
    getStripeSubscriptionResult.mockResolvedValue(result);

    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      await seedFreeTierLimit(db, user.id);

      await expect(
        caller.dashboardV2.listing.create({ title: "Allowed Listing" }),
      ).resolves.toMatchObject({ title: "Allowed Listing" });
      await expect(
        db.listing.count({ where: { userId: user.id } }),
      ).resolves.toBe(APP_CONFIG.LISTING.FREE_TIER_MAX_LISTINGS + 1);
    });
  });

  it("imports listing rows once when a batch is retried", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "trialing" },
      confirmed: true,
    });

    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const rows = [
        {
          cultivarReferenceId: null,
          description: "First import row",
          importKey: "project-1:source-row-2",
          price: 12,
          privateNote: "Front bed",
          title: "Stella de Oro",
        },
        {
          cultivarReferenceId: null,
          description: "Second size",
          importKey: "project-1:source-row-3",
          price: 10,
          privateNote: null,
          title: "Stella de Oro",
        },
      ];

      await expect(
        caller.dashboardV2.listing.importRows({ rows }),
      ).resolves.toMatchObject({ createdCount: 2, existingCount: 0 });
      await expect(
        caller.dashboardV2.listing.importRows({ rows }),
      ).resolves.toMatchObject({ createdCount: 0, existingCount: 2 });

      const listings = await db.listing.findMany({
        where: { userId: user.id },
        orderBy: { slug: "asc" },
      });
      expect(listings).toHaveLength(2);
      expect(listings.map((listing) => listing.slug)).toEqual([
        "stella-de-oro",
        "stella-de-oro-1",
      ]);
      expect(listings[0]).toMatchObject({
        description: "First import row",
        importKey: "project-1:source-row-2",
        price: 12,
        privateNote: "Front bed",
      });
    });
  });

  it("recovers only this owner's project and keeps import keys out of listing reads", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "active" },
      confirmed: true,
    });
    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const listing = caller.dashboardV2.listing;
      const row = {
        title: "Seedling",
        price: 15,
        cultivarReferenceId: null,
        description: null,
        privateNote: null,
        importKey: "sale:row-1",
      };
      const { listId } = await listing.importRows({
        rows: [row],
        list: { key: "sale", title: "Spring" },
      });
      const other = await db.user.create({ data: {} });
      const { caller: second } = await createAuthedCaller(other.id);
      await expect(
        second.dashboardV2.listing.importStatus({ projectId: "sale" }),
      ).resolves.toMatchObject({ list: null, listings: [] });
      const status = await listing.importStatus({ projectId: "sale" });
      expect(status.list).toMatchObject({ id: listId, title: "Spring" });
      expect(status.listings[0]).toMatchObject({ sourceRowId: "row-1" });
      expect(status.listings[0]).not.toHaveProperty("importKey");
      const unrelated = await listing.importStatus({ projectId: "sal" });
      expect(unrelated.list).toBeNull();
      expect(unrelated.listings[0]?.sourceRowId).toBeNull();
      const [ordinary] = await listing.list();
      expect(ordinary).not.toHaveProperty("sourceRowId");
      expect(ordinary).not.toHaveProperty("importKey");
      await db.list.delete({ where: { id: listId! } });
      await expect(
        listing.importStatus({ projectId: "sale" }),
      ).resolves.toMatchObject({ list: null, listDeleted: true });
    });
  });

  it("names the public garden only when new listings are created and protects a name saved in another tab", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "active" },
      confirmed: true,
    });
    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const { listing } = caller.dashboardV2;
      const row = {
        title: "Happy Returns",
        price: 12,
        cultivarReferenceId: null,
        description: null,
        privateNote: "North bed",
        importKey: "spring:1",
      };
      const where = { userId: user.id };
      const input = { gardenName: "  Cedar Hill  ", rows: [row] };
      const profile = await db.userProfile.create({
        data: {
          userId: user.id,
          title: "  ",
          slug: "my-custom-url",
          location: "Denver",
        },
      });
      await listing.importRows(input);
      const named = await db.userProfile.findUniqueOrThrow({ where });
      expect(named).toMatchObject({
        title: "Cedar Hill",
        slug: profile.slug,
        location: profile.location,
      });
      expect(named.updatedAt.getTime()).toBeGreaterThan(
        profile.updatedAt.getTime(),
      );

      await db.userProfile.update({ where, data: { title: "Updated garden" } });
      await expect(listing.importRows(input)).resolves.toMatchObject({
        createdCount: 0,
      });
      const rows = [{ ...row, title: "Ruby Spider", importKey: "spring:2" }];
      await expect(
        listing.importRows({ ...input, rows }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
      });
      expect(await db.listing.count({ where })).toBe(1);
      await expect(listing.importRows({ rows })).resolves.toMatchObject({
        createdCount: 1,
      });
      expect((await db.userProfile.findUniqueOrThrow({ where })).title).toBe(
        "Updated garden",
      );
    });
  });

  it("rejects a free-tier import batch that crosses the listing limit", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "none" },
      confirmed: true,
    });

    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      await seedFreeTierLimit(
        db,
        user.id,
        APP_CONFIG.LISTING.FREE_TIER_MAX_LISTINGS - 1,
      );
      const rows = ["First", "Second"].map((title, index) => ({
        cultivarReferenceId: null,
        description: null,
        importKey: `free-tier-batch:${index}`,
        price: null,
        privateNote: null,
        title,
      }));

      await expect(
        caller.dashboardV2.listing.importRows({
          rows,
          gardenName: "Not published",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(
        await db.userProfile.findUnique({ where: { userId: user.id } }),
      ).toBeNull();
      await expect(
        caller.dashboardV2.listing.importRows({ rows: [rows[0]!] }),
      ).resolves.toMatchObject({ createdCount: 1 });
      await expect(
        db.listing.count({ where: { userId: user.id } }),
      ).resolves.toBe(APP_CONFIG.LISTING.FREE_TIER_MAX_LISTINGS);
    });
  });

  const flower = {
    title: "Rose",
    price: 12.5,
    cultivarReferenceId: null,
    description: null,
    privateNote: null,
  };

  it.each(["deleted", "replaced", "replaced under the same import key"])(
    "rolls back a named batch if a reviewed hidden match is %s",
    async (change) => {
      getStripeSubscriptionResult.mockResolvedValue({
        subscription: { status: "active" },
        confirmed: true,
      });
      await withTempAppDb(async ({ user }) => {
        const { caller, db } = await createAuthedCaller(user.id);
        const listing = caller.dashboardV2.listing;
        const list = { key: "spring", title: "Spring" };
        const data = { ...flower, userId: user.id, slug: "rose" };
        await db.listing.create({ data: { ...data, status: "HIDDEN" } });
        const review = await listing.importStatus({ projectId: list.key });
        const expectedListingId = review.listings[0]!.id;
        const importKey = "spring:rose";
        await db.listing.delete({ where: { id: expectedListingId } });
        if (change !== "deleted") {
          await db.listing.create({
            data: {
              ...data,
              importKey: change === "replaced" ? null : importKey,
            },
          });
        }

        await expect(
          listing.importRows({
            list,
            rows: [
              { ...flower, title: "Lily", importKey: "spring:lily" },
              { ...flower, importKey, expectedListingId },
            ],
          }),
        ).rejects.toMatchObject({
          code: "CONFLICT",
          message:
            "A listing changed after review. Reload this page and check Rose before importing again.",
        });
        const after = await listing.importStatus({ projectId: list.key });
        expect(after.list).toBeNull();
        expect(after.listDeleted).toBe(false);
        expect(after.listings.map((row) => row.title)).toEqual(
          change === "deleted" ? [] : ["Rose"],
        );
      });
    },
  );

  it("reuses the reviewed visible match and safely retries a mixed import", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "active" },
      confirmed: true,
    });
    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      const listing = caller.dashboardV2.listing;
      const data = { ...flower, userId: user.id };
      await db.listing.create({
        data: { ...data, slug: "hidden-rose", status: "HIDDEN" },
      });
      const target = await db.listing.create({
        data: { ...data, slug: "rose" },
      });
      const batch = {
        list: { key: "spring", title: "Spring" },
        rows: [
          { ...flower, importKey: "spring:rose", expectedListingId: target.id },
          { ...flower, importKey: "spring:lily", title: "Lily" },
        ],
      };
      const first = await listing.importRows(batch);
      expect(first).toMatchObject({ createdCount: 1, skippedExactCount: 1 });
      expect(first.listingIds).toContain(target.id);
      await expect(listing.importRows(batch)).resolves.toMatchObject({
        listingIds: first.listingIds,
        createdCount: 0,
        existingCount: 1,
        skippedExactCount: 1,
      });
    });
  });

  it("skips exact existing listings and requires a decision for changed ones", async () => {
    getStripeSubscriptionResult.mockResolvedValue({
      subscription: { status: "trialing" },
      confirmed: true,
    });

    await withTempAppDb(async ({ user }) => {
      const { caller, db } = await createAuthedCaller(user.id);
      await db.listing.create({
        data: {
          description: "Display row",
          price: 15,
          privateNote: "Front bed",
          slug: "happy-returns",
          title: "Happy Returns",
          userId: user.id,
        },
      });

      const exactRow = {
        cultivarReferenceId: null,
        description: "Display row",
        importKey: "project-2:source-row-2",
        price: 15,
        privateNote: "Front bed",
        title: "Happy Returns",
      };
      await expect(
        caller.dashboardV2.listing.importRows({ rows: [exactRow] }),
      ).resolves.toMatchObject({
        createdCount: 0,
        skippedExactCount: 1,
      });

      const changedRow = {
        ...exactRow,
        importKey: "project-2:source-row-3",
        price: 18,
      };
      await expect(
        caller.dashboardV2.listing.importRows({ rows: [changedRow] }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      await expect(
        caller.dashboardV2.listing.importRows({
          rows: [{ ...changedRow, allowExistingDuplicate: true }],
        }),
      ).resolves.toMatchObject({ createdCount: 1, skippedExactCount: 0 });
      await expect(
        db.listing.count({ where: { userId: user.id } }),
      ).resolves.toBe(2);
    });
  });
});
