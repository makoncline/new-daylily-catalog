import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const localDirectory = join(process.cwd(), ".tmp", "catalog-previews");
const lookupDirectory =
  process.env.NODE_ENV === "production"
    ? "/data/catalog-previews"
    : localDirectory;
const previewLifetimeMs = 30 * 24 * 60 * 60 * 1000;

function label(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]+$/u);
}

const reference = z
  .strictObject({
    id: z.string().regex(/^cr-(?:v2-)?ahs-\d{1,12}$/),
    slug: z
      .string()
      .max(240)
      .regex(/^(?:[a-z0-9]|~27|~2c|~2d)+(?:-(?:[a-z0-9]|~27|~2c|~2d)+)*$/),
    thumbnailUrl: z
      .string()
      .regex(
        /^https:\/\/media\.daylilycatalog\.com\/cultivars\/cr-(?:v2-)?ahs-\d{1,12}\/[a-zA-Z0-9_-]{1,80}\/thumb-200\.webp$/,
      )
      .optional(),
  })
  .refine(
    ({ id, thumbnailUrl }) =>
      thumbnailUrl === undefined || thumbnailUrl.split("/")[4] === id,
  );

const source = z.strictObject({
  sourceName: label(160),
  sourceUrl: z
    .url({ protocol: /^https$/, hostname: z.regexes.domain })
    .max(2048)
    .refine((value) => {
      const url = URL.parse(value);
      return url && !url.username && !url.password && !url.search && !url.hash;
    }),
  season: label(80),
  checkedAt: z.iso.date(),
  review: z
    .array(label(240).regex(/^[^<>]+$/))
    .max(20)
    .optional(),
  rows: z
    .array(
      z
        .strictObject({
          name: label(200),
          priceCents: z.int().nonnegative().max(99_999_999).nullable(),
          unit: label(80).or(z.literal("")),
          sourceRow: label(100),
          reference: reference.optional(),
          limited: z.boolean().optional(),
          veryLimited: z.boolean().optional(),
        })
        .refine((row) => !row.veryLimited || row.limited),
    )
    .min(1)
    .max(5_000),
});

export const previewCatalog = source.extend({ previewId: z.uuidv4() });
const record = z.strictObject({ catalog: previewCatalog, expiresAt: z.int() });

function filename(token: string, directory: string) {
  return join(
    directory,
    createHash("sha256").update(token).digest("hex") + ".json",
  );
}

export async function issuePreview(input: unknown, directory = localDirectory) {
  const catalog = { ...source.parse(input), previewId: randomUUID() };
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + previewLifetimeMs;
  const path = filename(token, directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify({ catalog, expiresAt }), {
    flag: "wx",
    mode: 0o600,
  });
  return {
    token,
    path,
    expiresAt,
    count: catalog.rows.length,
    previewId: catalog.previewId,
  };
}

export async function readPreview(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const { catalog, expiresAt } = record.parse(
      JSON.parse(await readFile(filename(token, lookupDirectory), "utf8")),
    );
    const remaining = expiresAt - Date.now();
    return remaining > 0 && remaining <= previewLifetimeMs ? catalog : null;
  } catch {
    return null;
  }
}
