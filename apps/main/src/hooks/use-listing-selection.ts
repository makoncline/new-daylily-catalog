"use client";

import { useState } from "react";
import {
  functionalUpdate,
  type RowSelectionState,
  type Updater,
} from "@tanstack/react-table";

export function useListingSelection() {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [viewingSelected, setViewingSelected] = useState(false);

  function changeSelection(
    updater: Updater<RowSelectionState>,
    firstPage: () => void,
  ) {
    const next = functionalUpdate(updater, rowSelection);
    setRowSelection(next);
    if (!Object.values(next).some(Boolean)) setViewingSelected(false);
    if (viewingSelected) firstPage();
  }

  return {
    rowSelection,
    viewingSelected,
    changeSelection,
    toggleSelectedView: () => setViewingSelected(!viewingSelected),
  };
}
