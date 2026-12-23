import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import {
  claimCatalogImporterCheckout,
  claimCatalogImporterCheckoutInputSchema,
  createSignedInCatalogImporterCheckout,
  signedInCatalogImporterCheckoutInputSchema,
} from "@/server/catalog-importer/checkout-service";

export const catalogImporterRouter = createTRPCRouter({
  createSignedInCheckout: protectedProcedure
    .input(signedInCatalogImporterCheckoutInputSchema)
    .mutation(async ({ ctx, input }) => {
      return createSignedInCatalogImporterCheckout({
        db: ctx.db,
        input,
        user: ctx.user,
      });
    }),

  claimCheckout: protectedProcedure
    .input(claimCatalogImporterCheckoutInputSchema)
    .mutation(async ({ ctx, input }) => {
      return claimCatalogImporterCheckout({
        db: ctx.db,
        input,
        user: ctx.user,
      });
    }),
});
