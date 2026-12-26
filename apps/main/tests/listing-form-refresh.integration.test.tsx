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
      listing({
        ...data,
        price: data.price === undefined ? resource.listing.price : data.price,
        updatedAt: new Date("2026-01-03"),
      }),
    );
  });

  function renderPriceEditor(
    price: number | null,
    fields: Partial<ListingCollectionItem> = {},
  ) {
    resource.listing = listing({ price, ...fields });
    const props = {
      listingId: resource.listing.id,
      formRef: createRef<ListingFormHandle>(),
      onDelete: vi.fn(),
      onSave: vi.fn(),
      onPendingChangesChange: vi.fn(),
    };
    const view = render(<ListingForm {...props} />);
    return {
      ...props,
      user: userEvent.setup(),
      price: screen.getByLabelText<HTMLInputElement>("Price"),
      save: screen.getByRole("button", { name: "Save Changes" }),
      refresh(changes: Partial<ListingCollectionItem>) {
        resource.listing = listing({
          updatedAt: new Date("2026-01-02"),
          ...changes,
        });
        view.rerender(<ListingForm {...props} />);
      },
    };
  }

  it.each([
    ["", null],
    ["0", 0],
    ["37", 37],
    ["$1234", 1234],
  ])("saves price %j without changing its units", async (value, price) => {
    const { onSave, save } = renderPriceEditor(19);
    fireEvent.change(screen.getByLabelText("Price"), { target: { value } });
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(updateListing.mock.calls).toMatchObject([[{ data: { price } }]]);
  });

  it.each(["12.5", "12.50", "$12.50"])(
    "omits an equivalent saved price %s on unrelated edits",
    async (value) => {
      const { user, price, save } = renderPriceEditor(12.5);
      expect(price).toHaveValue("12.5");
      fireEvent.change(price, { target: { value } });
      expect(save).toBeDisabled();
      await user.type(screen.getByLabelText("Description"), " edited");
      await user.click(save);
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            data: {
              price: undefined,
              description: "Cached description edited",
            },
          },
        ],
      ]);
    },
  );

  it("keeps invalid price drafts out of manual, close and navigation saves", async () => {
    const { price, formRef, save } = renderPriceEditor(19);
    for (const value of [
      "12.50",
      "$12.50",
      "12.00",
      "12,50",
      "9007199254740993",
      "19.0000000000000001",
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
    fireEvent.click(save);
    expect(await screen.findByText(/Enter whole dollars/)).toBeVisible();
    expect(updateListing).not.toHaveBeenCalled();
  });

  it.each([
    [123, 1, 3, "50\n", 150],
    [12.75, 0, 5, "05\r\n", 5],
    [1275, 0, 2, "27\n", 2775],
  ] as const)(
    "pastes a spreadsheet cell into %s at %i",
    async (initial, start, end, text, expected) => {
      const { user, price: field, save } = renderPriceEditor(initial);
      await user.click(field);
      field.setSelectionRange(start, end);
      await user.paste(text);
      await user.click(save);
      expect(updateListing.mock.calls).toMatchObject([
        [{ data: { price: expected } }],
      ]);
    },
  );

  it("rejects multiple spreadsheet cells without replacing the current price", async () => {
    const { user, price: field, save } = renderPriceEditor(12.75);
    await user.click(field);
    field.setSelectionRange(3, 5);
    await user.paste("12\n50");
    expect(field).toHaveValue("12.75");
    expect(await screen.findByText("Paste one price at a time.")).toBeVisible();
    await user.click(save);
    expect(screen.getByText("Paste one price at a time.")).toBeVisible();
    expect(updateListing).not.toHaveBeenCalled();
  });

  it.each([
    [null, "19", ""],
    [27, "027", "027"],
  ] as const)(
    "keeps the refreshed price %s with a local description",
    async (remote, local, shown) => {
      const { refresh, price, save, onSave } = renderPriceEditor(19);
      fireEvent.change(price, { target: { value: local } });
      fireEvent.change(screen.getByLabelText("Description"), {
        target: { value: "Local edit" },
      });
      refresh({ price: remote });
      await waitFor(() => expect(price).toHaveValue(shown));
      fireEvent.click(save);
      await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
            data: { description: "Local edit", price: undefined },
          },
        ],
      ]);
    },
  );

  it("keeps a newer publication and cleared notes when saving only a price", async () => {
    const { refresh, save, onSave } = renderPriceEditor(19, {
      status: "HIDDEN",
      privateNote: "Old note",
    });
    fireEvent.change(screen.getByLabelText("Price"), {
      target: { value: "27" },
    });
    refresh({ price: 19, description: null });
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(screen.getByLabelText("Private Notes")).toHaveValue("");
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(updateListing.mock.calls).toMatchObject([
      [
        {
          expectedUpdatedAt: "2026-01-02T00:00:00.000Z",
          data: {
            price: 27,
            status: undefined,
            description: undefined,
            privateNote: undefined,
          },
        },
      ],
    ]);
  });

  it.each([
    [19, 45, "197", "19", "195"],
    [19, null, "197", "19", "195"],
    [null, 45, "7", "", "5"],
  ] as const)(
    "preserves the focused price %s when %s arrives between keystrokes",
    async (initial, remote, entry, partial, corrected) => {
      const { refresh, user, price, save, onSave } = renderPriceEditor(initial);
      await user.clear(price);
      await user.type(price, entry);
      await user.keyboard("{Backspace}");
      expect(price).toHaveValue(partial);
      refresh({ price: remote });
      expect(price).toHaveFocus();
      expect(price).toHaveValue(partial);
      await user.keyboard("5");
      expect(price).toHaveValue(corrected);
      expect(screen.getByText(/Discard this draft/)).toBeVisible();
      updateListing.mockRejectedValueOnce(new Error("Stale version"));
      await user.click(save);
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            data: { price: Number(corrected) },
          },
        ],
      ]);
      expect(onSave).not.toHaveBeenCalled();
    },
  );

  it.each([
    [19, null, "25", 25],
    [125, 12, "9", 129],
    [19, null, "", undefined],
    [125, 12, "", undefined],
  ] as const)(
    "protects version when %s momentarily matches %s before typing %j",
    async (initial, remote, keys, sent) => {
      const { refresh, user, price, onSave } = renderPriceEditor(initial);
      fireEvent.change(screen.getByLabelText("Description"), {
        target: { value: "Local edit" },
      });
      await user.click(price);
      const match = String(remote ?? "");
      price.setSelectionRange(match.length, price.value.length);
      const updatedAt = new Date("2026-01-02");
      refresh({ price: remote, updatedAt });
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
      expect(onSave).toHaveBeenCalledTimes(keys ? 0 : 1);
    },
  );

  it.each([null, 45])(
    "keeps the draft and old version while correcting an invalid price after a conflict with %s",
    async (remote) => {
      const { refresh, user, price, save, onSave } = renderPriceEditor(19);
      const description = screen.getByLabelText("Description");
      fireEvent.change(description, { target: { value: "Local description" } });
      fireEvent.change(price, { target: { value: "19.07" } });
      refresh({ price: remote });
      const warning = /Discard this draft/;
      expect(screen.getByText(warning)).toBeVisible();
      await user.click(price);
      await user.keyboard("{End}{Backspace}{Backspace}{Backspace}");
      expect(price).toHaveValue("19");
      await user.click(description);
      refresh({ price: remote, updatedAt: new Date("2026-01-03") });
      await user.click(price);
      await user.keyboard("{End}5");
      expect(price).toHaveValue("195");
      expect(screen.getByText(warning)).toBeVisible();
      updateListing.mockRejectedValueOnce(new Error("Stale version"));
      await user.click(save);
      await waitFor(() => expect(updateListing).toHaveBeenCalledOnce());
      expect(updateListing.mock.calls).toMatchObject([
        [
          {
            expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            data: { price: 195, description: "Local description" },
          },
        ],
      ]);
      expect(onSave).not.toHaveBeenCalled();
      expect(price).toHaveValue("195");
    },
  );

  it("recognizes restored and remotely matched amounts without dropping partial edits", async () => {
    const { refresh, price, save, onPendingChangesChange } =
      renderPriceEditor(19);
    fireEvent.change(price, { target: { value: "19." } });
    expect(onPendingChangesChange).toHaveBeenLastCalledWith(true);
    fireEvent.change(price, { target: { value: "19.00" } });
    expect(onPendingChangesChange).toHaveBeenLastCalledWith(false);
    expect(save).toBeDisabled();
    fireEvent.change(price, { target: { value: "27" } });
    expect(save).toBeEnabled();
    refresh({ price: 27 });
    await waitFor(() =>
      expect(onPendingChangesChange).toHaveBeenLastCalledWith(false),
    );
    expect(save).toBeDisabled();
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
