import {
  getCatalogImportRowDisposition,
  prepareCatalogImportListing,
  type CatalogImportRow,
} from "./catalog-importer";

export function getDuplicateGroups(rows: CatalogImportRow[]) {
  const rowsBySourceRow = new Map(rows.map((row) => [row.sourceRow, row]));
  const groups = new Map<number, CatalogImportRow[]>();

  for (const row of rows) {
    if (row.duplicateOfSourceRow === null) {
      continue;
    }

    const firstRow = rowsBySourceRow.get(row.duplicateOfSourceRow);
    if (!firstRow) {
      continue;
    }

    const group = groups.get(firstRow.sourceRow) ?? [firstRow];
    group.push(row);
    groups.set(firstRow.sourceRow, group);
  }

  return [...groups.entries()].map(([sourceRow, duplicateRows]) => ({
    id: `source-row-${sourceRow}:duplicate-group`,
    rows: duplicateRows,
  }));
}

export function getDistinctOffers(
  rows: CatalogImportRow[],
  ready: ReadonlySet<string>,
  existing: ReadonlyMap<string, unknown>,
) {
  return getDuplicateGroups(rows).flatMap(({ rows: group }) => {
    const [first, second] = group;
    if (
      group.length !== 2 ||
      !first ||
      !second ||
      first.id === second.id ||
      first.linkState !== "linked" ||
      second.linkState !== "linked" ||
      !ready.has(first.id) ||
      existing.has(first.id) ||
      first.duplicateAccepted ||
      second.duplicateAccepted ||
      getCatalogImportRowDisposition({ ...second, duplicateAccepted: true }) !==
        "ready"
    )
      return [];

    const a = prepareCatalogImportListing(first);
    const b = prepareCatalogImportListing(second);
    if (
      !a.cultivarReferenceId ||
      a.cultivarReferenceId !== b.cultivarReferenceId ||
      a.title !== b.title ||
      a.price === null ||
      b.price === null ||
      !a.description ||
      !b.description ||
      a.description.replace(/\s+/g, " ").toLowerCase() ===
        b.description.replace(/\s+/g, " ").toLowerCase()
    )
      return [];

    return [
      {
        firstId: first.id,
        secondId: second.id,
        title: a.title,
        offers: [
          { price: a.price, description: a.description },
          { price: b.price, description: b.description },
        ],
      },
    ];
  });
}
