import { AuthProviders } from "@/components/auth-providers";
import { PublicShell } from "@/components/public-shell";

export const metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function CatalogImporterCheckoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthProviders>
      <PublicShell mainClassName="bg-muted/20">{children}</PublicShell>
    </AuthProviders>
  );
}
