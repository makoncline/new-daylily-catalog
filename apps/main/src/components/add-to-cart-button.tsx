"use client";

import { useCart } from "@/hooks/use-cart";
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
  variant = "secondary",
  className = "",
}: AddToCartButtonProps) {
  const { items, addItem } = useCart(listing.userId);
  const quantity = items.find((item) => item.id === listing.id)?.quantity ?? 0;
  const [isAdding, setIsAdding] = useState(false);

  const handleAddToCart = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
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

    // Show toast notification
    toast.success("Added to cart", {
      description: `${listing.title} has been added to your cart.`,
    });

    setTimeout(() => {
      setIsAdding(false);
    }, 1000);
  };

  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      className={cn("h-10 gap-1.5", className)}
      onClick={handleAddToCart}
      disabled={isAdding}
      aria-label={
        quantity
          ? `${listing.title} is already in cart`
          : `Add ${listing.title} to cart`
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
