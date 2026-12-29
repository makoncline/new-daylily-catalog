import { normalizeCanonicalText } from "../../src/lib/search-normalization.ts";
import contract from "../scrape/v2-ahs-source-field-contract.json" with { type: "json" };

export function normalizeCultivarName(name) {
  return name ? normalizeCanonicalText(name) || null : null;
}

export const COMPARABLE_COLUMNS = [
  ...contract.storedDirectly.filter((k) => k !== "last_updated" && k !== "id"),
  ...Object.values(contract.transformed).map((x) => x.target),
  "link_normalized_name",
];

function escapeSqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function toSqlValue(value) {
  if (value == null) {
    return "NULL";
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot serialize non-finite number: ${value}`);
    }

    return Number.isInteger(value) ? String(value) : value.toString();
  }

  return escapeSqlString(value);
}
