"use client";

import { useState } from "react";
import {
  functionalUpdate,
  type RowSelectionState,
  type Updater,
} from "@tanstack/react-table";

export function useListingSelection(
  initialSelection?: () => RowSelectionState,
) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(
    initialSelection ?? {},
  );
  const [viewingSelected, setViewingSelected] = useState(() =>
    Object.values(rowSelection).some(Boolean),
  );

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
    clearSelection() {
      setRowSelection({});
      setViewingSelected(false);
    },
    changeSelection,
    toggleSelectedView: () => setViewingSelected(!viewingSelected),
  };
}
