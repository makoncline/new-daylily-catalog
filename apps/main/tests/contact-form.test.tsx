import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { PublicListingContactButton } from "@/app/(public)/[userSlugOrId]/[listingSlugOrId]/_components/public-listing-page-actions";
import { AddToCartButton } from "@/components/add-to-cart-button";
import { ContactForm } from "@/components/contact-form";
import { FloatingCartButton } from "@/components/floating-cart-button";
import { ListingCard } from "@/components/listing-card";
import { ListingDisplay } from "@/components/listing-display";
import { readCartItems, writeCartItems } from "@/hooks/cart-store";
import type { CartItem } from "@/types";

const userId = "test-user-id";
const cartItem: CartItem = {
  id: "item-1",
  listingId: "item-1",
  price: 40,
  quantity: 1,
  title: "Example Daylily",
  userId,
};
type MutationOnError = (error: unknown, errorInfo: unknown) => void;
const mutationOnError = vi.hoisted(() => ({
  current: undefined as MutationOnError | undefined,
}));
const reportErrorMock = vi.hoisted(() => vi.fn());

let customerInfo = { email: "", name: "" };
const mockUseCustomerInfo = vi.fn(() => ({
  customerInfo,
  updateCustomerInfo: vi.fn(),
}));

const mockSendMessage = vi.fn();

vi.mock("@/hooks/use-customer-info", () => ({
  useCustomerInfo: () => mockUseCustomerInfo(),
}));

