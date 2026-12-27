import type { Metadata } from "next";
import { getImportSignInDestination } from "@/lib/catalog-importer-membership";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { SignInPageClient } from "./sign-in-page-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign In | Daylily Catalog",
  description: "Sign in to open your Daylily Catalog dashboard.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    returnTo?: string | string[];
    redirect_url?: string | string[];
  }>;
}) {
  const params = await searchParams;

  return (
    <SignInPageClient
      redirectPath={getImportSignInDestination(
        params.returnTo ?? params.redirect_url,
        getCanonicalBaseUrl(),
      )}
    />
  );
}
