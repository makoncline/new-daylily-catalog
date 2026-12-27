"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Flower2 } from "lucide-react";
import { OptimizedImage } from "@/components/optimized-image";
import { Button } from "@/components/ui/button";
import {
  getCandidateMeta,
  getCultivarImage,
} from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import { requestCultivarMatches } from "@/lib/catalog-importer-match-client";
import { getQueryClient } from "@/trpc/query-client";
import { getTempMeasurements } from "../_lib/temp-list";

const names = [
  "Strawberry Candy",
  "Happy Returns",
  "Bela Lugosi",
  "Ruby Spider",
];

function revealPreview(node: HTMLDivElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

export function PlaygroundExamples({
  onSearch,
  onSelect,
}: {
  onSearch: (name: string) => void;
  onSelect: (flower: CultivarMatchCandidate) => void;
}) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const { data, isPending } = useQuery(
    {
      queryKey: ["playground-examples", names],
      queryFn: async () => {
        const results = await requestCultivarMatches({
          names,
          cultivarReferenceIds: names.map(() => null),
          includeCandidates: false,
        });
        return results.flatMap(({ exactMatch }) =>
          exactMatch ? [exactMatch] : [],
        );
      },
      retry: false,
      staleTime: Infinity,
    },
    getQueryClient(),
  );

  if (!isPending && !data?.length) {
    return (
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 text-sm">
        Try
        {names.slice(0, 2).map((name) => (
          <button
            key={name}
            type="button"
            className="text-primary min-h-11 font-medium underline underline-offset-4"
            onClick={() => onSearch(name)}
          >
            {name}
          </button>
        ))}
      </div>
    );
  }
  return (
    <section
      className="mt-4 sm:mt-7"
      aria-label="Example daylilies"
      aria-busy={isPending}
    >
      <h2 className="font-semibold tracking-tight sm:text-2xl">
        Try an example
      </h2>
      <p className="text-muted-foreground mt-1 mb-4 text-sm sm:mb-5">
        Select a flower to see its traits before you add it.
      </p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-4 sm:gap-5">
        {isPending
          ? names.map((name) => (
              <div
                key={name}
                className="bg-muted aspect-square rounded-xl motion-safe:animate-pulse"
              />
            ))
          : data?.map((flower) => {
              const image = getCultivarImage(flower);
              const expanded = previewId === flower.cultivarReferenceId;
              const details = [
                getCandidateMeta(flower),
                flower.bloomSeason,
                flower.color,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <div key={flower.cultivarReferenceId} className="min-w-0">
                  <button
                    type="button"
                    aria-label={flower.displayName}
                    aria-expanded={expanded}
                    className="group focus-visible:outline-primary w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4"
                    onClick={() =>
                      setPreviewId(expanded ? null : flower.cultivarReferenceId)
                    }
                  >
                    <div className="bg-muted relative aspect-square overflow-hidden rounded-xl">
                      {image ? (
                        <OptimizedImage
                          image={image}
                          alt={`${flower.displayName} cultivar image`}
                          size="full"
                          priority
                          variant="display"
                          className="motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
                        />
                      ) : (
                        <Flower2
                          aria-hidden="true"
                          className="text-primary/60 absolute inset-0 m-auto size-10"
                        />
                      )}
                    </div>
                    <span className="mt-2 block leading-tight font-semibold tracking-tight group-hover:underline sm:mt-3 sm:text-lg">
                      {flower.displayName}
                    </span>
                  </button>
                  {expanded ? (
                    <div
                      ref={revealPreview}
                      className="text-muted-foreground mt-1 text-sm"
                    >
                      <p>{getTempMeasurements(flower)}</p>
                      {details && <p>{details}</p>}
                      <Button
                        type="button"
                        aria-label={`Add ${flower.displayName} to catalog`}
                        className="mt-2 min-h-11 w-full"
                        onClick={() => onSelect(flower)}
                      >
                        Add to catalog
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted-foreground mt-1 text-sm">
                      {[
                        flower.bloomSizeIn
                          ? `${flower.bloomSizeIn}″ bloom`
                          : null,
                        flower.year,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
              );
            })}
      </div>
    </section>
  );
}
