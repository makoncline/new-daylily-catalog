import { type RouterOutputs } from "@/trpc/react";
import { CultivarGallery } from "./cultivar-gallery";
import { CultivarSummaryPanel } from "./cultivar-summary-panel";
import { CultivarQuickSpecs } from "./cultivar-quick-specs";

type CultivarPageOutput = NonNullable<
  RouterOutputs["public"]["getCultivarPage"]
>;

interface CultivarHeroSectionProps {
  cultivarPage: CultivarPageOutput;
  cultivarSegment: string;
}

export function CultivarHeroSection({
  cultivarPage,
  cultivarSegment,
}: CultivarHeroSectionProps) {
  return (
    <section className="grid gap-6 lg:grid-cols-12">
      <div className="grid gap-6 lg:col-span-6">
        <CultivarSummaryPanel
          summary={cultivarPage.summary}
          cultivarId={cultivarPage.cultivar.id}
          gardensCount={cultivarPage.offers.gardenCards.length}
          cultivarSegment={cultivarSegment}
        />
        <CultivarGallery
          images={cultivarPage.heroImages}
          cultivarName={cultivarPage.summary.name}
        />
      </div>

      <div className="space-y-6 lg:col-span-6">
        <CultivarQuickSpecs
          cultivarName={cultivarPage.summary.name}
          hybridizer={cultivarPage.summary.hybridizer}
          year={cultivarPage.summary.year}
          topSpecs={cultivarPage.quickSpecs.top}
          allSpecs={cultivarPage.quickSpecs.all}
        />
      </div>
    </section>
  );
}
