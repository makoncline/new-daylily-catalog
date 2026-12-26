"use client";

import type { ComponentProps } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";

export function CurrencyInput({ value, ...props }: ComponentProps<"input">) {
  return (
    <InputGroup data-disabled={props.disabled}>
      {!String(value).trimStart().startsWith("$") && (
        <InputGroupAddon aria-hidden="true">$</InputGroupAddon>
      )}
      <InputGroupInput
        type="text"
        inputMode="decimal"
        value={value}
        {...props}
      />
    </InputGroup>
  );
}
