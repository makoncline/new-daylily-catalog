// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface LibSqlConfigSnapshot {
  authToken?: string;
  syncInterval?: number;
  syncUrl?: string;
  url?: string;
}

const mocks = vi.hoisted(() => ({
  betterSqliteConfigs: [] as unknown[],
  env: {
    DATABASE_URL: "libsql://primary-db",
    NODE_ENV: "production",
    TURSO_DATABASE_AUTH_TOKEN: "test-token",
    TURSO_EMBEDDED_REPLICA_SYNC_INTERVAL_SECONDS: "600",
    TURSO_EMBEDDED_REPLICA_URL: "file:/tmp/daylily-replica.db" as
      | string
      | undefined,
  },
  libSqlClientConfigs: [] as LibSqlConfigSnapshot[],
  libSqlClientSync: vi.fn(),
  libSqlConfigs: [] as LibSqlConfigSnapshot[],
  prismaClientCount: 0,
  prismaClientOptions: [] as unknown[],
  syncResult: { frameNo: "12", framesSynced: 3 },
  users: vi.fn(async () => [{ id: "seed-member" }]),
}));

function clearGlobalPrismaClients() {
  const globalForPrisma = globalThis as typeof globalThis & {
    prisma?: unknown;
    replicaLibSqlClient?: unknown;
    replicaPrisma?: unknown;
  };

  delete globalForPrisma.prisma;
  delete globalForPrisma.replicaLibSqlClient;
  delete globalForPrisma.replicaPrisma;
}

vi.mock("@/env", () => ({
  env: mocks.env,
  isFileDatabaseUrl: (value: string) => value.startsWith("file:"),
  isLibsqlDatabaseUrl: (value: string) => value.startsWith("libsql://"),
  requireEnv: <T>(name: string, value: T | null | undefined): T => {
    if (!value) {
      throw new Error(`${name} is required.`);
    }

    return value;
  },
}));

vi.mock("@prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    readonly id: number;
    readonly user = { findMany: mocks.users };
    private connected = false;
    private readonly options: {
      adapter?: { connect: () => Promise<unknown> };
    };

    constructor(options: { adapter?: { connect: () => Promise<unknown> } }) {
      mocks.prismaClientCount += 1;
      this.id = mocks.prismaClientCount;
      this.options = options;
      mocks.prismaClientOptions.push(options);
    }

    async $connect() {
      if (this.connected) return;

      await this.options.adapter?.connect();
      this.connected = true;
    }
  },
}));

vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(config: unknown) {
      mocks.betterSqliteConfigs.push(config);
    }
  },
}));

vi.mock("@prisma/adapter-libsql", () => ({
  PrismaLibSql: class MockPrismaLibSql {
    private readonly config: LibSqlConfigSnapshot;

    constructor(config: LibSqlConfigSnapshot) {
      this.config = config;
      mocks.libSqlConfigs.push({ ...config });
    }

    createClient(config: LibSqlConfigSnapshot) {
      mocks.libSqlClientConfigs.push({ ...config });
      return { sync: mocks.libSqlClientSync };
    }

    async connect() {
      return this.createClient(this.config);
    }
  },
}));

vi.mock("@/server/db/local-query-profiler", () => ({
  attachLocalQueryProfiler: <T>(client: T): T => client,
}));

