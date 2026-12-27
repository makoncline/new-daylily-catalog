"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { capturePosthogEvent } from "@/lib/analytics/posthog";

interface SellerIntentLinkProps {
  className?: string;
  children: ReactNode;
  entrySurface: string;
  ctaId: string;
  ctaLabel: string;
  sourcePageType?: string;
  sourcePath?: string;
  cultivar?: { name: string; id: string };
}

export function SellerIntentLink({
  className,
  children,
  entrySurface,
  ctaId,
  ctaLabel,
  sourcePageType,
  sourcePath,
  cultivar,
}: SellerIntentLinkProps) {
  const playground = SUBSCRIPTION_CONFIG.PATHS.GROWER_PREVIEW;
  const href = cultivar
    ? `${playground}?${new URLSearchParams({ flower: cultivar.name, reference: cultivar.id })}`
    : playground;
  const trackSellerIntent = () => {
    const resolvedSourcePath =
      sourcePath ?? globalThis.location?.pathname ?? "/";
    const resolvedSourcePageType = sourcePageType ?? "public";

    capturePosthogEvent("seller_cta_clicked", {
      entry_surface: entrySurface,
      source_page_type: resolvedSourcePageType,
      source_path: resolvedSourcePath,
      cta_id: ctaId,
      cta_label: ctaLabel,
      target_path: playground,
    });
  };

  return (
    <Link href={href} className={className} onClick={trackSellerIntent}>
      {children}
    </Link>
  );
}
