"use client";

import Link from "next/link";
import { ArrowRight, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SellerIntentLink } from "@/components/seller-intent-link";
import { H1, Muted } from "@/components/typography";
import { type RouterOutputs } from "@/trpc/react";
import { CultivarShareImageButton } from "@/components/cultivar-share-image-button";

type CultivarPageOutput = NonNullable<
  RouterOutputs["public"]["getCultivarPage"]
>;
type CultivarSummary = CultivarPageOutput["summary"];

interface CultivarSummaryPanelProps {
  summary: CultivarSummary;
  cultivarId: string;
  gardensCount: number;
  cultivarSegment: string;
}

export function CultivarSummaryPanel({
  summary,
  cultivarId,
  gardensCount,
  cultivarSegment,
}: CultivarSummaryPanelProps) {
  const secondaryLineParts = [summary.hybridizer, summary.year].filter(Boolean);

  const onShare = async () => {
    const shareData = {
      title: summary.name,
      text: `Browse ${summary.name} listings and specs.`,
      url: window.location.href,
    };

    if (navigator.share) {
      await navigator.share(shareData);
      return;
    }

    await navigator.clipboard.writeText(window.location.href);
  };

  return (
    <section
      id="cultivar-summary"
      aria-label="Cultivar summary"
      className="space-y-5"
    >
      <div className="space-y-2">
        <H1 className="text-[clamp(30px,5vw,64px)]">{summary.name}</H1>

        {secondaryLineParts.length > 0 && (
          <Muted className="text-lg">({secondaryLineParts.join(", ")})</Muted>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {gardensCount > 0 ? (
          <Button asChild size="lg" className="min-w-64 justify-between">
            <Link href="#offers">
              <span>
                Available from {gardensCount}{" "}
                {gardensCount === 1 ? "catalog" : "catalogs"}
              </span>
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        ) : (
          <Muted id="offers" className="mr-auto">
            No listings yet
          </Muted>
        )}

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => void onShare()}
        >
          <Share2 className="size-4" />
          <span className="sr-only">Share cultivar page</span>
        </Button>
        <CultivarShareImageButton
          cultivarName={summary.name}
          segment={cultivarSegment}
          compact
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-sm">
        Grow this daylily?
        <SellerIntentLink
          className="text-primary inline-flex min-h-11 items-center gap-1 font-medium underline underline-offset-4"
          entrySurface="cultivar_page_inline_cta"
          sourcePageType="cultivar"
          sourcePath={`/cultivar/${cultivarSegment}`}
          cultivar={{ name: summary.name, id: cultivarId }}
          ctaId="cultivar-inline-preview-listing"
          ctaLabel="Preview my listing"
        >
          Preview my listing
          <ArrowRight className="size-4" aria-hidden="true" />
        </SellerIntentLink>
      </div>
    </section>
  );
}
