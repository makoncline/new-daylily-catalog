"use client";

import { useState, useLayoutEffect, useRef } from "react";
import { PlaygroundShareDialog } from "./playground-share-dialog";
import type { usePlaygroundViewer } from "./playground-import";
import { AhsListingLinkPanel } from "./ahs-listing-link-panel";
import { Button } from "@/components/ui/button";
import { useForm, useWatch } from "react-hook-form";
import { ArrowLeft, ChevronsUpDown, ExternalLink, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ListingNameField } from "@/components/forms/listing-details-fields";
import { Textarea } from "@/components/ui/textarea";
import { useAutoResizeTextArea } from "@/hooks/use-auto-resize-textarea";
import {
  listingFormSchema,
  type ListingFormData,
} from "@/types/schemas/listing";
import { zodResolver } from "@hookform/resolvers/zod";
import { useUnsavedChangesGuard } from "@/hooks/use-unsaved-changes-guard";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldTitle,
  FieldError,
} from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TempListCultivarSearch } from "./temp-list-cultivar-search";
import { CatalogListSelect } from "./catalog-list-select";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import {
  getCandidateAhsDisplayListing,
  getCultivarImage,
} from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
import {
  MAX_LISTS_PER_PLAYGROUND_FLOWER,
  tempListingInputSchema,
  type TempListing,
} from "../_lib/temp-list";
import { toCultivarRouteSegment } from "@/lib/utils/cultivar-utils";
import { formatAhsListingSummaryForCard } from "@/lib/utils";

