"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getCatalogImporterMembershipPath } from "@/lib/catalog-importer-membership";
import {
  savedPlaygroundSelection,
  startPlaygroundPublication,
} from "@/app/(public)/playground/_lib/playground-publication";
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
  const [error, setError] = useState<string | null>(null);
  const canImport = listings.length > 0 && !storageError;
  if (!canImport && !member) return null;
  const selection = canImport ? savedPlaygroundSelection() : undefined;
  const count = selection?.length ?? listings.length;
  function open() {
    try {
      if (
        JSON.stringify(selection) !== JSON.stringify(savedPlaygroundSelection())
      ) {
        setError("Your selection changed. Check it in Playground.");
        return;
      }
      router.push(
        getCatalogImporterMembershipPath(
          startPlaygroundPublication({ fresh: restart }),
        ),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not open Playground. Check your browser storage and try again.",
      );
    }
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {canImport && (
        <Button type="button" variant="outline" onClick={open}>
          {restart
            ? "Start a new review"
            : `Import from Playground · ${count.toLocaleString()} ${selection ? "selected " : ""}${count === 1 ? "listing" : "listings"}`}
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
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
