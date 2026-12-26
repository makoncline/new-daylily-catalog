import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import type { ListingFormHandle } from "@/components/forms/use-listing-form";
import { TRPCClientError } from "@trpc/client";
import type { AppRouter } from "@/server/api/root";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ListingForm } from "@/components/forms/listing-form";
import type { ListingCollectionItem } from "@/app/dashboard/_lib/dashboard-db/collections";

const updateListing = vi.hoisted(() => vi.fn());
const resource = vi.hoisted(() => ({ listing: {} as ListingCollectionItem }));

vi.mock("@/hooks/use-listing-editor-resource", () => ({
  useListingEditorResource: () => ({
    ...resource,
    isReady: true,
    images: [],
    selectedListIds: [],
    linkedAhs: null,
    linkedCultivarHref: null,
    linkedCultivarReferenceImage: null,
  }),
}));
vi.mock("@/app/dashboard/_components/dashboard-db-provider", () => {
  const state = {
    updateListing,
    deleteListing: vi.fn(),
    addListingToList: vi.fn(),
    removeListingFromList: vi.fn(),
  };
  return { useDashboardDb: () => state };
});

vi.mock("@/components/forms/listing-form-sections", () => ({
  ListingMediaSection: () => null,
  ListingListsSection: () => null,
  ListingCultivarLinkSection: ({
    onNameChange,
  }: {
    onNameChange: (name: string) => void;
  }) => (
    <button type="button" onClick={() => onNameChange("Linked cultivar")}>
      Use cultivar name
    </button>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/error-utils", () => ({
  getErrorMessage: (error: Error) => error.message,
  normalizeError: (error: Error) => error,
  reportError: vi.fn(),
}));

function listing(
  overrides: Partial<ListingCollectionItem> = {},
): ListingCollectionItem {
  return {
    id: "listing-1",
    userId: "user-1",
    title: "Cached name",
    description: "Cached description",
    price: null,
    status: null,
    privateNote: null,
    slug: "cached-name",
    cultivarReferenceId: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

describe("Listing form refreshed data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resource.listing = listing();
    updateListing.mockImplementation(async ({ data }) =>
      listing({ ...data, updatedAt: new Date("2026-01-03") }),
    );
  });

  it.each([
    ["", null],
    ["0", 0],
    ["37", 37],
    ["12.50", 12.5],
    ["$1,234.56", 1234.56],
  ])("saves price %j without changing its units", async (value, price) => {
    resource.listing = listing({ price: 19 });
    const onSave = vi.fn();
    render(
      <ListingForm listingId="listing-1" onDelete={vi.fn()} onSave={onSave} />,
    );
    fireEvent.change(screen.getByLabelText("Price"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(updateListing.mock.calls).toMatchObject([[{ data: { price } }]]);
  });

  it("keeps invalid price drafts out of manual, close and navigation saves", async () => {
    resource.listing = listing({ price: 12.5 });
    const formRef = createRef<ListingFormHandle>();
    render(
      <ListingForm
        listingId="listing-1"
        formRef={formRef}
        onSave={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const price = screen.getByLabelText("Price");
    for (const value of [
      "12,50",
      "1,23.50",
      "-12",
      "12.345",
      "80000000000000.01",
      "$",
      "sold",
      " ",
      "12.",
      "1e3",
    ]) {
      fireEvent.change(price, { target: { value } });
      await act(async () => {
        expect(await formRef.current!.saveChanges("navigate")).toBe(false);
        expect(await formRef.current!.saveChanges("close")).toBe(false);
      });
      expect(price).toHaveValue(value);
    }
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(/Enter a price like/)).toBeVisible();
    expect(updateListing).not.toHaveBeenCalled();
  });

  it.each([
    [0.25, 2, 4, "50\n", 0.5],
    [12.75, 3, 5, "05\r\n", 12.05],
    [12.75, 0, 2, "27\n", 27.75],
  ] as const)(
    "pastes a spreadsheet cell into %s at %i",
    async (initial, start, end, text, expected) => {
      resource.listing = listing({ price: initial });
      const user = userEvent.setup();
      render(
        <ListingForm
          listingId="listing-1"
          onDelete={vi.fn()}
          onSave={vi.fn()}
        />,
      );
      const field = screen.getByLabelText<HTMLInputElement>("Price");
      await user.click(field);
      field.setSelectionRange(start, end);
      await user.paste(text);
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(updateListing.mock.calls).toMatchObject([
        [{ data: { price: expected } }],
      ]);
    },
  );

  it("rejects multiple spreadsheet cells without replacing the current price", async () => {
    const user = userEvent.setup();
    resource.listing = listing({ price: 12.75 });
    render(
      <ListingForm listingId="listing-1" onDelete={vi.fn()} onSave={vi.fn()} />,
    );
    const field = screen.getByLabelText<HTMLInputElement>("Price");
    await user.click(field);
    field.setSelectionRange(3, 5);
    await user.paste("12\n50");
    expect(field).toHaveValue("12.75");
    expect(screen.getByText("Paste one price at a time.")).toBeVisible();
    expect(updateListing).not.toHaveBeenCalled();
  });

  it.each([
    [null, "19", ""],
    [27, "27.00", "27.00"],
  ] as const)(
    "keeps the refreshed price %s with a local description",
    async (remote, local, shown) => {
      resource.listing = listing({ price: 19 });
      const props = {
        listingId: "listing-1",
        onDelete: vi.fn(),
        onSave: vi.fn(),
      };
      const view = render(<ListingForm {...props} />);
      const price = screen.getByLabelText("Price");
      fireEvent.change(price, { target: { value: local } });
      fireEvent.change(screen.getByLabelText("Description"), {
        target: { value: "Local edit" },
      });
      resource.listing = listing({
        price: remote,
        updatedAt: new Date("2026-01-02"),
      });
      view.rerender(<ListingForm {...props} />);
      await waitFor(() => expect(price).toHaveValue(shown));
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
            data: { description: "Local edit", price: remote ?? undefined },
          },
        ],
      ]);
    },
  );

  it("keeps a newer publication and cleared notes when saving only a price", async () => {
    resource.listing = listing({
      price: 19,
      status: "HIDDEN",
      privateNote: "Old note",
    });
    const props = {
      listingId: "listing-1",
      onDelete: vi.fn(),
      onSave: vi.fn(),
    };
    const view = render(<ListingForm {...props} />);
    fireEvent.change(screen.getByLabelText("Price"), {
      target: { value: "27.50" },
    });
    resource.listing = listing({
      price: 19,
      description: null,
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(screen.getByLabelText("Private Notes")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(updateListing.mock.calls).toMatchObject([
      [
        {
          expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
          data: {
            price: 27.5,
            status: undefined,
            description: undefined,
            privateNote: undefined,
          },
        },
      ],
    ]);
  });

  it.each([
    [19, 45, "19.07", "19.0", "19.05"],
    [19, null, "19.07", "19.0", "19.05"],
    [null, 45, "7", "", "5"],
  ] as const)(
    "preserves the focused price %s when %s arrives between keystrokes",
    async (initial, remote, entry, partial, corrected) => {
      const user = userEvent.setup();
      resource.listing = listing({ price: initial });
      const props = {
        listingId: "listing-1",
        onDelete: vi.fn(),
        onSave: vi.fn(),
      };
      const view = render(<ListingForm {...props} />);
      const price = screen.getByLabelText("Price");
      await user.clear(price);
      await user.type(price, entry);
      await user.keyboard("{Backspace}");
      expect(price).toHaveValue(partial);
      resource.listing = listing({
        price: remote,
        updatedAt: new Date("2026-01-02"),
      });
      view.rerender(<ListingForm {...props} />);
      expect(price).toHaveFocus();
      expect(price).toHaveValue(partial);
      await user.keyboard("5");
      expect(price).toHaveValue(corrected);
      expect(screen.getByText(/Discard this draft/)).toBeVisible();
      updateListing.mockRejectedValueOnce(new Error("Stale version"));
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            data: { price: Number(corrected) },
          },
        ],
      ]);
      expect(props.onSave).not.toHaveBeenCalled();
    },
  );

  it.each([
    [19, null, "25.50", 25.5],
    [125, 12, "9", 129],
    [19, null, "", undefined],
    [125, 12, "", 12],
  ] as const)(
    "protects version when %s momentarily matches %s before typing %j",
    async (initial, remote, keys, sent) => {
      resource.listing = listing({ price: initial });
      const user = userEvent.setup();
      const props = {
        listingId: "listing-1",
        onDelete: vi.fn(),
        onSave: vi.fn(),
      };
      const view = render(<ListingForm {...props} />);
      fireEvent.change(screen.getByLabelText("Description"), {
        target: { value: "Local edit" },
      });
      const price = screen.getByLabelText<HTMLInputElement>("Price");
      await user.click(price);
      const match = String(remote ?? "");
      price.setSelectionRange(match.length, price.value.length);
      const updatedAt = new Date("2026-01-02");
      resource.listing = listing({ price: remote, updatedAt });
      view.rerender(<ListingForm {...props} />);
      await user.keyboard("{Backspace}");
      expect(price).toHaveValue(match);
      expect(screen.queryByText(/Discard this draft/)).toBeNull();
      if (keys) {
        await user.keyboard(keys);
        expect(screen.getByText(/Discard this draft/)).toBeVisible();
        updateListing.mockRejectedValueOnce(new Error("Stale version"));
      }
      await user.keyboard("{Enter}");
      await waitFor(() => expect(updateListing).toHaveBeenCalledOnce());
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: keys
              ? "2026-01-01T00:00:00.000Z"
              : updatedAt.toISOString(),
            data: { price: sent, description: "Local edit" },
          },
        ],
      ]);
      expect(props.onSave).toHaveBeenCalledTimes(keys ? 0 : 1);
    },
  );

  it.each([null, 45])(
    "keeps the draft and old version while correcting cents after a conflict with %s",
    async (remote) => {
      const user = userEvent.setup();
      resource.listing = listing({ price: 19 });
      const props = {
        listingId: "listing-1",
        onDelete: vi.fn(),
        onSave: vi.fn(),
      };
      const view = render(<ListingForm {...props} />);
      const price = screen.getByLabelText("Price");
      const description = screen.getByLabelText("Description");
      fireEvent.change(description, { target: { value: "Local description" } });
      fireEvent.change(price, { target: { value: "19.07" } });
      resource.listing = listing({
        price: remote,
        updatedAt: new Date("2026-01-02"),
      });
      view.rerender(<ListingForm {...props} />);
      const warning = /Discard this draft/;
      expect(screen.getByText(warning)).toBeVisible();
      await user.click(price);
      await user.keyboard("{End}{Backspace}");
      expect(price).toHaveValue("19.0");
      await user.click(description);
      resource.listing = {
        ...resource.listing,
        updatedAt: new Date("2026-01-03"),
      };
      view.rerender(<ListingForm {...props} />);
      await user.click(price);
      await user.keyboard("{End}5");
      expect(price).toHaveValue("19.05");
      expect(screen.getByText(warning)).toBeVisible();
      updateListing.mockRejectedValueOnce(new Error("Stale version"));
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(updateListing).toHaveBeenCalledOnce());
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            data: { price: 19.05, description: "Local description" },
          },
        ],
      ]);
      expect(props.onSave).not.toHaveBeenCalled();
      expect(price).toHaveValue("19.05");
    },
  );

  it("recognizes restored and remotely matched amounts without dropping partial edits", async () => {
    resource.listing = listing({ price: 19 });
    const props = {
      listingId: "listing-1",
      onDelete: vi.fn(),
      onSave: vi.fn(),
      onPendingChangesChange: vi.fn(),
    };
    const view = render(<ListingForm {...props} />);
    const price = screen.getByLabelText("Price");
    fireEvent.change(price, { target: { value: "19." } });
    expect(props.onPendingChangesChange).toHaveBeenLastCalledWith(true);
    fireEvent.change(price, { target: { value: "19.00" } });
    expect(props.onPendingChangesChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    fireEvent.change(price, { target: { value: "27" } });
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
    resource.listing = listing({
      price: 27,
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    await waitFor(() =>
      expect(props.onPendingChangesChange).toHaveBeenLastCalledWith(false),
    );
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(updateListing).not.toHaveBeenCalled();
  });

  it("adopts a late snapshot without creating an unsaved draft", async () => {
    const onPendingChangesChange = vi.fn();
    const props = {
      listingId: "listing-1",
      onDelete: vi.fn(),
      onSave: vi.fn(),
      onPendingChangesChange,
    };
    const view = render(<ListingForm {...props} />);
    expect(screen.getByLabelText("Name")).toHaveValue("Cached name");

    resource.listing = listing({
      title: "Saved name",
      description: "Saved description",
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Saved name"),
    );
    expect(screen.getByLabelText("Description")).toHaveValue(
      "Saved description",
    );
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(onPendingChangesChange).toHaveBeenLastCalledWith(false);
    expect(updateListing).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Edited saved name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(updateListing).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
        data: expect.objectContaining({ title: "Edited saved name" }),
      }),
    );
  });

  it("retains changed fields through refresh, failed Save, and rollback", async () => {
    const onSave = vi.fn();
    const props = { listingId: "listing-1", onDelete: vi.fn(), onSave };
    const view = render(<ListingForm {...props} />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Draft name" },
    });
    resource.listing = listing({
      description: "Fresh description",
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    await waitFor(() =>
      expect(screen.getByLabelText("Description")).toHaveValue(
        "Fresh description",
      ),
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Draft name");

    let rejectWrite: ((error: Error) => void) | undefined;
    updateListing.mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        rejectWrite = reject;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(updateListing).toHaveBeenCalledOnce());
    resource.listing = listing({
      title: "Draft name",
      description: "Fresh description",
      updatedAt: new Date("2026-01-03"),
    });
    view.rerender(<ListingForm {...props} />);
    expect(screen.getByLabelText("Name")).toHaveValue("Draft name");
    resource.listing = listing({
      description: "Fresh description",
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    await act(async () => rejectWrite?.(new Error("Rejected write")));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save Changes" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Draft name");
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(updateListing).toHaveBeenLastCalledWith({
      id: "listing-1",
      expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
      data: {
        title: "Draft name",
        description: "Fresh description",
        price: undefined,
        privateNote: undefined,
        status: undefined,
      },
    });
  });

  it("retains a cultivar name change when linked data refreshes", async () => {
    const props = {
      listingId: "listing-1",
      onDelete: vi.fn(),
      onSave: vi.fn(),
    };
    const view = render(<ListingForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Use cultivar name" }));
    resource.listing = listing({
      cultivarReferenceId: "cultivar-1",
      description: "Fresh description",
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    await waitFor(() =>
      expect(screen.getByLabelText("Description")).toHaveValue(
        "Fresh description",
      ),
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Linked cultivar");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("keeps the draft and old version when a refresh changes the same field", async () => {
    const props = {
      listingId: "listing-1",
      onDelete: vi.fn(),
      onSave: vi.fn(),
    };
    const view = render(<ListingForm {...props} />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Local name" },
    });
    resource.listing = listing({
      title: "Remote name",
      updatedAt: new Date("2026-01-02"),
    });
    view.rerender(<ListingForm {...props} />);
    expect(screen.getByLabelText("Name")).toHaveValue("Local name");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your unsaved fields are still here",
    );
    updateListing.mockRejectedValueOnce(
      TRPCClientError.from<AppRouter>({
        error: {
          code: -32009,
          message: "A newer saved version exists.",
          data: { code: "CONFLICT", httpStatus: 409, zodError: null },
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(updateListing).toHaveBeenCalledOnce());
    expect(updateListing).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("Local name");
  });
});
