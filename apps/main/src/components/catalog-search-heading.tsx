import type { ReactNode } from "react";
import { H1, P } from "@/components/typography";
import { getPublicGardenName } from "@/lib/profile-content";

export function CatalogSearchHeading({
  title,
  children,
}: {
  title: string | null;
  children: ReactNode;
}) {
  return (
    <div id="profile" className="space-y-3">
      <H1 className="text-[clamp(24px,5vw,48px)]">
        {getPublicGardenName(title)}
      </H1>

      <P className="text-muted-foreground text-lg">
        Search and filter listings from this garden.
      </P>

      {children}
    </div>
  );
}
