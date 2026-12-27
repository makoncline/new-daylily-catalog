// @vitest-environment node

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { InquiryItem } from "@/types";
import type * as InquiryModule from "@/server/services/public-inquiry";

const mocks = vi.hoisted(() => ({
  findListings: vi.fn(),
  findUser: vi.fn(),
  getClerkUserData: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@aws-sdk/client-ses", () => ({
  SESClient: class {
    send = mocks.sendEmail;
  },
  SendEmailCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock("@/env", () => ({ env: {}, requireEnv: () => "test" }));
vi.mock("@/server/db", () => ({
  db: {
    listing: { findMany: mocks.findListings },
    user: { findUnique: mocks.findUser },
  },
}));
vi.mock("@/server/clerk/sync-user", () => ({
  getClerkUserData: mocks.getClerkUserData,
}));
vi.mock("@/server/services/public-inquiry-rate-limit", () => ({
  enforcePublicInquiryRateLimit: vi.fn(),
}));
vi.mock("@/lib/utils/getBaseUrl", () => ({
  getCanonicalBaseUrl: () => "https://daylilycatalog.com",
}));

let sendPublicInquiry: typeof InquiryModule.sendPublicInquiry;

beforeAll(async () => {
  ({ sendPublicInquiry } = await import("@/server/services/public-inquiry"));
});

const baseItem: InquiryItem = {
  id: "cart-1",
  title: "Client title",
  price: 0.01,
  quantity: 2,
  listingId: "listing-1",
  userId: "seller-1",
};

function emailBody(call: number) {
  return (
    mocks.sendEmail.mock.calls[call]?.[0] as {
      input: { Message: { Body: { Text: { Data: string } } } };
    }
  ).input.Message.Body.Text.Data;
}

describe("public inquiry cart validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUser.mockResolvedValue({
      id: "seller-1",
      clerkUserId: "clerk-1",
      profile: { slug: "seller", title: "Seller" },
    });
    mocks.getClerkUserData.mockResolvedValue({ email: "seller@example.com" });
    mocks.sendEmail.mockResolvedValue({});
  });

  it("uses current listing titles and prices in inquiry emails", async () => {
    mocks.findListings.mockResolvedValue([
      { id: "listing-1", title: "Database title", price: 25 },
    ]);

    await sendPublicInquiry({
      userId: "seller-1",
      customerEmail: "buyer@example.com",
      message: "",
      items: [baseItem],
    });

    expect(mocks.findListings).toHaveBeenCalledWith({
      where: {
        id: { in: ["listing-1"] },
        userId: "seller-1",
        OR: [{ status: null }, { NOT: { status: "HIDDEN" } }],
      },
      select: { id: true, title: true, description: true, price: true },
    });
    expect(mocks.findUser).toHaveBeenCalledWith({
      where: { id: "seller-1" },
      select: {
        id: true,
        clerkUserId: true,
        profile: { select: { slug: true, title: true } },
      },
    });
    expect(emailBody(0)).toContain("Database title – Qty: 2 ($25.00 each)");
    expect(emailBody(0)).toContain("Subtotal: $50.00");
    expect(emailBody(0)).not.toContain("Client title");
  });

  it("pairs each offer with the current public description in both emails", async () => {
    mocks.findListings.mockResolvedValue([
      {
        id: "single",
        title: "Happy Returns",
        price: 8,
        description: "Single fan",
      },
      {
        id: "double",
        title: "Happy Returns",
        price: 12,
        description: "  Double\r\nfan\n<b>Spring only</b>  ",
      },
    ]);
    const untrusted = {
      ...baseItem,
      publicDescription: "Client description",
      privateNote: "Grower only",
    };
    await sendPublicInquiry({
      userId: "seller-1",
      customerEmail: "buyer@example.test",
      message: "",
      inquiryItem: { ...untrusted, listingId: "double", quantity: 1 },
      items: [{ ...untrusted, listingId: "single" }],
    });

    for (const body of [emailBody(0), emailBody(1)]) {
      expect(body).toContain(
        "Happy Returns – Qty: 1 ($12.00 each)\n  Double fan <b>Spring only</b>",
      );
      expect(body).toContain(
        "Happy Returns – Qty: 2 ($8.00 each)\n  Single fan",
      );
      expect(body).toContain("Subtotal: $28.00");
      expect(body).not.toMatch(/Client description|Grower only/);
    }
  });

  it("omits invalid items and discloses the omission in both emails", async () => {
    mocks.findListings.mockResolvedValue([
      { id: "listing-1", title: "Database title", price: null },
    ]);

    await sendPublicInquiry({
      userId: "seller-1",
      customerEmail: "buyer@example.com",
      message: "Interested",
      items: [
        baseItem,
        { ...baseItem, id: "cart-2", listingId: "invalid-listing" },
      ],
    });

    expect(emailBody(0)).toContain("Database title – Qty: 2");
    expect(emailBody(0)).toContain(
      "One or more unavailable items were omitted.",
    );
    expect(emailBody(1)).toContain(
      "One or more unavailable items were omitted.",
    );
  });

  it("rejects a cart when none of its listings can be verified", async () => {
    mocks.findListings.mockResolvedValue([]);

    await expect(
      sendPublicInquiry({
        userId: "seller-1",
        customerEmail: "buyer@example.com",
        message: "Interested",
        items: [baseItem],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("leaves message-only inquiries unchanged", async () => {
    await sendPublicInquiry({
      userId: "seller-1",
      customerEmail: "buyer@example.com",
      message: "Do you ship?",
    });

    expect(mocks.findListings).not.toHaveBeenCalled();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
  });
});
