"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useCart } from "@/hooks/use-cart";
import { formatCartDescription } from "@/lib/utils";
import { useLiveCatalog } from "@/hooks/use-live-catalog";
import { useCustomerInfo } from "@/hooks/use-customer-info";
import {
  MAX_INQUIRY_ITEMS,
  type CartItem,
  type ContactFormWithCartData,
  type InquiryItem,
  contactFormWithCartSchema,
} from "@/types";
import { api, TRPCReactProvider } from "@/trpc/react";
import { CartItems } from "@/components/cart-items";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { getPublicListingPath } from "@/lib/public-catalog-url-state";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  getErrorMessage,
  normalizeError,
  reportError,
} from "@/lib/error-utils";

interface ContactFormProps {
  userId: string;
  inquiryItem?: CartItem;
  onSubmitSuccess?: () => void;
}

function toInquiryItem(item: CartItem): InquiryItem {
  const { id, listingId, userId, title, price, quantity } = item;
  return { id, listingId, userId, title, price, quantity };
}

function toCartDisplayItem(item: CartItem, live: boolean) {
  const { id, title, price, quantity, publicDescription, userId, listingId } =
    item;
  const details = { id, title, price, quantity };
  if (!userId || !listingId || typeof publicDescription !== "string") {
    return details;
  }

  return {
    ...details,
    publicDescription,
    listingHref: getPublicListingPath({
      sellerSlug: encodeURIComponent(userId),
      listingId: encodeURIComponent(listingId),
      listingSlug: null,
      live,
    }),
  };
}

export function ContactForm({
  userId,
  inquiryItem,
  onSubmitSuccess,
}: ContactFormProps) {
  return (
    <TRPCReactProvider>
      <ContactFormContent
        userId={userId}
        inquiryItem={inquiryItem}
        onSubmitSuccess={onSubmitSuccess}
      />
    </TRPCReactProvider>
  );
}

function useInquiryCart(userId: string, selected?: CartItem) {
  const { items: saved, ...controls } = useCart(userId);
  const live = useLiveCatalog();
  const direct =
    selected && !saved.some((item) => item.listingId === selected.listingId)
      ? selected
      : undefined;
  const requested = direct ? [...saved, direct] : saved;
  const overLimit = saved.length > MAX_INQUIRY_ITEMS;
  const checkPrices = requested.length > 0 && !overLimit;
  const prices = api.public.getCartListings.useQuery(
    { userId, listingIds: requested.map((item) => item.listingId) },
    {
      enabled: checkPrices,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      retry: 1,
    },
  );
  const waiting =
    checkPrices && (prices.isFetching || !prices.data || prices.isError);
  const current = new Map(prices.data?.map((row) => [row.id, row]));
  function refresh(item: CartItem) {
    if (!checkPrices) return item;
    if (waiting) return;
    const row = current.get(item.listingId);
    if (!row) return;
    return {
      ...item,
      title: row.title,
      price: row.price,
      publicDescription: formatCartDescription(row.description),
    };
  }
  const unavailable =
    checkPrices && !waiting
      ? requested.filter((item) => !current.has(item.listingId))
      : [];
  const items = saved.map(refresh).filter((item) => item !== undefined);
  const inquiryItem = direct && refresh(direct);
  return {
    ...controls,
    items,
    inquiryItem,
    live,
    waiting,
    overLimit,
    unavailable,
    direct,
    failed: prices.isError && !prices.isFetching,
    retry: prices.refetch,
  };
}