describe("server db clients", () => {
  beforeEach(() => {
    clearGlobalPrismaClients();
    mocks.env.DATABASE_URL = "libsql://primary-db";
    mocks.env.NODE_ENV = "production";
    mocks.env.TURSO_EMBEDDED_REPLICA_URL = "file:/tmp/daylily-replica.db";
    mocks.betterSqliteConfigs.length = 0;
    mocks.libSqlClientConfigs.length = 0;
    mocks.libSqlClientSync.mockReset();
    mocks.libSqlClientSync.mockResolvedValue(mocks.syncResult);
    mocks.libSqlConfigs.length = 0;
    mocks.prismaClientCount = 0;
    mocks.prismaClientOptions.length = 0;
    mocks.users.mockClear();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearGlobalPrismaClients();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("serves the seeded Vercel preview without reporting a local MCP source", async () => {
    mocks.env.DATABASE_URL =
      "libsql://seeded-daylily-catalog-makoncline.aws-us-east-1.turso.io";
    mocks.env.TURSO_EMBEDDED_REPLICA_URL = undefined;
    vi.stubEnv("VERCEL", "1");

    for (const environment of ["preview", "development"]) {
      vi.stubEnv("VERCEL_ENV", environment);
      vi.resetModules();
      const { hasLocalPublicReadDb, publicDb } = await import("@/server/db");
      const { publicReadResponse } = await import("@/server/api/public-http");
      const response = await publicReadResponse("seeded-preview-test", () =>
        publicDb.user.findMany({ select: { id: true } }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([{ id: "seed-member" }]);
      expect(hasLocalPublicReadDb).toBe(false);
    }
    expect(mocks.users).toHaveBeenCalledTimes(2);
  });

  it("rejects remote public reads in production and other preview databases", async () => {
    mocks.env.TURSO_EMBEDDED_REPLICA_URL = undefined;
    for (const [vercel, environment, databaseUrl] of [
      [
        "1",
        "production",
        "libsql://seeded-daylily-catalog-makoncline.aws-us-east-1.turso.io",
      ],
      [
        "1",
        "preview",
        "libsql://daylily-catalog-makoncline.aws-us-east-1.turso.io",
      ],
      [
        "1",
        "preview",
        "libsql://seeded-daylily-catalog-makoncline.aws-us-east-1.turso.io.evil.test",
      ],
      [
        "",
        "preview",
        "libsql://seeded-daylily-catalog-makoncline.aws-us-east-1.turso.io",
      ],
    ]) {
      mocks.env.DATABASE_URL = databaseUrl!;
      vi.stubEnv("VERCEL", vercel);
      vi.stubEnv("VERCEL_ENV", environment);
      vi.resetModules();
      const { publicDb } = await import("@/server/db");
      const { publicReadResponse } = await import("@/server/api/public-http");
      const response = await publicReadResponse("remote-boundary-test", () =>
        publicDb.user.findMany({ select: { id: true } }),
      );

      expect(response.status).toBe(503);
      expect(() => publicDb.user).toThrow(
        "Public database reads require local SQLite or an embedded replica.",
      );
    }
    expect(mocks.users).not.toHaveBeenCalled();
  });

  it("reuses production clients across module reloads to avoid duplicate replica sync loops", async () => {
    const firstImport = await import("@/server/db");
    const firstDb = firstImport.db;
    const firstReplicaDb = firstImport.replicaDb;
    await firstReplicaDb.$connect();

    vi.resetModules();

    const secondImport = await import("@/server/db");
    const syncedReplicaDb = await secondImport.syncEmbeddedReplica();

    expect(secondImport.db).toBe(firstDb);
    expect(secondImport.replicaDb).toBe(firstReplicaDb);
    expect(syncedReplicaDb).toBe(firstReplicaDb);
    expect(mocks.prismaClientOptions).toHaveLength(2);
    expect(mocks.libSqlConfigs).toEqual([
      {
        authToken: "test-token",
        url: "libsql://primary-db",
      },
      {
        authToken: "test-token",
        syncInterval: 600,
        syncUrl: "libsql://primary-db",
        url: "file:/tmp/daylily-replica.db",
      },
    ]);
    expect(mocks.libSqlClientConfigs).toEqual([
      {
        authToken: "test-token",
        syncInterval: 600,
        syncUrl: "libsql://primary-db",
        url: "file:/tmp/daylily-replica.db",
      },
    ]);
    expect(mocks.libSqlClientSync).toHaveBeenCalledOnce();
  });

  it("shares a sync between link checks and batches edits made during that sync", async () => {
    const { refreshCatalogReplica, waitForCatalogReplica } = await import(
      "@/server/db/catalog-replica"
    );
    vi.useFakeTimers();
    mocks.libSqlClientSync.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(mocks.syncResult), 100),
        ),
    );
    const saved = refreshCatalogReplica();
    await vi.advanceTimersByTimeAsync(0);
    const link = waitForCatalogReplica();
    const edited = refreshCatalogReplica();
    refreshCatalogReplica();
    const updatedLink = waitForCatalogReplica();
    expect(mocks.libSqlClientSync).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([saved, link]);
    await vi.advanceTimersByTimeAsync(899);
    expect(mocks.libSqlClientSync).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([edited, updatedLink]);
    expect(mocks.libSqlClientSync).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("can retry after a slow or failed sync without repeating a grower's write", async () => {
    const { waitForCatalogReplica } = await import(
      "@/server/db/catalog-replica"
    );
    vi.useFakeTimers();
    mocks.libSqlClientSync.mockImplementationOnce(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Cannot reach primary")), 2000),
        ),
    );
    const link = waitForCatalogReplica();
    await vi.advanceTimersByTimeAsync(1500);
    await link;
    const nextCheck = waitForCatalogReplica();
    expect(mocks.libSqlClientSync).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    await nextCheck;
    await waitForCatalogReplica();
    expect(mocks.libSqlClientSync).toHaveBeenCalledTimes(2);
  });

  it("returns the local database without syncing outside production", async () => {
    mocks.env.NODE_ENV = "development";
    mocks.env.TURSO_EMBEDDED_REPLICA_URL = undefined;

    const { db, replicaDb, syncEmbeddedReplica } = await import("@/server/db");

    const { refreshCatalogReplica, waitForCatalogReplica } = await import(
      "@/server/db/catalog-replica"
    );
    await refreshCatalogReplica();
    await waitForCatalogReplica();
    expect(replicaDb).toBe(db);
    await expect(syncEmbeddedReplica()).resolves.toBe(db);
    expect(mocks.libSqlClientConfigs).toEqual([]);
    expect(mocks.libSqlClientSync).not.toHaveBeenCalled();
  });

  it("does not fall back to the remote primary in production", async () => {
    mocks.env.TURSO_EMBEDDED_REPLICA_URL = undefined;

    const { syncEmbeddedReplica } = await import("@/server/db");

    await expect(syncEmbeddedReplica()).rejects.toThrow(
      "Embedded Turso replica is required in production.",
    );
    expect(mocks.libSqlClientConfigs).toEqual([]);
    expect(mocks.libSqlClientSync).not.toHaveBeenCalled();
  });
});
