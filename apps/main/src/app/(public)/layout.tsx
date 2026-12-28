import { type Metadata } from "next";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = {
  metadataBase: new URL(getCanonicalBaseUrl()),
};

export default async function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <link rel="terms-of-service" href="/terms" />
      <link rel="describedby" href="/llms.txt" type="text/plain" />
      <PublicShell>{children}</PublicShell>
    </>
  );
}
