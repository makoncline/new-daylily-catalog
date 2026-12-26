import "fake-indexeddb/auto";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCatalogImporterSession } from "@/hooks/use-catalog-importer-session";
import {
  clearCatalogImporterDraft,
  readCatalogImporterDraft,
  replaceCatalogImporterDraft,
} from "@/lib/catalog-importer-draft";

vi.mock("@/lib/catalog-importer-draft", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/catalog-importer-draft")>();
  return {
    ...original,
    replaceCatalogImporterDraft: vi.fn(original.replaceCatalogImporterDraft),
  };
});

const spreadsheet = (fileName: string) => ({
  fileName,
  sheets: [
    {
      name: "Catalog",
      rows: [
        ["name", "price"],
        ["Garden Bloom", "15"],
      ],
    },
  ],
});

describe("catalog importer session", () => {
  beforeEach(async () => {
    await clearCatalogImporterDraft();
    vi.mocked(replaceCatalogImporterDraft).mockClear();
  });

  it("flushes queued edits and clear before a replacement workbook is restored", async () => {
    const original = await vi.importActual<
      typeof import("@/lib/catalog-importer-draft")
    >("@/lib/catalog-importer-draft");
    let releaseWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    vi.mocked(replaceCatalogImporterDraft).mockImplementationOnce(
      async (draft, expected) => {
        await heldWrite;
        return original.replaceCatalogImporterDraft(draft, expected);
      },
    );
    const editor = renderHook(() => useCatalogImporterSession());
    const firstProjectId = editor.result.current.session.projectId;
    let flushed!: Promise<void>;
    act(() => {
      void editor.result.current.commitSession({
        parsedSpreadsheet: spreadsheet("first.csv"),
      });
      void editor.result.current.resetSession();
      void editor.result.current.commitSession({
        parsedSpreadsheet: spreadsheet("replacement.csv"),
        headerRowIndex: 0,
        mapping: {
          cultivarReferenceId: null,
          description: null,
          price: 1,
          privateNote: null,
          title: 0,
        },
      });
      flushed = editor.result.current.flushDraft();
    });
    expect(editor.result.current.session.parsedSpreadsheet?.fileName).toBe(
      "replacement.csv",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
    await act(async () => {
      releaseWrite();
      await flushed;
    });
    editor.unmount();
    const restored = await readCatalogImporterDraft();
    const dashboard = renderHook(() => useCatalogImporterSession(restored));
    expect(dashboard.result.current.session.parsedSpreadsheet?.fileName).toBe(
      "replacement.csv",
    );
    expect(dashboard.result.current.session.projectId).not.toBe(firstProjectId);
    dashboard.unmount();
  });

  it("keeps clear behind an unfinished write so progress cannot return on reload", async () => {
    const original = await vi.importActual<
      typeof import("@/lib/catalog-importer-draft")
    >("@/lib/catalog-importer-draft");
    let releaseWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    vi.mocked(replaceCatalogImporterDraft).mockImplementationOnce(
      async (draft, expected) => {
        await heldWrite;
        return original.replaceCatalogImporterDraft(draft, expected);
      },
    );
    const editor = renderHook(() => useCatalogImporterSession());
    let flushed!: Promise<void>;
    act(() => {
      void editor.result.current.commitSession({
        parsedSpreadsheet: spreadsheet("cleared.csv"),
      });
      void editor.result.current.resetSession();
      flushed = editor.result.current.flushDraft();
    });
    await act(async () => {
      releaseWrite();
      await flushed;
    });
    editor.unmount();
    expect(await readCatalogImporterDraft()).toBeNull();
  });

  it("saves rapid changes against the last successful write in this tab", async () => {
    const editor = renderHook(() => useCatalogImporterSession());
    await act(async () => {
      const first = editor.result.current.commitSession({
        parsedSpreadsheet: spreadsheet("current.csv"),
        mapping: {
          title: 0,
          price: 1,
          description: null,
          privateNote: null,
          cultivarReferenceId: null,
        },
      });
      const second = editor.result.current.commitSession({
        importListTitle: "S",
      });
      const third = editor.result.current.commitSession({
        importListTitle: "Spring",
      });
      expect(await Promise.all([first, second, third])).toEqual([
        true,
        true,
        true,
      ]);
    });
    expect(editor.result.current.storageWarning).toBeNull();
    expect((await readCatalogImporterDraft())?.importListTitle).toBe("Spring");
    editor.unmount();
  });

  it("rejects stale edits and clears even when both tabs opened the same project", async () => {
    const current = renderHook(() => useCatalogImporterSession());
    await act(() =>
      current.result.current.commitSession({
        parsedSpreadsheet: spreadsheet("current.csv"),
      }),
    );
    const saved = await readCatalogImporterDraft();
    const stale = renderHook(() => useCatalogImporterSession(saved));
    await act(() =>
      current.result.current.commitSession({
        importListTitle: "Current title",
      }),
    );
    await act(async () => {
      expect(await stale.result.current.commitSession()).toBe(false);
    });
    await act(() =>
      stale.result.current.commitSession({ importListTitle: "Old title" }),
    );
    expect(stale.result.current.storageWarning).toMatch(/Another tab/);
    await act(async () => {
      expect(await stale.result.current.resetSession()).toBe(false);
    });
    expect(stale.result.current.session.importListTitle).toBe("Old title");
    expect((await readCatalogImporterDraft())?.importListTitle).toBe(
      "Current title",
    );
    expect(stale.result.current.storageWarning).toMatch(/Another tab/);
    current.unmount();
    stale.unmount();
  });
});
