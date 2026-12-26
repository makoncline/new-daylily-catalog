"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { parseCatalogPriceAmount } from "@/lib/catalog-importer";
import { listingFormSchema } from "@/types/schemas/listing";
import { useManagedFormSave } from "@/hooks/use-managed-form-save";
import { useFormCommit } from "@/hooks/use-form-commit";
import { useZodForm } from "@/hooks/use-zod-form";
import { useConfirmableAsyncAction } from "@/hooks/use-confirmable-async-action";
import {
  getErrorMessage,
  normalizeError,
  reportError,
} from "@/lib/error-utils";
import { STATUS } from "@/config/constants";
import type {
  ListCollectionItem,
  ListingCollectionItem,
} from "@/app/dashboard/_lib/dashboard-db/collections";

import { isConflictError } from "@/trpc/is-conflict-error";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";

export interface ListingFormProps {
  listingId: string;
  openDeleteOnMount?: boolean;
  onDelete: () => void;
  onSave: () => void;
  onPendingChangesChange?: (hasPendingChanges: boolean) => void;
  formRef?: RefObject<ListingFormHandle | null>;
}

type ListingFormSaveReason = "manual" | "close" | "navigate";

export interface ListingFormHandle {
  saveChanges: (reason: ListingFormSaveReason) => Promise<boolean>;
  hasPendingChanges: () => boolean;
}

// Keep the typed text until save so intermediate edits such as "12." survive.
const listingEditorSchema = listingFormSchema.extend({
  price: listingFormSchema.shape.price
    .or(z.string())
    .transform((value, ctx) => {
      if (typeof value !== "string") return value;
      if (value === "") return null;
      const amount = parseCatalogPriceAmount(value);
      const [, fraction = ""] = value.trim().split(".");
      if (
        amount === null ||
        !Number.isSafeInteger(Math.round(amount * 100)) ||
        !amount.toFixed(2).endsWith(`.${fraction.padEnd(2, "0")}`)
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Enter a price like 12 or 12.50, or leave it blank.",
        });
        return z.NEVER;
      }
      return amount;
    }),
});

export type ListingEditorData = z.input<typeof listingEditorSchema>;

function toFormValues(
  listing: ListingCollectionItem,
  draftPrice?: ListingEditorData["price"],
): ListingEditorData {
  // Reset controlled fields with explicit nulls. Undefined can revive an old default.
  const values: ListingEditorData = listingFormSchema.parse({
    ...listing,
    status: listing.status === STATUS.HIDDEN ? STATUS.HIDDEN : null,
  });
  // Compare equal amounts in the draft’s format. Keep partial input distinct.
  if (typeof draftPrice === "string") {
    const parsed = listingEditorSchema.shape.price.safeParse(draftPrice);
    if (parsed.success && parsed.data === values.price)
      values.price = draftPrice;
  }
  return values;
}

function listingUpdate(
  draft: ListingEditorData,
  previous: ListingCollectionItem,
) {
  const data = listingEditorSchema.parse(draft);
  const saved = toFormValues(previous);
  for (const key of [
    "price",
    "description",
    "privateNote",
    "status",
  ] as const) {
    if (data[key] === null && saved[key] === null) data[key] = undefined;
  }
  return data;
}

