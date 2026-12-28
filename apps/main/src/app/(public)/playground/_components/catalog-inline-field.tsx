"use client";

import { useContext, useId, useRef, useState } from "react";
import { FirstPrice } from "./first-playground-price";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatPrice } from "@/lib/utils";

export interface CatalogInlineFieldProps {
  value: string;
  fallback?: string;
  listingId?: string;
  label: string;
  field: "title" | "price" | "description" | "privateNote";
  onSave: (value: string) => string | null;
  priceErrorRef?: React.RefCallback<HTMLSpanElement>;
  disabled?: boolean;
  className?: string;
}

export function CatalogInlineField({
  value,
  fallback,
  label,
  listingId,
  field,
  onSave,
  priceErrorRef,
  disabled = false,
  className,
}: CatalogInlineFieldProps) {
  const firstPrice = useContext(FirstPrice);
  const numeric = field === "price";
  const multiline = field === "description" || field === "privateNote";
  const [error, setError] = useState<string | null>(null);
  const [initialValue, setInitialValue] = useState<string | null>(null);
  const [draft, setDraft] = useState(value);
  const changed = draft !== initialValue && draft !== value;
  const conflict = changed && value !== initialValue;
  const cancelRef = useRef(false);
  const restoreFocusRef = useRef(false);
  const errorId = useId();
  const width = multiline ? "w-60" : numeric ? "w-24" : "w-48";

  function commit(
    event: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>,
    restoreFocus = false,
  ) {
    if (cancelRef.current) return;
    if (event.currentTarget.validity.badInput) {
      setError("Enter a number.");
      return;
    }
    if (conflict) {
      setError("Changed in another tab.");
      return;
    }
    const failure = changed ? onSave(draft) : null;
    if (failure) {
      setError(failure);
      return;
    }
    setError(null);
    restoreFocusRef.current = restoreFocus;
    setInitialValue(null);
  }

  function cancelEdit() {
    cancelRef.current = true;
    restoreFocusRef.current = true;
    setInitialValue(null);
  }

  if (initialValue === null) {
    const text = numeric && value ? formatPrice(Number(value)) : value.trim();
    return (
      <button
        type="button"
        ref={(node) => {
          if (node && restoreFocusRef.current) {
            node.focus();
            restoreFocusRef.current = false;
          }
          if (node && numeric && listingId && Number(value) > 0 && !disabled)
            return firstPrice?.watch(node, listingId);
        }}
        data-sentry-element="CatalogField"
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          cancelRef.current = false;
          setDraft(value);
          setError(null);
          setInitialValue(value);
        }}
        title={text || (fallback ?? label)}
        className={cn(
          "hover:bg-accent focus-visible:ring-ring min-h-10 cursor-text rounded-sm px-2 py-1.5 text-left text-sm leading-5 transition-colors outline-none focus-visible:ring-1 disabled:cursor-default disabled:opacity-50",
          width,
          numeric && "text-right tabular-nums",
          !multiline && !numeric && "font-medium",
          className,
        )}
      >
        <span
          className={cn(
            "break-words",
            multiline ? "line-clamp-2 whitespace-pre-wrap" : "block truncate",
          )}
        >
          {text || (
            <span className="text-muted-foreground">{fallback ?? "—"}</span>
          )}
        </span>
      </button>
    );
  }

  const props = {
    "data-slot": "catalog-inline-field",
    "data-sentry-element": "EditCatalogField",
    "aria-label": label,
    "aria-invalid": Boolean(error),
    "aria-describedby": error ? errorId : undefined,
    value: draft,
    autoFocus: true,
    disabled,
    onFocus: (
      event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => event.currentTarget.select(),
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      setDraft(event.target.value);
      setError(null);
    },
    onBlur: commit,
    onKeyDown: (
      event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
      } else if (
        event.key === "Enter" &&
        (!multiline || event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault();
        commit(event, true);
      }
    },
  };

  return (
    <div className={cn("flex flex-col gap-0.5", width, className)}>
      {multiline ? (
        <Textarea {...props} rows={2} className="h-12 resize-none" />
      ) : (
        <Input
          {...props}
          type={numeric ? "number" : "text"}
          inputMode={numeric ? "decimal" : undefined}
          min={numeric ? 0 : undefined}
          step={numeric ? "any" : undefined}
        />
      )}
      {error ? (
        <span
          ref={numeric ? priceErrorRef : undefined}
          id={errorId}
          role="alert"
          className="text-destructive px-2 text-xs leading-4"
        >
          {error}
        </span>
      ) : null}
      {error && (numeric || conflict) && (
        <button
          type="button"
          className="text-primary min-h-10 text-sm underline underline-offset-4"
          onClick={cancelEdit}
        >
          Revert
        </button>
      )}
    </div>
  );
}
