import Link from "next/link";
import { getCultivarImage } from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
import { ImagePlaceholder } from "@/components/image-placeholder";
import { OptimizedImage } from "@/components/optimized-image";
import { H1, Muted } from "@/components/typography";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { prepareCatalogImportListing } from "@/lib/catalog-importer";
import { formatPrice } from "@/lib/utils";
import type { useDashboardCatalogImport } from "./use-dashboard-catalog-import";

type Review = ReturnType<typeof useDashboardCatalogImport>;

export function CatalogGardenNameField({ review }: { review: Review }) {
  const retry = review.retryGardenNameCheck;
  if (review.checkingGardenName)
    return <Muted role="status">Checking your garden name…</Muted>;
  if (retry)
    return (
      <div className="flex items-center gap-3">
        <p role="alert" className="text-sm">
          We couldn’t check your garden name. It will stay the same.
        </p>
        <Button type="button" variant="outline" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  if (!review.canNameGarden) return null;

  return (
    <div className="grid gap-2">
      <Label htmlFor="import-garden-name">Garden name (optional)</Label>
      <Input
        id="import-garden-name"
        value={review.gardenName}
        maxLength={200}
        onChange={(event) => review.setGardenName(event.target.value)}
        aria-describedby="import-garden-help"
      />
      <Muted id="import-garden-help">Buyers see this name.</Muted>
    </div>
  );
}

export function PlaygroundPublishReview({
  review,
  onCustomize,
  onPublish,
}: {
  review: Review;
  onCustomize: () => void;
  onPublish: () => void;
}) {
  const { selectedReadyRows: rows, progress, publicName, listTitle } = review;
  const preview = rows.slice(0, 3);
  const remaining = rows.length - preview.length;
  const count = rows.length.toLocaleString();

  return (
    <section className="mx-auto flex max-w-lg flex-col gap-5 py-4">
      <div className="space-y-1">
        <H1 className="text-2xl lg:text-3xl">Publish your catalog</H1>
        {publicName && (
          <p className="font-medium wrap-anywhere">{publicName}</p>
        )}
        <Muted className="wrap-anywhere">
          New listings go public immediately. Private notes stay private.
          {rows.some((row) => row.price === null) &&
            " Only priced flowers have an Add to cart button."}
          {listTitle.trim() &&
            ` We’ll add the listings to “${listTitle.trim()}”.`}
        </Muted>
      </div>
      <div>
        <ul aria-label="Listing preview" className="divide-y border-y">
          {preview.map((row) => {
            const { title, price } = prepareCatalogImportListing(row);
            const image = getCultivarImage(row.match);
            return (
              <li key={row.id} className="flex items-center gap-3 py-2 text-sm">
                <div className="size-12 shrink-0 overflow-hidden rounded-md">
                  {image ? (
                    <OptimizedImage image={image} alt="" />
                  ) : (
                    <ImagePlaceholder />
                  )}
                </div>
                <span className="line-clamp-2 flex-1 font-medium wrap-anywhere">
                  {title}
                </span>
                <span className="shrink-0 tabular-nums">
                  {price === null ? "No price" : formatPrice(price)}
                </span>
              </li>
            );
          })}
        </ul>
        {remaining > 0 && (
          <Muted className="mt-2">+{remaining.toLocaleString()} more</Muted>
        )}
      </div>
      {review.isImporting ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Spinner aria-hidden="true" />
          {progress
            ? `${progress.saved.toLocaleString()} of ${progress.total.toLocaleString()} published. Keep this page open.`
            : "Publishing your catalog…"}
        </p>
      ) : (
        <>
          <CatalogGardenNameField review={review} />
          <div className="space-y-1">
            <Button
              className="h-11 w-full"
              type="button"
              disabled={review.checkingGardenName || !rows.length}
              data-ph-capture-attribute-action="import-catalog"
              onClick={onPublish}
            >
              Publish {count} {rows.length === 1 ? "listing" : "listings"}
            </Button>
            <div className="-mx-4 flex flex-wrap justify-center">
              <Button variant="link" className="h-11" asChild>
                <Link href="/playground">Edit in Playground</Link>
              </Button>
              <Button
                type="button"
                variant="link"
                className="h-11"
                onClick={onCustomize}
              >
                Choose listings
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
