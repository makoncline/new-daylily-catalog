"use client";

import { useCart } from "@/hooks/use-cart";
import { useCatalogCaptureBlock } from "@/components/private-catalog";
import { Button } from "@/components/ui/button";
import { ShoppingCart, Plus } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { cn, formatCartDescription } from "@/lib/utils";

interface AddToCartButtonProps {
  listing: {
    id: string;
    title: string;
    description?: string | null;
    price: number | null;
    userId: string;
  };
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg" | "icon";
  className?: string;
}

export function AddToCartButton({
  listing,
  variant,
  className,
}: AddToCartButtonProps) {
  const { items, addItem } = useCart(listing.userId);
  const quantity = items.find((item) => item.id === listing.id)?.quantity ?? 0;
  const [isAdding, setIsAdding] = useState(false);

  const handleAddToCart = () => {
    setIsAdding(true);

    addItem({
      id: listing.id,
      title: listing.title,
      publicDescription: formatCartDescription(listing.description),
      price: listing.price,
      quantity: 1,
      listingId: listing.id,
      userId: listing.userId,
    });

    toast.success("Added to cart", {
      description: `${listing.title} has been added to your cart.`,
    });

    setTimeout(() => {
      setIsAdding(false);
    }, 1000);
  };

  return (
    <AddToCartAction
      title={listing.title}
      quantity={quantity}
      onAdd={handleAddToCart}
      disabled={isAdding}
      variant={variant}
      className={className}
    />
  );
}

export function AddToCartAction({
  title,
  quantity,
  onAdd,
  disabled,
  variant = "secondary",
  className,
}: Pick<AddToCartButtonProps, "variant" | "className"> & {
  title: string;
  quantity: number;
  onAdd: () => void;
  disabled?: boolean;
}) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    onAdd();
  };

  return (
    <Button
      type="button"
      data-sentry-element={
        useCatalogCaptureBlock() ? "PreviewCartToggle" : undefined
      }
      variant={variant}
      size="sm"
      className={cn("h-10 gap-1.5", className)}
      onClick={handleClick}
      disabled={disabled}
      aria-label={
        quantity ? `${title} is already in cart` : `Add ${title} to cart`
      }
      aria-description={
        quantity ? `${quantity} in cart. Add one more.` : undefined
      }
    >
      {quantity ? (
        <>
          {quantity} in cart <Plus />
        </>
      ) : (
        <>
          <ShoppingCart /> Add to cart
        </>
      )}
    </Button>
  );
}
