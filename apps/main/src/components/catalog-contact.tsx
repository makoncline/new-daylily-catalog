"use client";

import type { ReactNode } from "react";
import { MessageCircle, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";

export function CatalogContact({
  itemCount,
  showTopButton = false,
  open,
  onOpenChange,
  onContact,
  children,
  cartLabel,
}: {
  itemCount: number;
  showTopButton?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onContact?: (source: "top" | "floating") => void;
  children: ReactNode;
  cartLabel?: string;
}) {
  const count = itemCount
    ? ` (${itemCount} ${itemCount === 1 ? "item" : "items"})`
    : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {showTopButton && (
        <Button
          type="button"
          className="w-full sm:w-auto"
          onClick={() => {
            onContact?.("top");
            onOpenChange(true);
          }}
        >
          <MessageCircle aria-hidden="true" />
          <span>Contact Seller{count}</span>
        </Button>
      )}
      <DialogTrigger asChild>
        <Button
          type="button"
          className="fixed right-4 bottom-[calc(2.5rem+env(safe-area-inset-bottom))] z-40 flex items-center gap-2 rounded-full shadow-md max-sm:min-h-11 max-sm:min-w-11"
          onClick={() => onContact?.("floating")}
          aria-label={
            cartLabel ??
            (itemCount
              ? `Contact seller and view cart${count}`
              : "Contact seller")
          }
        >
          {itemCount > 0 ? (
            <>
              <ShoppingCart className="size-5" aria-hidden="true" />
              <div className="bg-primary-foreground/30 h-4 w-px" />
              <span>{itemCount > 99 ? "99+" : itemCount}</span>
            </>
          ) : (
            <MessageCircle className="size-5" aria-hidden="true" />
          )}
        </Button>
      </DialogTrigger>
      {children}
    </Dialog>
  );
}
