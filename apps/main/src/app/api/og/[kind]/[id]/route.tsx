import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAsync } from "@resvg/resvg-js";
import { Mutex } from "async-mutex";
import type { ReactElement } from "react";
import satori, { type Font } from "satori";
import sharp from "sharp";
import { PublicSocialCard } from "@/components/public-social-card";
import { CultivarSocialCard } from "@/components/cultivar-social-card";
import { reportError } from "@/lib/error-utils";
import {
  CULTIVAR_NOTE_TOP_HEADER,
  CULTIVAR_SHEET_SIZE,
  isSocialCardKind,
  SOCIAL_CARD_SIZE,
  type SocialCardKind,
} from "@/lib/social-card";
import { getPublicCloudflareCacheHeaders } from "@/lib/public-cache-policy";
import { getPublicCultivarSocialCardData } from "@/server/db/public-cultivar-social-card-read-model";
import { getErrorCode } from "@/lib/utils";
import { getSocialCardPhotoUrl } from "@/lib/utils/cloudflareLoader";
import { getPublicSocialCardData } from "@/server/db/public-social-card-read-model";
import { loadSocialCardAsset } from "@/server/social-card-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024;
const imageGeneration = new Mutex();

let fontPromise: Promise<Font[]> | null = null;

function getFonts() {
  fontPromise ??= (async () => {
    const appDir = process.cwd().endsWith("apps/main")
      ? process.cwd()
      : join(process.cwd(), "apps/main");
    const fontDir = join(appDir, "public/fonts");
    const [regular, bold] = await Promise.all([
      readFile(join(fontDir, "geist-regular.ttf")),
      readFile(join(fontDir, "geist-bold.ttf")),
    ]);

    return [
      {
        name: "Geist",
        data: regular,
        weight: 400 as const,
        style: "normal" as const,
      },
      {
        name: "Geist",
        data: bold,
        weight: 700 as const,
        style: "normal" as const,
      },
    ];
  })();

  return fontPromise;
}

async function renderSocialCard(
  element: ReactElement,
  headers: HeadersInit,
  fonts: Font[],
  sheet = false,
) {
  const responseHeaders = new Headers(headers);
  const svg = await satori(element, {
    ...(sheet ? CULTIVAR_SHEET_SIZE : SOCIAL_CARD_SIZE),
    onNodeDetected({ props, top, height }) {
      if (props["data-cultivar-details"]) {
        // The browser can fill the space below the last field without sending the grower's text.
        responseHeaders.set(
          CULTIVAR_NOTE_TOP_HEADER,
          String(Math.ceil(top + height) + 24),
        );
      }
    },
    fonts,
    loadAdditionalAsset: loadSocialCardAsset,
  });
  const image = await renderAsync(svg, { font: { loadSystemFonts: false } });
  const png = await sharp(image.pixels, {
    raw: { width: image.width, height: image.height, channels: 4 },
  })
    .png()
    .toBuffer();
  responseHeaders.set("Content-Type", "image/png");
  return new Response(new Uint8Array(png), {
    headers: responseHeaders,
  });
}

async function prepareImageForSatori(source: string, requestUrl: string) {
  const safeSource = getSocialCardPhotoUrl(source);
  if (!safeSource) throw new Error("Unsupported social card photo source");
  const absoluteSource = new URL(safeSource, requestUrl).toString();
  const response = await fetch(absoluteSource, {
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });

  if (!response.ok) {
    throw new Error(`Social image source returned ${response.status}`);
  }

  const declaredLength = Number(response.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_SOURCE_IMAGE_BYTES
  ) {
    throw new Error("Social image source exceeds the size limit");
  }

  const sourceImage = Buffer.from(await response.arrayBuffer());
  if (sourceImage.byteLength > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error("Social image source exceeds the size limit");
  }

  const jpeg = await sharp(sourceImage, {
    failOn: "warning",
    limitInputPixels: 40_000_000,
  })
    .rotate()
    .resize({
      width: 900,
      height: 900,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 84 })
    .toBuffer();

  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

async function prepareSocialCardImages(
  imageUrls: string[],
  requestUrl: string,
) {
  const results = await Promise.allSettled(
    imageUrls.map((imageUrl) => prepareImageForSatori(imageUrl, requestUrl)),
  );

  return results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
}

function errorResponse(status: 404 | 500, message: string) {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": status === 404 ? "public, max-age=60" : "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind, id } = await params;

  if (!isSocialCardKind(kind) || !id) {
    return errorResponse(404, "Social image not found");
  }

  return imageGeneration.runExclusive(() =>
    generateSocialCard(request, kind, id),
  );
}

async function generateSocialCard(
  request: Request,
  kind: SocialCardKind,
  id: string,
) {
  try {
    if (kind === "cultivar") {
      const cultivar = await getPublicCultivarSocialCardData(id);
      if (!cultivar) return errorResponse(404, "Social image not found");

      let imageUrl: string | undefined;
      for (const source of cultivar.imageUrls) {
        imageUrl = await prepareImageForSatori(source, request.url).catch(
          () => undefined,
        );
        if (imageUrl) break;
      }
      const { searchParams } = new URL(request.url);
      const sheet = searchParams.get("layout") === "sheet";

      return await renderSocialCard(
        <CultivarSocialCard
          title={cultivar.title}
          ahsListing={cultivar.ahsListing}
          extraDetails={cultivar.extraDetails}
          imageUrl={imageUrl}
          variant={searchParams.get("variant") === "print" ? "print" : "share"}
          sheet={sheet}
        />,
        !imageUrl && cultivar.imageUrls.length > 0
          ? { "Cache-Control": "no-store" }
          : getPublicCloudflareCacheHeaders({
              "Cache-Control": "public, max-age=300",
            }),
        await getFonts(),
        sheet,
      );
    }

    const publicData = await getPublicSocialCardData(kind, id);
    const imageUrls = await prepareSocialCardImages(
      publicData.imageUrls,
      request.url,
    );
    const data = { ...publicData, imageUrls };

    return await renderSocialCard(
      <PublicSocialCard data={data} />,
      {
        "Cache-Control": "public, max-age=300",
        "Cloudflare-CDN-Cache-Control":
          "public, max-age=900, stale-while-revalidate=86400, stale-if-error=86400",
      },
      (await getFonts()).filter((font) => font.weight === 400),
    );
  } catch (error) {
    if (getErrorCode(error) === "NOT_FOUND") {
      return errorResponse(404, "Social image not found");
    }

    reportError({
      error,
      context: {
        source: "public-social-card",
        kind,
        id,
      },
    });

    return errorResponse(500, "Failed to generate social image");
  }
}
