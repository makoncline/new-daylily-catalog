// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import type { TRPCInternalContext } from "@/server/api/trpc";

// Run only against an empty, disposable local sqld with a TLS gateway.
it.runIf(process.env.RUN_CATALOG_REPLICA_PROOF === "1")(
  "shares a new import before the next scheduled sync and updates an existing buyer link",
  async () => {
    const url = process.env.DATABASE_URL ?? "";
    const replica = process.env.TURSO_EMBEDDED_REPLICA_URL ?? "";
    expect(url).toMatch(/^libsql:\/\/localhost:\d+$/);
    expect(replica).toMatch(/^file:\//);
    expect(existsSync(replica.slice(5))).toBe(false);
    expect(process.env.TURSO_EMBEDDED_REPLICA_SYNC_INTERVAL_SECONDS).toBe(
      "600",
    );
    const sql = createClient({
      url,
      authToken: process.env.TURSO_DATABASE_AUTH_TOKEN,
    });
    try {
      expect(
        (await sql.execute("SELECT name FROM sqlite_schema WHERE type='table'"))
          .rows,
      ).toEqual([]);
      const schema = execFileSync(
        resolve("node_modules/.bin/prisma"),
        [
          "migrate",
          "diff",
          "--from-empty",
          "--to-schema",
          "prisma/schema.prisma",
          "--script",
        ],
        { encoding: "utf8" },
      );
      await sql.executeMultiple(schema);
    } finally {
      sql.close();
    }

    const { db, publicDb, replicaDb, syncEmbeddedReplica } = await import(
      "@/server/db"
    );
    expect(publicDb).toBe(replicaDb);
    expect(publicDb).not.toBe(db);
    const { createCaller } = await import("@/server/api/root");
    const { getPublicCartListings } = await import(
      "@/server/db/public-listing-read-model"
    );
    try {
      const user = await db.user.create({ data: {} });
      const where = { userId: user.id };
      const caller = createCaller(async () => ({
        db,
        replicaDb,
        hasReplicaDb: true,
        headers: new Headers({ "x-dashboard-member-id": user.id }),
        _authUser: user as unknown as TRPCInternalContext["_authUser"],
        _confirmedActiveMembership: true,
      })).dashboardV2;
      const projectId = "spring";
      const link = () => caller.listing.publicCatalogLink({ projectId });
      await syncEmbeddedReplica();
      expect((await link()).catalog).toBeNull();
      await caller.listing.importRows({
        gardenName: "Hill Garden",
        rows: [
          {
            importKey: "spring:1",
            title: "Ruby Spider",
            price: 16,
            description: "Double fan",
            cultivarReferenceId: null,
            privateNote: "Bed 4",
          },
        ],
      });

      const { catalog } = await link();
      expect(catalog?.name).toBe("Hill Garden");
      const listing = await db.listing.findFirstOrThrow({ where });
      const cart = () => getPublicCartListings(user.id, [listing.id]);
      expect(await cart()).toEqual([
        {
          id: listing.id,
          title: "Ruby Spider",
          price: 16,
          description: "Double fan",
        },
      ]);

      const profile = await db.userProfile.findUniqueOrThrow({ where });
      await caller.userProfile.update({
        expectedUpdatedAt: profile.updatedAt.toISOString(),
        data: { title: "Spring Hill" },
      });
      expect((await link()).catalog).toEqual({
        name: "Spring Hill",
        path: catalog?.path,
      });

      // A write by a different app process does not start a sync on this one.
      await db.userProfile.update({
        where,
        data: { title: "Spring Hill Nursery" },
      });
      expect(
        (await publicDb.userProfile.findUniqueOrThrow({ where })).title,
      ).toBe("Spring Hill");
      expect((await link()).catalog).toEqual({
        name: "Spring Hill Nursery",
        path: catalog?.path,
      });

      // The buyer already has the link. Do not request another one after editing.
      await caller.listing.update({
        id: listing.id,
        expectedUpdatedAt: listing.updatedAt.toISOString(),
        data: { price: 22 },
      });
      await expect
        .poll(async () => (await cart())[0]?.price, { timeout: 5000 })
        .toBe(22);
      const updated = await db.listing.findUniqueOrThrow({
        where: { id: listing.id },
      });
      await caller.listing.setVisibility({
        status: "HIDDEN",
        rows: [
          { id: listing.id, expectedUpdatedAt: updated.updatedAt.getTime() },
        ],
      });
      await expect.poll(cart, { timeout: 5000 }).toEqual([]);
      expect((await link()).catalog).toBeNull();
    } finally {
      await Promise.all([db.$disconnect(), replicaDb.$disconnect()]);
    }
  },
  30000,
);
