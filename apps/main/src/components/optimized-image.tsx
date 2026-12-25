"use client";

import * as React from "react";
import Image from "next/image";
import { useCatalogCaptureBlock } from "@/components/private-catalog";
import { cn } from "@/lib/utils";
import { reportError } from "@/lib/error-utils";
import {
  cloudflareLoader,
  getDaylilyS3ImageTransformSource,
} from "@/lib/utils/cloudflareLoader";

// Image configuration
export const IMAGE_CONFIG = {
  BLUR: {
    SIZE: 20,
    QUALITY: 5, // Very low quality for blur placeholder
  },
  SIZES: {
    THUMBNAIL: 200,
    FULL: 800,
  },
  QUALITY: {
    MEDIUM: 75, // Good balance for most images
    HIGH: 90, // High quality for full size images
  },
  FIT: "cover" as const,
  FORMAT: "auto" as const,
  DEBUG: {
    BLUR_DELAY: {
      MIN: 500,
      MAX: 1000,
    },
  },
} as const;

const reportedImageErrors = new Set<string>();

interface OptimizedImageProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string;
  image?: OptimizedImageSource;
  variant?: "display" | "thumb";
  alt: string;
  size?: "thumbnail" | "full";
  className?: string;
  priority?: boolean;
  fit?: "contain" | "cover";
  onImageError?: () => void;
}

export interface OptimizedImageSource {
  id: string;
  url: string;
  imageAsset?: {
    id: string;
    status: string | null;
    originalUrl: string | null;
    displayUrl: string | null;
    thumbUrl: string | null;
    blurUrl: string | null;
  } | null;
}

function getImageAssetVariantUrl(
  image: OptimizedImageSource,
  variant: "display" | "thumb",
) {
  const asset = image.imageAsset;
  if (!asset) return image.url;

  const variantUrl = variant === "thumb" ? asset.thumbUrl : asset.displayUrl;
  return variantUrl ?? asset.originalUrl ?? image.url;
}

function resolveImageSource(args: {
  image?: OptimizedImageSource;
  src?: string;
  variant: "display" | "thumb";
}) {
  if (!args.image) {
    if (!args.src) {
      throw new Error("OptimizedImage requires either src or image.");
    }

    return {
      src: args.src,
      blurSrc: null,
    };
  }

  return {
    src: getImageAssetVariantUrl(args.image, args.variant),
    blurSrc: args.image.imageAsset?.blurUrl ?? null,
  };
}

export function OptimizedImage({
  src,
  image,
  variant,
  alt,
  size = "thumbnail",
  className,
  priority = false,
  fit = IMAGE_CONFIG.FIT,
  onImageError,
  ...props
}: OptimizedImageProps) {
  const [loadedImageUrl, setLoadedImageUrl] = React.useState<string | null>(
    null,
  );
  const imageVariant = variant ?? (size === "thumbnail" ? "thumb" : "display");
  const resolvedImage = resolveImageSource({
    image,
    src,
    variant: imageVariant,
  });
  const transformSource = getDaylilyS3ImageTransformSource(resolvedImage.src);

  const dimension =
    size === "thumbnail"
      ? IMAGE_CONFIG.SIZES.THUMBNAIL
      : IMAGE_CONFIG.SIZES.FULL;

  const imageUrl = transformSource
    ? cloudflareLoader({
        src: transformSource,
        width: dimension,
        quality:
          size === "thumbnail"
            ? IMAGE_CONFIG.QUALITY.MEDIUM
            : IMAGE_CONFIG.QUALITY.HIGH,
        fit,
      })
    : resolvedImage.src;

  const blurUrl =
    resolvedImage.blurSrc ??
    (transformSource
      ? cloudflareLoader({
          src: transformSource,
          width: IMAGE_CONFIG.BLUR.SIZE,
          quality: IMAGE_CONFIG.BLUR.QUALITY,
          fit,
        })
      : resolvedImage.src);

  const loaded = loadedImageUrl === imageUrl;
  const handleLoad: React.ReactEventHandler<HTMLImageElement> =
    React.useCallback(() => {
      // In development, hold the overlay a bit so you can observe the blur-up
      if (process.env.NODE_ENV === "development") {
        const { MIN, MAX } = IMAGE_CONFIG.DEBUG.BLUR_DELAY;
        const ms = Math.floor(Math.random() * (MAX - MIN + 1)) + MIN;
        setTimeout(() => setLoadedImageUrl(imageUrl), ms);
        return;
      }
      // In production, fade overlay immediately after paint
      setLoadedImageUrl(imageUrl);
    }, [imageUrl]);

  return (
    <div
      className={cn(
        "bg-muted relative aspect-square w-full overflow-hidden",
        className,
      )}
      {...props}
    >
      {/* LQIP overlay as background image */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0 scale-110 transform-gpu blur-2xl transition-opacity duration-300",
          loaded ? "opacity-0" : "opacity-100",
        )}
        style={{
          backgroundImage: `url(${blurUrl})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      />

      <OptimizedImageInner
        key={imageUrl}
        alt={alt}
        src={resolvedImage.src}
        imageUrl={imageUrl}
        dimension={dimension}
        fit={fit}
        size={size}
        priority={priority}
        transformSource={transformSource}
        onLoad={handleLoad}
        onImageError={onImageError}
      />
    </div>
  );
}

interface OptimizedImageInnerProps {
  alt: string;
  src: string;
  imageUrl: string;
  dimension: number;
  fit: "contain" | "cover";
  size: "thumbnail" | "full";
  priority: boolean;
  transformSource: string | null;
  onLoad: React.ReactEventHandler<HTMLImageElement>;
  onImageError?: () => void;
}

function OptimizedImageInner({
  alt,
  src,
  imageUrl,
  dimension,
  fit,
  size,
  priority,
  transformSource,
  onLoad,
  onImageError,
}: OptimizedImageInnerProps) {
  const [fallbackSrc, setFallbackSrc] = React.useState<string | null>(null);
  const currentSrc = fallbackSrc ?? imageUrl;
  const fallbackTarget = transformSource ?? src;

  const handleError: React.ReactEventHandler<HTMLImageElement> =
    React.useCallback(
      (_error) => {
        if (currentSrc !== fallbackTarget && imageUrl !== fallbackTarget) {
          setFallbackSrc(fallbackTarget);
          return;
        }

        onImageError?.();
        if (!transformSource) return;

        const reportKey = `${src}::${imageUrl}`;
        if (reportedImageErrors.has(reportKey)) return;
        reportedImageErrors.add(reportKey);

        const imageLoadError = new Error(`Failed to load image resource`);
        reportError({
          error: imageLoadError,
          level: "warning",
          context: {
            source: "OptimizedImage",
            src,
            transformSource,
            transformedUrl: imageUrl,
            attemptedSrc: currentSrc,
            size,
            fit,
          },
        });
      },
      [
        currentSrc,
        fallbackTarget,
        imageUrl,
        onImageError,
        src,
        transformSource,
        size,
        fit,
      ],
    );

  return (
    <Image
      data-sentry-element={
        useCatalogCaptureBlock() ? "CatalogImage" : undefined
      }
      alt={alt}
      src={currentSrc}
      width={dimension}
      height={dimension}
      unoptimized
      decoding="async"
      style={{ objectFit: fit }}
      className={cn("relative h-full w-full")}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      onLoad={onLoad}
      onError={handleError}
    />
  );
}
