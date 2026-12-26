import { SignIn } from "@clerk/nextjs";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import {
  CATALOG_IMPORTER_RETURN_PATH,
  PLAYGROUND_RETURN_PATH,
  type CatalogImporterReturnPath,
} from "@/lib/catalog-importer-membership";

export function CheckoutSignIn({
  returnTo,
  paidEmail,
  returnPath = CATALOG_IMPORTER_RETURN_PATH,
}: {
  returnTo: string;
  paidEmail?: string;
  returnPath?: CatalogImporterReturnPath;
}) {
  return (
    <div
      className="bg-muted/20"
      data-testid={
        paidEmail
          ? "catalog-importer-checkout-success"
          : "catalog-importer-checkout"
      }
    >
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-10 sm:gap-12 sm:py-16 lg:grid-cols-[minmax(0,1fr)_28rem] lg:px-8">
        <div className="flex max-w-2xl flex-col gap-3">
          <p className="text-xs font-semibold tracking-wide text-[#b7791f] uppercase">
            {paidEmail
              ? SUBSCRIPTION_CONFIG.COPY.STATUS.ACTIVE_EYEBROW
              : "Daylily Catalog Pro"}
          </p>
          <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl">
            Verify your email to continue.
          </h1>
          <p className="text-muted-foreground max-w-xl text-base leading-7">
            {paidEmail
              ? "Use the email from checkout. We will send your one-time login code."
              : "Use the email you want for your paid membership. After verification, you’ll go straight to Stripe to choose monthly or yearly billing."}{" "}
            {returnPath === PLAYGROUND_RETURN_PATH
              ? "Your Playground catalog remains in this browser."
              : "Your spreadsheet and progress remain in this browser."}
          </p>
        </div>

        <div
          className="w-full max-w-md lg:justify-self-end"
          data-testid="checkout-clerk-sign-in"
        >
          <SignIn
            routing="virtual"
            forceRedirectUrl={returnTo}
            signUpForceRedirectUrl={returnTo}
            initialValues={paidEmail ? { emailAddress: paidEmail } : undefined}
            withSignUp
          />
        </div>
      </div>
    </div>
  );
}
