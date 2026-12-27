import * as React from "react";
import { PRO_FEATURES } from "@/config/constants";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { cn } from "@/lib/utils";

const ProUpgrade = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<"section">
>(({ className, ...props }, ref) => (
  <section
    ref={ref}
    data-slot="pro-upgrade"
    className={cn("flex flex-col gap-6", className)}
    {...props}
  />
));
ProUpgrade.displayName = "ProUpgrade";

function ProUpgradeHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="pro-upgrade-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  );
}

function ProUpgradeTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      data-slot="pro-upgrade-title"
      className={cn(
        "text-2xl leading-tight font-semibold tracking-tight sm:text-3xl",
        className,
      )}
      {...props}
    />
  );
}

function ProUpgradeDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="pro-upgrade-description"
      className={cn(
        "text-muted-foreground max-w-2xl text-sm leading-relaxed sm:text-base",
        className,
      )}
      {...props}
    />
  );
}

function ProUpgradeContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="pro-upgrade-content"
      className={cn(
        "grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,1fr)] lg:items-end",
        className,
      )}
      {...props}
    />
  );
}

function ProUpgradeDetails({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="pro-upgrade-details"
      className={cn("flex min-w-0 flex-col gap-3", className)}
      {...props}
    />
  );
}

function ProUpgradeSubtitle({
  className,
  ...props
}: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="pro-upgrade-subtitle"
      className={cn("text-base font-semibold tracking-tight", className)}
      {...props}
    />
  );
}

function ProUpgradeFeatures({
  className,
  ...props
}: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="pro-upgrade-features"
      className={cn("grid gap-2 text-sm", className)}
      {...props}
    />
  );
}

function ProUpgradeFeature({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="pro-upgrade-feature"
      className={cn("flex items-center gap-2", className)}
      {...props}
    />
  );
}

function ProUpgradeActions({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="pro-upgrade-actions"
      className={cn("flex min-w-0 flex-col justify-center gap-3", className)}
      {...props}
    />
  );
}

function ProUpgradeOffer({
  children,
  details,
  stacked = false,
  hasPrices = true,
}: {
  children: React.ReactNode;
  details?: React.ReactNode;
  stacked?: boolean;
  hasPrices?: boolean;
}) {
  const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;
  return (
    <ProUpgradeContent className={stacked ? "gap-5 lg:grid-cols-1" : undefined}>
      <ProUpgradeDetails>
        <ProUpgradeFeatures className="gap-3">
          {PRO_FEATURES.map(({ id, icon: Icon, text }) => (
            <ProUpgradeFeature key={id} className="items-start gap-3">
              <Icon
                aria-hidden="true"
                className="text-primary mt-0.5 size-4 shrink-0"
              />
              {id === "buyer-requests" && !hasPrices
                ? "Add prices to get buyer requests by email"
                : text}
            </ProUpgradeFeature>
          ))}
        </ProUpgradeFeatures>
      </ProUpgradeDetails>
      <ProUpgradeActions className={stacked ? "border-t pt-4" : undefined}>
        <div className="space-y-1 text-sm">
          <p className="font-semibold">
            Pro · {MONTHLY_USD}/month or {ANNUAL_USD}/year
          </p>
          {details}
        </div>
        {children}
      </ProUpgradeActions>
    </ProUpgradeContent>
  );
}

export {
  ProUpgrade,
  ProUpgradeOffer,
  ProUpgradeActions,
  ProUpgradeContent,
  ProUpgradeDescription,
  ProUpgradeDetails,
  ProUpgradeFeature,
  ProUpgradeFeatures,
  ProUpgradeHeader,
  ProUpgradeSubtitle,
  ProUpgradeTitle,
};
