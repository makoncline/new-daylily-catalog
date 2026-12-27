"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getCatalogImporterMembershipPath } from "@/lib/catalog-importer-membership";
import { startPlaygroundPublication } from "@/app/(public)/playground/_lib/playground-publication";
import {
  subscribeToTempList,
  getTempListSnapshot,
  getTempListServerSnapshot,
} from "@/app/(public)/playground/_lib/temp-list-store";

export function PlaygroundSource({
  restart = false,
  member = false,
}: {
  restart?: boolean;
  member?: boolean;
}) {
  const { listings, storageError } = useSyncExternalStore(
    subscribeToTempList,
    getTempListSnapshot,
    getTempListServerSnapshot,
  );
  const router = useRouter();
  const [error, setError] = useState(false);
  const canImport = listings.length > 0 && !storageError;
  if (!canImport && !member) return null;
  function open() {
    try {
      router.push(
        getCatalogImporterMembershipPath(
          startPlaygroundPublication({ fresh: restart }),
        ),
      );
    } catch {
      setError(true);
    }
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {canImport && (
        <Button type="button" variant="outline" onClick={open}>
          {restart
            ? "Start a new review"
            : `Import from Playground · ${listings.length.toLocaleString()} ${listings.length === 1 ? "listing" : "listings"}`}
        </Button>
      )}
      {member && (
        <>
          <Button asChild variant={canImport ? "link" : "outline"}>
            <Link href="/playground">Open Playground</Link>
          </Button>
          {!canImport && (
            <span className="text-muted-foreground text-sm">
              Make a temporary list or print sale cards.
            </span>
          )}
        </>
      )}
      {error && (
        <p role="alert">
          Could not open Playground. Check your browser storage and try again.
        </p>
      )}
    </div>
  );
}
