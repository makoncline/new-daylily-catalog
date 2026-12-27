import type { CultivarNameMatchResult } from "@/lib/catalog-importer";

export async function requestCultivarMatches({
  cultivarReferenceIds,
  includeCandidates,
  names,
  retryTransientFailure = false,
  signal,
}: {
  cultivarReferenceIds?: Array<string | null>;
  includeCandidates: boolean;
  names: string[];
  retryTransientFailure?: boolean;
  signal?: AbortSignal;
}) {
  const request = {
    body: JSON.stringify({
      cultivarReferenceIds,
      includeCandidates,
      names,
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  };
  const send = () => fetch("/api/v1/cultivars/match", request);
  let response = await send().catch((error: unknown) => {
    if (retryTransientFailure && error instanceof TypeError) return null;
    throw error;
  });
  if (
    !response ||
    (retryTransientFailure &&
      [502, 503, 504].includes(response.status) &&
      !response.headers.has("Retry-After"))
  ) {
    signal?.throwIfAborted();
    response = await send();
  }

  const payload = (await response.json()) as {
    error?: string;
    message?: string;
    results?: CultivarNameMatchResult[];
  };

  if (!response.ok || !payload.results) {
    throw new Error(
      payload.message ?? payload.error ?? "Cultivar matching failed.",
    );
  }

  return payload.results;
}