export function useListingFormController({
  listingId,
  openDeleteOnMount,
  listing,
  onDelete,
  onSave,
  onPendingChangesChange,
  formRef,
}: {
  listingId: string;
  openDeleteOnMount?: boolean;
  listing: ListingCollectionItem;
  onDelete: () => void;
  onSave: () => void;
  onPendingChangesChange?: (hasPendingChanges: boolean) => void;
  formRef?: RefObject<ListingFormHandle | null>;
}) {
  const {
    deleteListing,
    updateListing,
    loadMissingListing,
    listingsCollection,
    changeListingMembership,
  } = useDashboardDb();
  const [isSaving, setIsSaving] = useState(false);
  const form = useZodForm({
    schema: listingEditorSchema,
    defaultValues: toFormValues(listing),
  });
  const {
    committed,
    hasRemoteChange,
    setHasRemoteChange,
    hasFieldChanges,
    hasPendingChanges,
    markNeedsParentCommit,
    needsParentCommit,
    reset,
    rebase,
    saveFields,
  } = useFormCommit(form, listing, (row) =>
    toFormValues(row, form.getValues("price")),
  );
  // Equivalent price text can change the Save button without changing dirtyFields.
  form.watch("price");
  const { dirtyFields } = form.formState;
  const {
    isDialogOpen: isDeleteDialogOpen,
    isPending: isDeletePending,
    openDialog: openDeleteDialog,
    runAction: confirmDelete,
    setIsDialogOpen: setIsDeleteDialogOpen,
  } = useConfirmableAsyncAction({
    action: async () => {
      await deleteListing({ id: listing.id });
      onDelete();
    },
    onSuccess: () => {
      toast.success("Listing deleted successfully");
    },
    onError: (error) => {
      toast.error("Failed to delete listing", {
        description: getErrorMessage(error),
      });
      reportError({
        error: normalizeError(error),
        context: { source: "ListingForm" },
      });
    },
  });
  useEffect(() => {
    if (openDeleteOnMount) openDeleteDialog();
  }, [openDeleteOnMount, openDeleteDialog]);
  const isBusy = isSaving || isDeletePending;

  const [priceFocused, setPriceFocused] = useState(false);
  const [cultivarUpdate, setCultivarUpdate] =
    useState<ListingCollectionItem | null>(null);
  const handleCultivarMutation = useCallback(
    (updated: ListingCollectionItem) => {
      setCultivarUpdate(updated);
      markNeedsParentCommit();
    },
    [markNeedsParentCommit],
  );

  const applyRefresh = useCallback(
    (editingPrice: boolean) => {
      if (isSaving || hasRemoteChange) return;
      const latest =
        cultivarUpdate?.id === listing.id &&
        new Date(cultivarUpdate.updatedAt) > new Date(listing.updatedAt)
          ? cultivarUpdate
          : listing;
      const saved = committed.current;
      if (new Date(latest.updatedAt) <= new Date(saved.updatedAt)) return;
      // A keystroke can temporarily match either price. Keep the original version until blur or Save.
      if (editingPrice && latest.price !== saved.price) {
        const draft = listingEditorSchema.shape.price.safeParse(
          form.getValues("price"),
        );
        if (
          !draft.success ||
          (draft.data !== saved.price && draft.data !== latest.price)
        )
          setHasRemoteChange(true);
        return;
      }
      const hadEdits = hasFieldChanges();
      rebase(latest);
      // A matching refresh advances the version without changing any inputs.
      if (hadEdits && !hasFieldChanges())
        form.reset(form.getValues(), { keepIsValid: true });
    },
    [
      committed,
      cultivarUpdate,
      form,
      hasFieldChanges,
      hasRemoteChange,
      isSaving,
      listing,
      rebase,
      setHasRemoteChange,
    ],
  );

  useEffect(() => {
    applyRefresh(priceFocused);
  }, [applyRefresh, priceFocused]);

  const { saveChanges } = useManagedFormSave<
    ListingFormSaveReason,
    ListingFormHandle
  >({
    formRef,
    hasPendingChanges,
    save: useCallback(
      async (reason: ListingFormSaveReason): Promise<boolean> => {
        // Enter can submit without blurring the input.
        if (reason === "manual" && priceFocused) applyRefresh(false);
        const values = form.getValues();
        const hasFields = hasFieldChanges();
        if (hasRemoteChange && !hasFields) return false;
        if (hasFields) {
          const valid =
            reason === "navigate"
              ? listingEditorSchema.safeParse(values).success
              : await form.trigger(undefined, { shouldFocus: true });
          if (!valid) return false;
        }

        const shouldUpdateUi = reason !== "navigate";
        if (shouldUpdateUi) {
          setIsSaving(true);
        }

        try {
          const complete = await saveFields(
            listing,
            (data, expectedUpdatedAt) =>
              updateListing({
                id: listing.id,
                expectedUpdatedAt,
                data: listingUpdate(data, committed.current),
              }),
          );
          if (!complete) return false;
          if (hasFields || reason === "manual") toast.success("Changes saved");
          if (reason === "manual") {
            onSave();
          }
          return true;
        } catch (error) {
          if (isConflictError(error)) {
            setHasRemoteChange(true);
          }
          if (shouldUpdateUi) {
            toast.error("Failed to save changes", {
              description: getErrorMessage(error),
            });
            reportError({
              error: normalizeError(error),
              context: { source: "ListingForm", reason },
            });
          }
          return false;
        } finally {
          if (shouldUpdateUi) {
            setIsSaving(false);
          }
        }
      },
      [
        applyRefresh,
        priceFocused,
        updateListing,
        committed,
        form,
        listing,
        hasFieldChanges,
        hasRemoteChange,
        onSave,
        setHasRemoteChange,
        saveFields,
      ],
    ),
  });

  useEffect(() => {
    const notifyPendingChanges = () => {
      onPendingChangesChange?.(hasPendingChanges());
    };

    notifyPendingChanges();
    const subscription = form.watch(notifyPendingChanges);
    return () => subscription.unsubscribe();
  }, [
    dirtyFields,
    form,
    hasPendingChanges,
    needsParentCommit,
    onPendingChangesChange,
  ]);

  const discardDraftAndLoadLatest = useCallback(async () => {
    setIsSaving(true);
    try {
      await loadMissingListing(listingId);
      const latest = listingsCollection.get(listingId);
      if (!latest) throw new Error("Listing not found.");
      reset(latest);
    } catch (error) {
      toast.error("Failed to load the latest listing", {
        description: getErrorMessage(error),
      });
    } finally {
      setIsSaving(false);
    }
  }, [listingsCollection, loadMissingListing, listingId, reset]);

  async function onSubmit() {
    await saveChanges("manual");
  }

  const handleUpdateLists = async (
    lists: ListCollectionItem[],
    present: boolean,
  ) => {
    if (!lists.length) return;
    setIsSaving(true);
    try {
      await changeListingMembership({
        listingId,
        lists: lists.map(({ id, updatedAt }) => ({
          id,
          expectedUpdatedAt: new Date(updatedAt).toISOString(),
        })),
        present,
      });
      markNeedsParentCommit();
      toast.success("Lists updated");
    } catch (error) {
      toast.error("Failed to update lists", {
        description: getErrorMessage(error),
      });
      reportError({
        error: normalizeError(error),
        context: { source: "ListingForm" },
      });
    } finally {
      setIsSaving(false);
    }
  };

  return {
    confirmDelete,
    form,
    handleUpdateLists,
    hasPendingChanges,
    isBusy,
    isSaving,
    isDeleteDialogOpen,
    markNeedsParentCommit,
    handleCultivarMutation,
    setPriceFocused,
    hasRemoteChange,
    discardDraftAndLoadLatest,
    onSubmit,
    openDeleteDialog,
    setIsDeleteDialogOpen,
  };
}
