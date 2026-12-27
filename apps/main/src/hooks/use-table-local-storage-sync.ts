"use client";

import * as React from "react";
import { type VisibilityState } from "@tanstack/react-table";
import { z } from "zod";

const localStorageStateSchema = z.object({
  columnVisibility: z.record(z.string(), z.boolean()).optional(),
  columnOrder: z.array(z.string()).optional(),
});

const TABLE_LOCAL_STORAGE_VERSION = "v1";

export function getTableLocalStorageKey(storageKey: string) {
  return `table-state-${storageKey}:${TABLE_LOCAL_STORAGE_VERSION}`;
}

export function useLocalStorageInitialTableState({
  storageKey,
}: {
  storageKey: string;
}) {
  const [state] = React.useState(() => {
    if (typeof window === "undefined") return {};

    let data: unknown;
    try {
      const item = localStorage.getItem(getTableLocalStorageKey(storageKey));
      if (!item) return {};
      data = JSON.parse(item) as unknown;
    } catch {
      // Do not overwrite preferences that this tab could not read.
      return null;
    }
    const parsed = localStorageStateSchema.safeParse(data);
    if (!parsed.success) {
      console.error("Invalid table state in localStorage", parsed.error);
      return {};
    }
    return parsed.data;
  });

  return {
    columnVisibility: state?.columnVisibility,
    columnOrder: state?.columnOrder,
    meta: {
      storageKey: state === null ? undefined : storageKey,
    },
  };
}

export function useTableLocalStorageSync(state: {
  columnVisibility: VisibilityState;
  columnOrder: string[];
  meta?: {
    storageKey?: string;
  };
}) {
  React.useEffect(() => {
    if (!state.meta?.storageKey) return;

    const data = {
      columnVisibility: state.columnVisibility,
      columnOrder: state.columnOrder,
    };
    const parsed = localStorageStateSchema.safeParse(data);
    if (!parsed.success) {
      console.error("Invalid table state in localStorage", parsed.error);
      return;
    }

    try {
      localStorage.setItem(
        getTableLocalStorageKey(state.meta.storageKey),
        JSON.stringify(parsed.data),
      );
    } catch {
      // Keep the current layout in memory when browser storage is full or blocked.
    }
  }, [state.columnVisibility, state.columnOrder, state.meta?.storageKey]);
}
