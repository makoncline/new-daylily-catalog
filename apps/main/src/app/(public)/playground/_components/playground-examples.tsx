"use client";

import { useQuery } from "@tanstack/react-query";
import { Flower2, Plus } from "lucide-react";
import { OptimizedImage } from "@/components/optimized-image";
import { Button } from "@/components/ui/button";
import { getCultivarImage } from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import { requestCultivarMatches } from "@/lib/catalog-importer-match-client";
import { getQueryClient } from "@/trpc/query-client";

const names = [
  "Strawberry Candy",
  "Happy Returns",
  "Bela Lugosi",
  "Ruby Spider",
];

export function PlaygroundExamples({
  onSearch,
  onAdd,
}: {
  onSearch: (name: string) => void;
  onAdd: (flowers: CultivarMatchCandidate[]) => void;
}) {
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
      <div className="mb-4 flex items-center justify-between gap-2 sm:mb-5">
        <div>
          <h2 className="font-semibold tracking-tight sm:text-2xl">
            Try a sample catalog
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Select a flower to look it up.
          </p>
        </div>
        {data?.length ? (
          <Button type="button" onClick={() => onAdd(data)}>
            <Plus aria-hidden="true" />
            {data.length === 1 ? "Add flower" : `Add all ${data.length}`}
          </Button>
        ) : null}
      </div>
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
              return (
                <button
                  key={flower.cultivarReferenceId}
                  type="button"
                  aria-label={flower.displayName}
                  className="group focus-visible:outline-primary min-w-0 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4"
                  onClick={() => onSearch(flower.displayName)}
                >
                  <div className="bg-muted relative aspect-square overflow-hidden rounded-xl">
                    {image ? (
                      <OptimizedImage
                        image={image}
                        alt=""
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
                  <span className="text-muted-foreground mt-1 block text-sm">
                    {[
                      flower.bloomSizeIn
                        ? `${flower.bloomSizeIn}″ bloom`
                        : null,
                      flower.year,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              );
            })}
      </div>
    </section>
  );
}