export function TempListEditor({
  listing,
  initialMatch,
  listOptions,
  storageError,
  onClose,
  viewerState,
  selectedCount,
  guest,
  trackPrepared,
  onSignIn,
  checkoutDisabled,
  onSave,
  onRemove,
}: {
  listing: TempListing;
  initialMatch: CultivarMatchCandidate | null;
  listOptions: string[];
  storageError: string | null;
  onClose: () => void;
  viewerState: ReturnType<typeof usePlaygroundViewer>["state"];
  selectedCount?: number;
  guest: boolean;
  trackPrepared: ReturnType<typeof usePlaygroundViewer>["trackPrepared"];
  checkoutDisabled: boolean;
  onSignIn: () => void;
  onSave: (
    listing: TempListing,
    match: CultivarMatchCandidate | null,
    publish: boolean,
  ) => void;
  onRemove?: () => void;
}) {
  const [draft, setDraft] = useState(listing);
  const { textAreaRef, adjustHeight } = useAutoResizeTextArea();
  const form = useForm<ListingFormData>({
    resolver: zodResolver(
      listingFormSchema.extend({
        title: tempListingInputSchema.shape.name.optional(),
        description: tempListingInputSchema.shape.description
          .nullable()
          .optional(),
        privateNote: tempListingInputSchema.shape.privateNote
          .nullable()
          .optional(),
      }),
    ),
    defaultValues: {
      title: listing.name,
      price: listing.price,
      description: listing.description,
      privateNote: listing.privateNote,
    },
  });
  const description = form.register("description");
  const name = useWatch({ control: form.control, name: "title" });
  const price = useWatch({ control: form.control, name: "price" });
  const backRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const previousScroll = window.scrollY;
    window.scrollTo(0, 0);
    backRef.current?.focus({ preventScroll: true });
    return () => window.scrollTo(0, previousScroll);
  }, []);
  const dirty =
    form.formState.isDirty ||
    draft.cultivarReferenceId !== listing.cultivarReferenceId ||
    JSON.stringify(draft.lists ?? []) !== JSON.stringify(listing.lists ?? []);
  const { confirmDiscard } = useUnsavedChangesGuard(() => dirty);
  function closeEditor() {
    if (confirmDiscard()) onClose();
  }

  const [match, setMatch] = useState(initialMatch);
  const linkedAhs = match ? getCandidateAhsDisplayListing(match) : null;
  const [selectingCultivar, setSelectingCultivar] = useState(false);

  const saveChanges = (publish: boolean) =>
    form.handleSubmit((values) => {
      if (!values.title?.trim()) return;
      onSave(
        {
          ...draft,
          name: values.title.trim(),
          price: values.price ?? null,
          description: values.description ?? "",
          privateNote: values.privateNote ?? "",
          cultivarReferenceId:
            match?.cultivarReferenceId ?? draft.cultivarReferenceId,
        },
        match,
        publish,
      );
    });

  return (
    <section
      aria-label="Edit listing"
      className="mx-auto w-full max-w-3xl pb-8"
    >
      <PageHeader heading="Edit Listing">
        <Button
          ref={backRef}
          type="button"
          variant="outline"
          onClick={closeEditor}
        >
          <ArrowLeft aria-hidden="true" data-icon="inline-start" />
          Back to catalog
        </Button>
      </PageHeader>
      <form className="flex flex-col gap-6" onSubmit={saveChanges(false)}>
        <FieldGroup>
          <ListingNameField form={form} disabled={false} />
          <Field data-invalid={Boolean(form.formState.errors.price)}>
            <FieldLabel htmlFor="temp-price">Price</FieldLabel>
            <InputGroup>
              <InputGroupAddon aria-hidden="true">$</InputGroupAddon>
              <InputGroupInput
                id="temp-price"
                aria-invalid={Boolean(form.formState.errors.price)}
                aria-describedby={
                  form.formState.errors.price ? "temp-price-error" : undefined
                }
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={price ?? ""}
                onChange={(event) =>
                  form.setValue(
                    "price",
                    event.target.value === ""
                      ? null
                      : Number(event.target.value),
                    { shouldDirty: true },
                  )
                }
              />
            </InputGroup>
            <FieldError
              id="temp-price-error"
              errors={[form.formState.errors.price]}
            />
          </Field>
          <Field data-invalid={Boolean(form.formState.errors.description)}>
            <FieldLabel htmlFor="temp-description">Description</FieldLabel>
            <Textarea
              id="temp-description"
              {...description}
              placeholder={
                formatAhsListingSummaryForCard(linkedAhs)
                  ? "Leave blank to use the cultivar description."
                  : undefined
              }
              rows={4}
              onInput={adjustHeight}
              ref={(element) => {
                description.ref(element);
                textAreaRef.current = element;
              }}
              aria-invalid={Boolean(form.formState.errors.description)}
              aria-describedby={
                form.formState.errors.description
                  ? "temp-description-error"
                  : undefined
              }
            />
            <FieldError
              id="temp-description-error"
              errors={[form.formState.errors.description]}
            />
          </Field>
          <Field data-invalid={Boolean(form.formState.errors.privateNote)}>
            <FieldLabel htmlFor="temp-privateNote">Private Notes</FieldLabel>
            <Textarea
              id="temp-privateNote"
              {...form.register("privateNote")}
              aria-invalid={Boolean(form.formState.errors.privateNote)}
              aria-describedby={
                form.formState.errors.privateNote
                  ? "temp-privateNote-error"
                  : undefined
              }
            />
            <FieldError
              id="temp-privateNote-error"
              errors={[form.formState.errors.privateNote]}
            />
          </Field>
          <Field>
            <FieldTitle>Lists</FieldTitle>
            <CatalogListSelect
              maxSelected={MAX_LISTS_PER_PLAYGROUND_FLOWER}
              inline={false}
              label="Lists"
              options={[
                ...new Set([...listOptions, ...(draft.lists ?? [])]),
              ].sort()}
              values={draft.lists ?? []}
              onChange={(lists) => setDraft({ ...draft, lists })}
            />
          </Field>
          {viewerState && (
            <Field>
              <FieldTitle>Your photos</FieldTitle>
              {viewerState === "pro" ? (
                <div className="text-muted-foreground text-sm">
                  Upload photos to saved listings in your catalog.{" "}
                  <a
                    className="text-primary inline-flex items-center gap-1 underline underline-offset-4"
                    href="/dashboard/listings"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage photos in Dashboard{" "}
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </div>
              ) : (
                <PlaygroundShareDialog
                  photos
                  selectedCount={selectedCount}
                  dirty={dirty}
                  disabled={checkoutDisabled || !name?.trim()}
                  hasPrices={price != null}
                  guest={guest}
                  trackPrepared={trackPrepared}
                  onSignIn={
                    viewerState === "anonymous" && !dirty ? onSignIn : undefined
                  }
                  onPublish={() => void saveChanges(true)()}
                />
              )}
            </Field>
          )}
          <Field>
            <FieldTitle>Link to Daylily Database Listing</FieldTitle>
            <AhsListingLinkPanel
              listingName={name ?? null}
              hasLink={Boolean(draft.cultivarReferenceId)}
              linkedAhs={linkedAhs}
              cultivarReferenceImage={getCultivarImage(match)}
              cultivarHref={
                match
                  ? `/cultivar/${toCultivarRouteSegment(match.normalizedName)}`
                  : null
              }
              onSyncName={() => {
                if (match)
                  form.setValue("title", match.displayName, {
                    shouldDirty: true,
                  });
              }}
              onUnlink={() => {
                setMatch(null);
                setDraft({ ...draft, cultivarReferenceId: null });
              }}
            >
              <Dialog
                open={selectingCultivar}
                onOpenChange={setSelectingCultivar}
              >
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full justify-between"
                  >
                    Select Daylily Database listing…
                    <ChevronsUpDown aria-hidden="true" />
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Select Daylily Database Listing</DialogTitle>
                    <DialogDescription className="sr-only">
                      Search by cultivar name to link the cultivar image and
                      details.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="max-h-96 overflow-y-auto">
                    <TempListCultivarSearch
                      disabled={false}
                      onSelect={(candidate) => {
                        setMatch(candidate);
                        setDraft({
                          ...draft,
                          cultivarReferenceId: candidate.cultivarReferenceId,
                        });
                        setSelectingCultivar(false);
                      }}
                    />
                  </div>
                </DialogContent>
              </Dialog>
            </AhsListingLinkPanel>
          </Field>
          {draft.extraFields?.length ? (
            <section
              aria-label="Imported columns"
              className="flex flex-col gap-3"
            >
              <h3 className="font-semibold">
                Imported columns (download only)
              </h3>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                {draft.extraFields.map(({ label, value }) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground break-words">
                      {label}
                    </dt>
                    <dd className="break-words whitespace-pre-wrap">
                      {value || "—"}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          {storageError ? (
            <p role="alert" className="text-destructive text-sm">
              {storageError}
            </p>
          ) : null}
          {onRemove ? (
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={onRemove}
            >
              <Trash2 aria-hidden="true" />
              Remove listing
            </Button>
          ) : null}
        </FieldGroup>
        <div className="bg-background sticky bottom-0 z-30 flex items-center justify-end gap-3 border-t py-3">
          <Button type="submit" disabled={!name?.trim()}>
            Save Changes
          </Button>
        </div>
      </form>
    </section>
  );
}
