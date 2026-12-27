import { z } from "zod";

export const subscriptionBillingOptionSchema = z.enum(["monthly", "annual"]);
export type SubscriptionBillingOption = z.infer<
  typeof subscriptionBillingOptionSchema
>;

export const SUBSCRIPTION_CONFIG = {
  PATHS: {
    DASHBOARD_SIGN_IN: "/sign-in",
    GROWER_PREVIEW: "/playground",
    NEW_USER_ONBOARDING: "/catalog-importer",
    SELLER_SIGNUP: "/sign-up",
  },
  OFFER: {
    PRODUCT_NAME: "Daylily Catalog Pro",
    MONTHLY_USD: "$12.99",
    ANNUAL_USD: "$79.99",
  },
  COPY: {
    CTA: {
      CONTINUE_TO_CHECKOUT: "Continue to secure checkout",
      UPGRADE_TO_PRO: "Upgrade to Pro",
    },
    MARKETING: {
      FINAL_CTA:
        "Build and preview your catalog. Choose a paid membership when you are ready to publish.",
      HERO: "Paste or upload your list for free. Link a cultivar to see its image and details.",
      HOW_IT_WORKS_TITLE: "Build first. Publish when you are ready.",
      MEMBERSHIP_FAQ_ANSWER:
        "Build your catalog for free. Choose Pro when you are ready to share it. Payment alone does not publish your list.",
      MEMBERSHIP_FAQ_QUESTION: "When do I choose a membership?",
      PUBLISH_STEP:
        "In your dashboard, select the listings you want to add and confirm the import.",
      VALUE_PANEL:
        "Share one searchable catalog link and get buyer inquiries. You choose which listings to import.",
    },
    STATUS: {
      ACTIVE_DESCRIPTION:
        "Your membership is active. Review the ready listings, then import them into your dashboard.",
      ACTIVE_EYEBROW: "Membership active",
      INACTIVE_DESCRIPTION:
        "Your membership is not active yet. You can retry checkout, or contact support if you already paid.",
    },
  },
} as const;
