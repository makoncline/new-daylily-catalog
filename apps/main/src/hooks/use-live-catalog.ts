"use client";

import { useSearchParams } from "next/navigation";

export function useLiveCatalog() {
  return useSearchParams()?.get("live") === "1";
}
