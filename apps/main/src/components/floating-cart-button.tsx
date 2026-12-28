"use client";

import { getPublicGardenName } from "@/lib/profile-content";
import { useCart } from "@/hooks/use-cart";
import { CatalogContact } from "@/components/catalog-contact";
import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { ContactForm } from "@/components/contact-form";
import { type CartItem } from "@/types";
import { useState } from "react";

interface FloatingCartButtonProps {
  userId: string;
  userName?: string;
  showTopButton?: boolean;
  onContactClick?: () => void;
  inquiryItem?: CartItem;
}

export function FloatingCartButton({
  userId,
  userName,
  showTopButton = false,
  onContactClick,
  inquiryItem,
}: FloatingCartButtonProps) {
  const { items, itemCount } = useCart(userId);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [includeInquiryItem, setIncludeInquiryItem] = useState(false);

  return (
    <CatalogContact
      open={isDialogOpen}
      onOpenChange={setIsDialogOpen}
      itemCount={itemCount}
      showTopButton={showTopButton}
      onContact={(source) => {
        setIncludeInquiryItem(
          source === "top" &&
            !items.some((item) => item.listingId === inquiryItem?.listingId),
        );
        onContactClick?.();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[500px]">
        <DialogTitle>
          Contact {getPublicGardenName(userName, "seller")}
          {itemCount > 0 &&
            ` (${itemCount} ${itemCount === 1 ? "item" : "items"} in cart)`}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Ask the seller about availability, shipping, pickup, or anything else
          you need to know.
        </DialogDescription>
        <ContactForm
          userId={userId}
          inquiryItem={includeInquiryItem ? inquiryItem : undefined}
          onSubmitSuccess={() => setIsDialogOpen(false)}
        />
      </DialogContent>
    </CatalogContact>
  );
}
