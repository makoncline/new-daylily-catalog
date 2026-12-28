"use client";

import { useContext } from "react";
import { Pencil } from "lucide-react";
import { AddToCartAction } from "@/components/add-to-cart-button";
import { ListingCardAction, ListingCardView } from "@/components/listing-card";
import {
  ListingDetails,
  type ListingViewProps,
} from "@/components/listing-display";
import { ListingDialog } from "@/components/view-listing-dialog";
import type { TempPreviewRow } from "../_lib/temp-list";
import { FirstPrice } from "./first-playground-price";

type PreviewCart = {
  quantity: number;
  onAdd: () => void;
};

function getListingView({
  title,
  description,
  price,
  lists,
  images,
  match,
  ahsListing,
}: TempPreviewRow): ListingViewProps {
  return {
    listing: {
      title,
      description,
      price,
      lists,
      images,
      cultivarReference: match
        ? { normalizedName: match.normalizedName }
        : null,
      cultivarReferenceImage: images[0] ?? null,
    },
    displayAhsListing: ahsListing,
  };
}

export function PlaygroundListingCard({
  row,
  onOpen,
  disabled,
  priority,
  cart,
}: {
  row: TempPreviewRow;
  onOpen: () => void;
  disabled?: boolean;
  priority?: boolean;
  cart?: PreviewCart;
}) {
  const firstPrice = useContext(FirstPrice);
  return (
    <ListingCardView
      {...getListingView(row)}
      priority={priority}
      priceRef={(node) => {
        if (node && !cart && row.price !== null && row.price > 0)
          return firstPrice?.watch(node, row.listing.id);
      }}
      cartAction={
        cart && (
          <AddToCartAction title={row.title} {...cart} disabled={disabled} />
        )
      }
      footer={
        !cart && (
          <span
            aria-hidden="true"
            className="text-primary flex h-10 items-center gap-1.5 text-sm font-medium"
          >
            <Pencil className="size-3" /> Edit
          </span>
        )
      }
    >
      <ListingCardAction
        data-sentry-element={cart ? "ViewCatalogListing" : "EditCatalogListing"}
        aria-label={`${cart ? "View" : "Edit"} ${row.title}`}
        disabled={disabled}
        onClick={onOpen}
      />
    </ListingCardView>
  );
}

export function PlaygroundListingDialog({
  row,
  onClose,
  cart,
}: {
  row: TempPreviewRow;
  onClose: () => void;
  cart: PreviewCart;
}) {
  return (
    <ListingDialog title={`View ${row.title}`} onClose={onClose}>
      <ListingDetails
        {...getListingView(row)}
        cartAction={<AddToCartAction title={row.title} {...cart} />}
      />
    </ListingDialog>
  );
}
