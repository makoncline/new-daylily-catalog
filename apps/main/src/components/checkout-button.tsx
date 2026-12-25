"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { usePro } from "@/hooks/use-pro";

interface CheckoutButtonProps
  extends Omit<React.ComponentProps<typeof Button>, "onClick" | "disabled"> {
  children?: React.ReactNode;
  onCheckout?: () => void;
}

export function CheckoutButton({
  children,
  onCheckout,
  variant = "gradient",
  ...props
}: CheckoutButtonProps) {
  const { isPending, sendToCheckout } = usePro();
  const [isNavigating, startTransition] = useTransition();
  const pending = isPending || isNavigating;

  return (
    <Button
      variant={variant}
      type="button"
      onClick={
        onCheckout
          ? () => startTransition(onCheckout)
          : () => void sendToCheckout()
      }
      disabled={pending}
      {...props}
    >
      <Sparkles className="mr-2 size-4" />
      {children ??
        (pending ? "Loading..." : SUBSCRIPTION_CONFIG.COPY.CTA.UPGRADE_TO_PRO)}
    </Button>
  );
}