vi.mock("@/trpc/react", () => ({
  api: {
    public: {
      getCartListings: {
        useQuery: ({
          userId,
          listingIds,
        }: {
          userId: string;
          listingIds: string[];
        }) => {
          const saved = readCartItems(userId);
          const data = listingIds.map((id) => {
            const item = saved.find((row) => row.listingId === id);
            if (item)
              return {
                id,
                title: item.title,
                price: item.price,
                description: item.publicDescription,
              };
            if (id === "single")
              return {
                id,
                title: "Happy Returns",
                price: 8,
                description: "Single fan\n<b>Spring only</b>",
              };
            if (id === "pending")
              return { id, title: "Seedling", price: null, description: null };
            throw new Error("Unknown listing");
          });
          return { data };
        },
      },
      sendMessage: {
        useMutation: (
          opts: {
            onError?: (error: unknown, errorInfo: unknown) => void;
          } = {},
        ) => {
          mutationOnError.current = opts.onError;
          return {
            mutate: mockSendMessage,
            isPending: false,
          };
        },
      },
    },
  },
  TRPCReactProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// Mock toast
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock error reporting
vi.mock("@/lib/error-utils", () => ({
  getErrorMessage: vi.fn((e: Error) => e.message),
  normalizeError: vi.fn((e: Error) => e),
  reportError: reportErrorMock,
}));

describe("ContactForm", () => {
  const trackUnhandledRejections = () => {
    const reasons: unknown[] = [];

    const onWindow = (e: PromiseRejectionEvent) => {
      reasons.push(e.reason);
      e.preventDefault();
    };

    const onNode = (reason: unknown) => {
      reasons.push(reason);
    };

    if (typeof window !== "undefined") {
      window.addEventListener("unhandledrejection", onWindow);
    }

    if (typeof process !== "undefined") {
      process.on("unhandledRejection", onNode);
    }

    return {
      reasons,
      stop() {
        if (typeof window !== "undefined") {
          window.removeEventListener("unhandledrejection", onWindow);
        }
        if (typeof process !== "undefined") {
          process.off("unhandledRejection", onNode);
        }
      },
    };
  };

  const flushMicrotasks = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    writeCartItems(userId, []);
    customerInfo = { email: "", name: "" };
  });

  it("lets the buyer shorten an oversized request before sending", async () => {
    const user = userEvent.setup();
    writeCartItems(
      userId,
      Array.from({ length: 26 }, (_, i) => ({
        ...cartItem,
        id: String(i),
        listingId: String(i),
        title: "Plant " + i,
      })),
    );
    render(<ContactForm userId={userId} />);
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "buyer@example.test",
    );
    expect(screen.getByText(/Keep up to 25/)).toBeVisible();
    const send = screen.getByRole("button", { name: "Send Message" });
    expect(send).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Remove Plant 25 from cart" }),
    );
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(mockSendMessage.mock.calls[0]?.[0].items).toHaveLength(25);
  });

  it("does not quote a partial subtotal when a garden has not set every price", async () => {
    const user = userEvent.setup();
    writeCartItems(userId, [
      cartItem,
      {
        ...cartItem,
        id: "pending",
        listingId: "pending",
        title: "Seedling",
        price: null,
      },
      { ...cartItem, id: "free", listingId: "free", title: "Gift", price: 0 },
    ]);
    render(<ContactForm userId={userId} />);
    const subtotal = screen.getByText("Estimated subtotal:").parentElement!;
    expect(subtotal).toHaveTextContent("Price not provided");
    expect(screen.getByText("$0.00")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Remove Seedling from cart" }),
    );
    expect(subtotal).toHaveTextContent("$40.00");
    await user.click(
      screen.getByRole("button", { name: "Remove Example Daylily from cart" }),
    );
    expect(subtotal).toHaveTextContent("$0.00");
  });

  it("keeps same-name offers distinct after the buyer restores the cart", async () => {
    const user = userEvent.setup();
    const offer = {
      id: "double",
      userId,
      userSlug: "grower",
      user: { profile: null },
      sellerTitle: null,
      slug: "happy-returns-double",
      title: "Happy Returns",
      price: 12,
      description: "Double fan",
      privateNote: "Grower only",
      updatedAt: new Date(),
      lists: [],
      images: [],
      ahsListing: null,
      cultivarReference: {
        id: "happy-returns",
        normalizedName: "happy-returns",
        imageAssets: [],
        v2AhsCultivar: null,
        ahsListing: null,
      },
      cultivarReferenceImage: null,
    };
    const single = {
      ...offer,
      id: "single",
      slug: "happy-returns-single",
      price: 8,
      description: "Single fan",
    };
    const view = render(<ListingDisplay listing={offer} />);
    const addButton = () =>
      screen.getByRole("button", { name: "Add Happy Returns to cart" });
    await user.click(addButton());
    view.rerender(<ListingCard listing={single}>{null}</ListingCard>);
    await user.click(addButton());
    view.unmount();

    const key = `cart_${userId}`;
    const savedCart = localStorage.getItem(key)!;
    expect(savedCart).not.toContain("Grower only");
    expect(savedCart).not.toContain("privateNote");
    writeCartItems(userId, []);
    localStorage.setItem(key, savedCart);
    render(<FloatingCartButton userId={userId} />);
    await user.click(
      screen.getByRole("button", {
        name: "Contact seller and view cart (2 items)",
      }),
    );

    expect(screen.getByText("$20.00")).toBeVisible();
    expect(document.body).not.toHaveTextContent("Grower only");
    expect(screen.getByRole("link", { name: "Single fan" })).toHaveAttribute(
      "href",
      `/${userId}/single`,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Remove Happy Returns from cart",
        description: /Double fan.*\$12\.00/,
      }),
    );
    expect(screen.queryByText("Double fan")).toBeNull();
    expect(localStorage.getItem(key)).not.toContain("Double fan");
    expect(screen.getAllByText("$8.00")).toHaveLength(2);
    await user.click(
      screen.getByRole("button", {
        name: "Increase quantity for Happy Returns",
        description: /Single fan.*\$8\.00/,
      }),
    );
    expect(screen.getByText("$16.00")).toBeVisible();

    await user.type(screen.getByLabelText("Email"), "buyer@example.test");
    const sendButton = screen.getByRole("button", { name: "Send Message" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await user.click(sendButton);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          {
            id: "single",
            listingId: "single",
            title: "Happy Returns",
            userId,
            price: 8,
            quantity: 2,
          },
        ],
      }),
    );
  });

  it("includes the direct offer when checking for a missing price", () => {
    writeCartItems(userId, [cartItem]);
    render(
      <ContactForm
        userId={userId}
        inquiryItem={{
          ...cartItem,
          id: "pending",
          listingId: "pending",
          price: null,
          title: "Seedling",
        }}
      />,
    );
    expect(
      screen.getByText("Estimated request subtotal:").parentElement,
    ).toHaveTextContent("Price not provided");
  });

  it("shows the offer when the buyer contacts the grower directly", async () => {
    const user = userEvent.setup();
    render(
      <PublicListingContactButton
        listingId="single"
        listingTitle="Happy Returns"
        listingDescription={"Single fan\n<b>Spring only</b>"}
        listingPrice={8}
        sellerId={userId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Contact Seller" }));
    expect(screen.getByText("About this listing")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Single fan <b>Spring only</b>" }),
    ).toBeVisible();
    expect(screen.getByText("$8.00")).toBeVisible();
  });

  it("bounds public previews and leaves blank and older cart entries unlabeled", async () => {
    const user = userEvent.setup();
    writeCartItems(userId, [cartItem]);
    const listing = {
      id: "long",
      title: "Golden",
      userId,
      price: 15,
      description: "🌷".repeat(121) + "tail",
    };
    render(
      <>
        <AddToCartButton listing={listing} />
        <AddToCartButton
          listing={{
            ...listing,
            id: "blank",
            title: "White",
            description: " ",
          }}
        />
        <ContactForm userId={userId} />
      </>,
    );
    await user.click(
      screen.getByRole("button", { name: "Add Golden to cart" }),
    );
    await user.click(screen.getByRole("button", { name: "Add White to cart" }));
    expect(screen.getByText("Example Daylily")).toBeVisible();
    expect(screen.getByText("White")).toBeVisible();
    expect(screen.getByRole("link")).toHaveTextContent("🌷".repeat(120) + "…");
    expect(localStorage.getItem(`cart_${userId}`)).not.toContain("tail");
  });

  it("invalid email shows field error and does not trigger unhandled rejection", async () => {
    const t = trackUnhandledRejections();
    try {
      const { container } = render(<ContactForm userId="test-user-id" />);

      // Find the email input
      const emailInput = screen.getByLabelText(/email/i);

      // Enter invalid email and submit (should trigger validation)
      fireEvent.change(emailInput, { target: { value: "invalid-email" } });
      const formElement = container.querySelector("form");
      if (!formElement) {
        throw new Error("Form element not found");
      }
      fireEvent.submit(formElement);

      expect(
        await screen.findByText(/valid email address/i),
      ).toBeInTheDocument();

      await flushMicrotasks();
    } finally {
      t.stop();
    }

    expect(t.reasons).toHaveLength(0);
  });

  it("cart change revalidates message without unhandled rejection", async () => {
    const t = trackUnhandledRejections();
    try {
      writeCartItems(userId, [cartItem]);
      const { container } = render(<ContactForm userId={userId} />);

      act(() => writeCartItems(userId, []));

      const emailInput = screen.getByLabelText(/email/i);
      fireEvent.change(emailInput, { target: { value: "test@example.com" } });

      const formElement = container.querySelector("form");
      if (!formElement) {
        throw new Error("Form element not found");
      }
      fireEvent.submit(formElement);

      expect(await screen.findByText(/include a message/i)).toBeInTheDocument();

      await flushMicrotasks();
    } finally {
      t.stop();
    }

    expect(t.reasons).toHaveLength(0);
  });

  it("enables submission for a cart when valid remembered customer info is restored", async () => {
    writeCartItems(userId, [cartItem]);
    customerInfo = { email: "remembered@example.com", name: "Buyer" };

    render(<ContactForm userId={userId} />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send Message" }),
      ).toBeEnabled(),
    );
  });

  it("allows WebKit to turn a tap on a cart control into a click", () => {
    writeCartItems(userId, [cartItem]);
    render(<ContactForm userId={userId} />);

    for (const name of [
      "Decrease quantity for Example Daylily",
      "Increase quantity for Example Daylily",
      "Remove Example Daylily from cart",
    ]) {
      const control = screen.getByRole("button", { name });
      expect(fireEvent.pointerDown(control, { pointerType: "touch" })).toBe(
        true,
      );
    }
  });

  it("increments the quantity on the first user click while email is focused", async () => {
    const user = userEvent.setup();
    writeCartItems(userId, [cartItem]);

    render(<ContactForm userId={userId} />);
    const email = screen.getByRole("textbox", { name: "Email" });
    await user.click(email);
    expect(email).toHaveFocus();

    await user.click(
      screen.getByRole("button", {
        name: "Increase quantity for Example Daylily",
      }),
    );

    expect(screen.getByText("2")).toBeInTheDocument();
    expect(email).toHaveFocus();
  });

  it("names the listing cart action and adds the selected listing", async () => {
    const user = userEvent.setup();
    const listing = {
      id: "item-1",
      price: 40,
      title: "Example Daylily",
      userId,
    };

    render(<AddToCartButton listing={listing} />);
    await user.click(
      screen.getByRole("button", { name: "Add Example Daylily to cart" }),
    );

    expect(
      screen.getByRole("button", {
        name: "Example Daylily is already in cart",
      }),
    ).toBeInTheDocument();
  });

  it("does not report expected BAD_REQUEST validation errors", async () => {
    render(<ContactForm userId="test-user-id" />);

    await act(async () => {
      mutationOnError.current?.(
        {
          message: "Name is required",
          data: { code: "BAD_REQUEST" },
        },
        {},
      );
    });

    expect(reportErrorMock).not.toHaveBeenCalled();
  });
});