function ContactFormContent({
  userId,
  inquiryItem: selected,
  onSubmitSuccess,
}: ContactFormProps) {
  const {
    items,
    inquiryItem,
    direct,
    live,
    overLimit,
    waiting,
    unavailable,
    failed,
    retry,
    updateQuantity,
    removeItem,
    clearCart,
  } = useInquiryCart(userId, selected);
  const { customerInfo, updateCustomerInfo } = useCustomerInfo();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showClearCartDialog, setShowClearCartDialog] = useState(false);
  const hasItems = Boolean(inquiryItem) || items.length > 0;

  const sendMessage = api.public.sendMessage.useMutation({
    onSuccess: () => {
      toast.success("Message sent", {
        description: "Your message has been sent successfully.",
      });

      // Show dialog if cart has items
      if (items.length > 0) {
        setShowClearCartDialog(true);
      } else if (onSubmitSuccess) {
        onSubmitSuccess();
      }
    },
    onError: (error, errorInfo) => {
      toast.error("Error sending message", {
        description: getErrorMessage(error),
      });
      const code = (error as { data?: { code?: string } }).data?.code;
      if (code !== "BAD_REQUEST") {
        reportError({
          error: normalizeError(error),
          context: { source: "ContactForm", errorInfo },
        });
      }
    },
    onSettled: () => {
      setIsSubmitting(false);
    },
  });

  const form = useForm<ContactFormWithCartData>({
    resolver: zodResolver(contactFormWithCartSchema),
    defaultValues: {
      email: customerInfo.email ?? "",
      name: customerInfo.name ?? "",
      message: "",
      userId,
      hasItems,
    },
    mode: "onChange",
  });

  const { isValid, isSubmitted } = form.formState;

  // Update form when customerInfo changes (on initial load)
  useEffect(() => {
    if (customerInfo.email) {
      form.setValue("email", customerInfo.email, { shouldValidate: true });
    }
    if (customerInfo.name) {
      form.setValue("name", customerInfo.name, { shouldValidate: true });
    }
  }, [customerInfo, form]);

  // Update form when cart items change
  useEffect(() => {
    form.setValue("hasItems", hasItems, {
      shouldDirty: false,
      shouldTouch: false,
      shouldValidate: true,
    });
  }, [hasItems, form]);

  const onSubmit = (data: ContactFormWithCartData) => {
    if (waiting || overLimit) return;
    setIsSubmitting(true);

    // Save customer info to local storage
    updateCustomerInfo({
      email: data.email,
      name: data.name ?? "",
    });

    // Send the message
    sendMessage.mutate({
      userId: data.userId,
      customerEmail: data.email,
      customerName: data.name ?? "",
      message: data.message ?? "",
      items: items.map(toInquiryItem),
      inquiryItem: inquiryItem ? toInquiryItem(inquiryItem) : undefined,
    });
  };

  const handleKeepCart = () => {
    setShowClearCartDialog(false);
    if (onSubmitSuccess) {
      onSubmitSuccess();
    }
  };

  const handleClearCart = () => {
    clearCart();
    setShowClearCartDialog(false);
    if (onSubmitSuccess) {
      onSubmitSuccess();
    }
  };

  return (
    <>
      <div className="space-y-6">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="email"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      placeholder="your@email.com"
                      {...field}
                    />
                  </FormControl>
                  {(fieldState.isTouched || isSubmitted) && <FormMessage />}
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name (optional)</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="name"
                      placeholder="Your name"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="message"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {hasItems || waiting ? "Message (optional)" : "Message"}
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Enter your message here"
                      className="min-h-[100px]"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {waiting &&
              (failed ? (
                <p role="alert" className="text-sm">
                  Could not check prices.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => void retry()}
                  >
                    Try again
                  </button>
                </p>
              ) : (
                <p role="status" className="text-sm">
                  Checking current prices…
                </p>
              ))}
            {overLimit && (
              <p role="alert" className="text-sm">
                Keep up to {MAX_INQUIRY_ITEMS} flowers in each request.
              </p>
            )}
            {unavailable.map((item) => (
              <div key={item.id} className="text-sm" role="status">
                {item.title} is no longer listed. It won’t be sent.{" "}
                {item !== direct && (
                  <button
                    className="underline"
                    type="button"
                    onClick={() => removeItem(item.id)}
                  >
                    Remove from cart
                  </button>
                )}
              </div>
            ))}
            <CartItems
              inquiryItem={inquiryItem && toCartDisplayItem(inquiryItem, live)}
              items={items.map((item) => toCartDisplayItem(item, live))}
              onQuantityChange={updateQuantity}
              onRemove={removeItem}
            />

            <Button
              type="submit"
              className="w-full"
              disabled={waiting || overLimit || isSubmitting || !isValid}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Sending…
                </>
              ) : (
                "Send Message"
              )}
            </Button>
          </form>
        </Form>
      </div>

      <AlertDialog
        open={showClearCartDialog}
        onOpenChange={setShowClearCartDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Your message has been sent</AlertDialogTitle>
            <AlertDialogDescription>
              Would you like to clear your cart or keep these items for later?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleKeepCart}>
              Keep Cart
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleClearCart}>
              Clear Cart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
