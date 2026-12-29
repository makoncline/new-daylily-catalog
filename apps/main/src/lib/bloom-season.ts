export const BLOOM_SEASON_ORDER = [
  "Extra Early",
  "Early",
  "Early-Midseason",
  "Midseason",
  "Midseason-Late",
  "Late",
  "Very Late",
];

// AHS season 139 changed labels. Older catalog links used Late-Midseason.
export function bloomSeasonLabel(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  return /^(mid-late|late-midseason|midseason-late)$/i.test(value.trim())
    ? "Midseason-Late"
    : value;
}
