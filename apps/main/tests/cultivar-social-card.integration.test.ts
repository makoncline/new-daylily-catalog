// @vitest-environment node

import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import { getCultivarShareImagePath } from "@/lib/social-card";
import { withTempAppDb } from "@/lib/test-utils/app-test-db";

const source =
  "https://daylily-wordpress-dev.s3.us-east-2.amazonaws.com/wp-content/uploads/20260922163326/bloom.jpeg";
const display =
  "https://media.daylilycatalog.com/cultivars/test/display-800.webp";

afterEach(() => vi.restoreAllMocks());

async function seedCultivar(imageUrl: string, hasAsset = false) {
  const { db } = await import("@/server/db");
  await db.cultivarReference.create({
    data: {
      normalizedName: "test bloom",
      v2AhsCultivar: {
        create: {
          id: "test-bloom",
          post_title: "Test Bloom",
          image_url: imageUrl,
        },
      },
      imageAssets: hasAsset
        ? {
            create: {
              kind: "cultivar",
              status: "ready",
              displayUrl: display,
              blurUrl:
                "https://media.daylilycatalog.com/cultivars/test/blur-20.webp",
            },
          }
        : undefined,
    },
  });
  const { GET } = await import("@/app/api/og/[kind]/[id]/route");
  return (variant: "share" | "print" = "share") => {
    const path = getCultivarShareImagePath("test-bloom", variant);
    return GET(new Request(new URL(path, "https://daylilycatalog.com")), {
      params: Promise.resolve({ kind: "cultivar", id: "test-bloom" }),
    });
  };
}

async function photo() {
  const bytes = await sharp({
    create: { width: 80, height: 80, channels: 3, background: "#174ae0" },
  })
    .jpeg()
    .toBuffer();
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": "image/jpeg" },
  });
}

async function expectPhoto(card: Response) {
  expect(card.status).toBe(200);
  expect(card.headers.get("content-type")).toBe("image/png");
  expect(card.headers.get("cloudflare-cdn-cache-control")).toContain(
    "max-age=43200",
  );
  const image = sharp(await card.arrayBuffer());
  expect(await image.metadata()).toMatchObject({ width: 1200, height: 630 });
  const pixel = await image
    .extract({ left: 950, top: 250, width: 1, height: 1 })
    .raw()
    .toBuffer();
  expect(pixel[2]).toBeGreaterThan(200);
  expect(pixel[0]).toBeLessThan(45);
}

it("renders a V2 photo on the share and print cards without a ready asset", async () => {
  await withTempAppDb(async () => {
    const renderCard = await seedCultivar(source);
    const fetchPhoto = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url) === source ? photo() : new Response(null, { status: 404 }),
      );
    await expectPhoto(await renderCard());
    await expectPhoto(await renderCard("print"));
    expect(fetchPhoto.mock.calls.map(([url]) => url)).toEqual([source, source]);
    expect(fetchPhoto).toHaveBeenCalledWith(
      source,
      expect.objectContaining({ redirect: "error" }),
    );
  });
});

it("uses the display image first and retries the cultivar photo only on failure", async () => {
  await withTempAppDb(async () => {
    const renderCard = await seedCultivar(source, true);
    const fetchPhoto = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(photo)
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce(photo);
    await expectPhoto(await renderCard());
    expect(fetchPhoto.mock.calls.map(([url]) => url)).toEqual([display]);
    await expectPhoto(await renderCard());
    expect(fetchPhoto.mock.calls.map(([url]) => url)).toEqual([
      display,
      display,
      source,
    ]);
  });
});

it("does not cache an empty preview when the photo cannot be decoded", async () => {
  await withTempAppDb(async () => {
    const renderCard = await seedCultivar(source);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("broken"));
    const card = await renderCard();
    expect(card.headers.get("cache-control")).toBe("no-store");
    expect(card.headers.has("cloudflare-cdn-cache-control")).toBe(false);
  });
});
