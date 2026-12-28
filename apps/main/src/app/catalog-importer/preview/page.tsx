import type { Metadata } from "next";
import { playgroundMetadata } from "@/app/(public)/playground/_seo/metadata";
import { PreviewScreen } from "./preview-screen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...playgroundMetadata,
  title: "Open in Playground | Daylily Catalog",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function PreviewPage() {
  return <PreviewScreen />;
}
