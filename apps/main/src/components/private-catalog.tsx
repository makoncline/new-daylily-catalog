"use client";

import { createContext, useContext, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

// Radix portals keep React context but render outside the protected DOM subtree.
const CaptureBlock = createContext<string | undefined>(undefined);
// eslint-disable-next-line shadcn/no-unknown-classes -- PostHog and Sentry use these selectors to exclude private content.
export const catalogCaptureBlock = "ph-no-capture sentry-block";

export function useCatalogCaptureBlock() {
  return useContext(CaptureBlock);
}

export function PrivateCatalog({ className, ...props }: ComponentProps<"div">) {
  return (
    <CaptureBlock.Provider value={catalogCaptureBlock}>
      <div className={cn(className, catalogCaptureBlock)} {...props} />
    </CaptureBlock.Provider>
  );
}
