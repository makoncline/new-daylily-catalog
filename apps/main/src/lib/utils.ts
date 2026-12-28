import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { type AhsListing } from "@prisma/client";
import type { AhsDisplayListing } from "@/lib/utils/ahs-display";

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format a price to a currency string
 * @param price - The price to format
 * @returns The formatted price string
 */
export function formatPrice(price: number): string {
  return USD_FORMATTER.format(price);
}

export function formatInquirySubtotal(
  items: readonly { price: number | null; quantity: number }[],
) {
  let total = 0;
  for (const { price, quantity } of items) {
    if (price === null) return "Price not provided";
    total += price * quantity;
  }
  return formatPrice(total);
}

export function formatCartDescription(description?: string | null) {
  const text = description?.trim().replace(/\s+/g, " ");
  const preview = text?.match(/^.{1,120}/u)?.[0];
  return preview && preview !== text ? `${preview.trimEnd()}…` : preview;
}

// Types for the result object with discriminated union
type Success<T> = {
  data: T;
  error: null;
};

type Failure<E> = {
  data: null;
  error: E;
};

type Result<T, E = Error> = Success<T> | Failure<E>;

/**
 * Safely extracts an error code from any error object
 * @param error Any error object
 * @returns The error code as a string, or undefined if no code exists
 */
export function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) {
    return undefined;
  }

  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && code.length > 0) {
    return code;
  }

  if (typeof code === "number" || typeof code === "bigint") {
    return String(code);
  }

  return undefined;
}

// Main wrapper function
export async function tryCatch<T, E = Error>(
  promise: Promise<T>,
): Promise<Result<T, E>> {
  try {
    const data = await promise;
    return { data, error: null };
  } catch (error) {
    return { data: null, error: error as E };
  }
}

export async function uploadFileWithProgress({
  presignedUrl,
  contentType,
  contentMd5,
  file,
  onProgress,
}: {
  presignedUrl: string;
  contentType?: string;
  contentMd5?: string;
  file: Blob;
  onProgress: (pct: number) => void;
}) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("Upload failed"));
    });
    xhr.addEventListener("error", () => reject(new Error("Upload failed")));
    xhr.open("PUT", presignedUrl);
    xhr.setRequestHeader("Content-Type", contentType ?? file.type);
    if (contentMd5) xhr.setRequestHeader("Content-MD5", contentMd5);
    xhr.send(file);
  });
}

export function formatAhsListingSummary(
  ahs: Partial<AhsListing> | AhsDisplayListing | null,
): string | null {
  return formatAhsSummary(ahs, true);
}

export function getListingCardDescription(
  description: string | null | undefined,
  cultivar: AhsDisplayListing | null,
) {
  const text = description?.trim();
  if (text) return text;
  return formatAhsListingSummaryForCard(cultivar);
}

export function formatAhsListingSummaryForCard(
  ahs: Partial<AhsListing> | AhsDisplayListing | null,
): string | null {
  return formatAhsSummary(ahs, false);
}

function formatAhsSummary(
  ahs: Partial<AhsListing> | AhsDisplayListing | null,
  includeIdentity: boolean,
): string | null {
  if (!ahs) return null;

  const parts: string[] = [];

  const lead = includeIdentity ? getAhsIdentityLine(ahs) : ahs.color;
  if (lead) parts.push(lead);

  pushJoined(parts, [
    ahs.scapeHeight ? `height ${ahs.scapeHeight}` : null,
    ahs.bloomSize ? `bloom ${ahs.bloomSize}` : null,
  ]);

  pushJoined(parts, [
    ahs.bloomSeason ? `season ${ahs.bloomSeason}` : null,
    ahs.bloomHabit,
  ]);

  pushJoined(parts, [ahs.foliageType, ahs.ploidy]);

  pushJoined(parts, [
    ahs.budcount ? `${ahs.budcount} buds` : null,
    ahs.branches ? `${ahs.branches} branches` : null,
  ]);

  pushJoined(parts, [includeIdentity ? ahs.color : null, ahs.form]);

  if (ahs.parentage) {
    parts.push(`(${ahs.parentage})`);
  }

  const summary = parts.filter(Boolean).join(", ");
  return summary || null;
}

export function formatHybridizerAndYear(
  cultivar: {
    hybridizer?: string | null;
    year?: string | number | null;
  } | null,
) {
  const name = cultivar?.hybridizer?.trim();
  return [name?.toLowerCase() === "unknown" ? null : name, cultivar?.year]
    .filter(Boolean)
    .join(", ");
}

function getAhsIdentityLine(ahs: Partial<AhsListing>) {
  const details = formatHybridizerAndYear(ahs);

  if (ahs.name && details) {
    return `${ahs.name} (${details})`;
  }

  if (ahs.name) {
    return ahs.name;
  }

  return details ? `(${details})` : null;
}

function pushJoined(
  target: string[],
  values: Array<string | null | undefined>,
) {
  const joined = values.filter(Boolean).join(", ");
  if (joined) {
    target.push(joined);
  }
}
