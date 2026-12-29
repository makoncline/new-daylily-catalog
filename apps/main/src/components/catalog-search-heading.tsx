import type { ReactNode } from "react";
import { H1 } from "@/components/typography";
import { getPublicGardenName } from "@/lib/profile-content";

export function CatalogSearchHeading({
  title,
  action,
  children,
}: {
  title: string | null;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div id="profile" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <H1 className="text-[clamp(24px,5vw,48px)]">
          {getPublicGardenName(title)}
        </H1>
        {action}
      </div>

      {children}
    </div>
  );
}
