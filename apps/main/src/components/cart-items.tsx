import { useId } from "react";
import { MinusCircle, PlusCircle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPrice, formatInquirySubtotal } from "@/lib/utils";
import type { CartItem } from "@/types";

type CartDisplayItem = Pick<
  CartItem,
  "id" | "title" | "price" | "quantity" | "publicDescription"
> & { listingHref?: string };

interface CartActions {
  onQuantityChange: (id: string, quantity: number) => void;
  onRemove: (id: string) => void;
}

export function CartItems({
  items,
  inquiryItem,
  onQuantityChange,
  onRemove,
}: CartActions & {
  items: readonly CartDisplayItem[];
  inquiryItem?: CartDisplayItem;
}) {
  if (!inquiryItem && items.length === 0) return null;
  const request = inquiryItem ? [inquiryItem, ...items] : items;
  return (
    <div className="border-border space-y-3 rounded-md border p-4">
      {inquiryItem && (
        <div>
          <h3 className="mb-2 font-medium">About this listing</h3>
          <CartItemDetails item={inquiryItem} />
        </div>
      )}
      {items.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-medium">Cart Items</h3>
          <div className="space-y-3">
            {items.map((item) => (
              <CartItemRow
                key={item.id}
                item={item}
                onQuantityChange={onQuantityChange}
                onRemove={onRemove}
              />
            ))}
          </div>
          <div className="border-border flex items-center justify-between border-t pt-2">
            <span className="font-medium">
              {inquiryItem ? "Request subtotal:" : "Subtotal:"}
            </span>
            <span className="font-medium">
              {formatInquirySubtotal(request)}
            </span>
          </div>
          <p className="text-muted-foreground text-xs">
            This is an estimated subtotal. Final pricing, shipping, and handling
            costs may vary and will be determined by the seller.
          </p>
        </div>
      )}
    </div>
  );
}

function CartItemDetails({ item }: { item: CartDisplayItem }) {
  return (
    <>
      <p className="font-medium">{item.title}</p>
      {item.publicDescription &&
        (item.listingHref ? (
          <a
            href={item.listingHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground line-clamp-2 text-sm underline underline-offset-2"
          >
            {item.publicDescription}
          </a>
        ) : (
          <p className="text-muted-foreground line-clamp-2 text-sm">
            {item.publicDescription}
          </p>
        ))}
      <p className="text-muted-foreground text-sm">
        {item.price === null ? "Price not provided" : formatPrice(item.price)}
      </p>
    </>
  );
}

function CartItemRow({
  item,
  onQuantityChange,
  onRemove,
}: CartActions & { item: CartDisplayItem }) {
  const detailsId = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <div id={detailsId} className="min-w-0 flex-1 wrap-anywhere">
        <CartItemDetails item={item} />
      </div>

      <div
        className="flex items-center gap-2"
        onMouseDown={(event) => {
          // Keep email focus. Canceling pointerdown also cancels taps in WebKit.
          event.preventDefault();
        }}
      >
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7"
          onClick={() => onQuantityChange(item.id, item.quantity - 1)}
          aria-describedby={detailsId}
          data-sentry-element="DecreaseCartQuantity"
          aria-label={`Decrease quantity for ${item.title}`}
        >
          <MinusCircle className="size-4" />
        </Button>

        <span className="w-6 text-center">{item.quantity}</span>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7"
          onClick={() => onQuantityChange(item.id, item.quantity + 1)}
          aria-describedby={detailsId}
          data-sentry-element="IncreaseCartQuantity"
          aria-label={`Increase quantity for ${item.title}`}
        >
          <PlusCircle className="size-4" />
        </Button>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="ml-2 size-7"
          onClick={() => onRemove(item.id)}
          aria-describedby={detailsId}
          data-sentry-element="RemoveCartItem"
          aria-label={`Remove ${item.title} from cart`}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    </div>
  );
}
