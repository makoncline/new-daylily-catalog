"use client";

import { Controller, type UseFormReturn } from "react-hook-form";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CurrencyInput } from "@/components/currency-input";
import { useAutoResizeTextArea } from "@/hooks/use-auto-resize-textarea";
import type { ListingEditorData } from "@/components/forms/use-listing-form";
import { STATUS } from "@/config/constants";

type ListingFieldsProps<Price = ListingEditorData["price"]> = {
  form: UseFormReturn<Omit<ListingEditorData, "price"> & { price?: Price }>;
  disabled: boolean;
};

export function ListingNameField<Price>({
  form,
  disabled,
}: ListingFieldsProps<Price>) {
  return (
    <Controller
      control={form.control}
      name="title"
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
          <FieldLabel htmlFor="listing-name">Name</FieldLabel>
          <Input
            {...field}
            id="listing-name"
            value={field.value ?? ""}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            aria-describedby={
              fieldState.invalid
                ? "listing-name-description listing-name-error"
                : "listing-name-description"
            }
          />
          <FieldDescription id="listing-name-description">
            Required. This is the name of your listing.
          </FieldDescription>
          <FieldError id="listing-name-error" errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

export function ListingDetailsFields({
  form,
  disabled,
  onPriceFocusChange,
}: ListingFieldsProps & { onPriceFocusChange: (focused: boolean) => void }) {
  const { textAreaRef, adjustHeight } = useAutoResizeTextArea();
  const setPrice = (value: ListingEditorData["price"]) =>
    form.setValue("price", value, { shouldDirty: true, shouldValidate: true });
  return (
    <>
      <Controller
        control={form.control}
        name="description"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
            <FieldLabel htmlFor="listing-description">Description</FieldLabel>
            <Textarea
              {...field}
              ref={(element) => {
                field.ref(element);
                textAreaRef.current = element;
              }}
              id="listing-description"
              rows={4}
              value={field.value ?? ""}
              onChange={(event) => {
                field.onChange(event);
                adjustHeight();
              }}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
              aria-describedby={
                fieldState.invalid
                  ? "listing-description-help listing-description-error"
                  : "listing-description-help"
              }
            />
            <FieldDescription id="listing-description-help">
              Optional. This description is visible to everyone.
            </FieldDescription>
            <FieldError
              id="listing-description-error"
              errors={[fieldState.error]}
            />
          </Field>
        )}
      />
      <Controller
        control={form.control}
        name="price"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
            <FieldLabel htmlFor="listing-price">Price</FieldLabel>
            <CurrencyInput
              {...field}
              value={
                typeof field.value === "object"
                  ? field.value.rejectedPaste
                  : (field.value ?? "")
              }
              id="listing-price"
              onChange={(event) => setPrice(event.target.value)}
              onFocus={() => onPriceFocusChange(true)}
              onBlur={() => {
                field.onBlur();
                onPriceFocusChange(false);
              }}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text");
                if (!/[\r\n\t]/.test(text)) return;
                event.preventDefault();
                const input = event.currentTarget;
                const cell = text.replace(/(?:\r\n?|\n)$/, "");
                if (!cell.trim() || /[\r\n\t]/.test(cell)) {
                  setPrice({ rejectedPaste: input.value });
                  return;
                }
                input.setRangeText(
                  cell,
                  input.selectionStart!,
                  input.selectionEnd!,
                  "end",
                );
                setPrice(input.value);
              }}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
              aria-describedby={
                fieldState.invalid
                  ? "listing-price-help listing-price-error"
                  : "listing-price-help"
              }
            />
            <FieldDescription id="listing-price-help">
              Optional. Price in whole dollars (no cents).
            </FieldDescription>
            <FieldError id="listing-price-error" errors={[fieldState.error]} />
          </Field>
        )}
      />
      <Controller
        control={form.control}
        name="status"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
            <FieldLabel htmlFor="listing-status">Status</FieldLabel>
            <Select
              onValueChange={(value) =>
                field.onChange(
                  value === "published" ? STATUS.PUBLISHED : STATUS.HIDDEN,
                )
              }
              value={
                field.value === STATUS.HIDDEN ? STATUS.HIDDEN : "published"
              }
              disabled={disabled}
            >
              <SelectTrigger
                ref={field.ref}
                onBlur={field.onBlur}
                id="listing-status"
                aria-invalid={fieldState.invalid}
                aria-describedby={
                  fieldState.invalid
                    ? "listing-status-help listing-status-error"
                    : "listing-status-help"
                }
              >
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="published">Published</SelectItem>
                  <SelectItem value={STATUS.HIDDEN}>Hidden</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription id="listing-status-help">
              Hidden listings are not visible to the public.
            </FieldDescription>
            <FieldError id="listing-status-error" errors={[fieldState.error]} />
          </Field>
        )}
      />
      <Controller
        control={form.control}
        name="privateNote"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
            <FieldLabel htmlFor="listing-private-note">
              Private Notes
            </FieldLabel>
            <Textarea
              {...field}
              id="listing-private-note"
              value={field.value ?? ""}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
              aria-describedby={
                fieldState.invalid
                  ? "listing-private-note-help listing-private-note-error"
                  : "listing-private-note-help"
              }
            />
            <FieldDescription id="listing-private-note-help">
              Optional. Only you can see this note.
            </FieldDescription>
            <FieldError
              id="listing-private-note-error"
              errors={[fieldState.error]}
            />
          </Field>
        )}
      />
    </>
  );
}
