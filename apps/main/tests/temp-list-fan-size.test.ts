import { describe, expect, it } from "vitest";
import {
  createTempListSpreadsheet,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  findFanSizeColumn,
  readTempListSheet,
  suggestTempColumnMapping,
} from "@/app/(public)/playground/_lib/temp-list-spreadsheet";

describe("Playground fan sizes", () => {
  it("copies only selected fan sizes and preserves the source column on a round trip", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Name", "Fan size", "Price", "Description", "Private note"],
        ["Sun", "Single fan", 12.5, "Gold\nEarly", "Row 1"],
        ["Sun", "Double fan", 22, "", "Row 2"],
        ["Moon", "", 15, "White", "Row 3"],
        ["Rose", "Double fan", 18, "Double fan · Red", "Row 4"],
      ],
    };
    const original = structuredClone(sheet);
    const mapping = suggestTempColumnMapping(sheet, 0);
    const plain = readTempListSheet(sheet, 0, mapping).listings;
    expect(plain.map((row) => row.description)).toEqual([
      "Gold\nEarly",
      "",
      "White",
      "Double fan · Red",
    ]);
    const fanSize = findFanSizeColumn(sheet, 0, mapping);
    expect(fanSize).toBe(1);
    const { listings } = readTempListSheet(sheet, 0, { ...mapping, fanSize });
    expect(listings.map((row) => row.description)).toEqual([
      "Single fan · Gold\nEarly",
      "Double fan",
      "White",
      "Double fan · Red",
    ]);
    expect(sheet).toEqual(original);
    const download = createTempListSpreadsheet(
      listings.map((listing) => toTempPreviewRow(listing, null)),
    ).sheets[0]!;
    const saved = suggestTempColumnMapping(download, 0);
    expect(findFanSizeColumn(download, 0, saved)).toBeNull();
    expect(readTempListSheet(download, 0, saved).listings).toMatchObject(
      listings.map(
        ({ name, price, description, privateNote, extraFields }) => ({
          name,
          price,
          description,
          privateNote,
          extraFields,
        }),
      ),
    );
  });

  it("uses only the selected unit, even when the description mentions another offer", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Name", "Fan size", "Description"],
        ["Sun", "Double fan", "Ask about the single fan price."],
      ],
    };
    const mapping = { ...suggestTempColumnMapping(sheet, 0), fanSize: 1 };
    expect(readTempListSheet(sheet, 0, mapping).listings[0]?.description).toBe(
      "Double fan · Ask about the single fan price.",
    );
  });

  it.each([
    ["Private note", "Single fan", "Double fan"],
    ["Comments", "Single fan", "Double fan"],
    ["Fan size", "Single fan", "Hold for pickup"],
    ["Fan size", "Double fan", "Single fan · private"],
    ["Fan size", "", ""],
    ["Fan size", "DF", "SF"],
  ])(
    "ignores a stale size mapping for %s (%s, %s)",
    (header, first, second) => {
      const sheet = {
        name: "Sale",
        rows: [
          ["Name", header, "Description"],
          ["Sun", first, "Gold"],
          ["Moon", second, "Silver"],
        ],
      };
      const mapping = { ...suggestTempColumnMapping(sheet, 0), fanSize: 1 };
      expect(findFanSizeColumn(sheet, 0, mapping)).toBeNull();
      expect(
        readTempListSheet(sheet, 0, mapping).listings.map(
          (row) => row.description,
        ),
      ).toEqual(["Gold", "Silver"]);
    },
  );

  it("requires a unique, unused size column and validates the combined description", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Name", "Fan size", "Description", "FAN SIZE"],
        ["Sun", "Single fan", "a".repeat(10_000), "Double fan"],
      ],
    };
    const mapping = { ...suggestTempColumnMapping(sheet, 0), fanSize: 1 };
    expect(findFanSizeColumn(sheet, 0, mapping)).toBeNull();
    const one = { ...sheet, rows: sheet.rows.map((row) => row.slice(0, 3)) };
    expect(findFanSizeColumn(one, null, mapping)).toBeNull();
    expect(
      findFanSizeColumn(one, 0, { ...mapping, privateNote: 1 }),
    ).toBeNull();
    expect(readTempListSheet(one, 0, mapping).issues).toMatchObject([
      { rowNumber: 2, errors: [{ field: "description" }] },
    ]);
  });
});
