import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";

export function PlaygroundProPrice() {
  return (
    <div className="text-muted-foreground text-sm">
      <p className="text-foreground font-medium">
        Pro · {SUBSCRIPTION_CONFIG.OFFER.MONTHLY_USD}/month or{" "}
        {SUBSCRIPTION_CONFIG.OFFER.ANNUAL_USD}/year
      </p>
      <p>After checkout, choose what to publish.</p>
    </div>
  );
}
