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
const season139 = ["Midseason-Late", "Mid-Late", "Late-Midseason"];

function isSeason139(value: string) {
  return season139.some(
    (label) => label.toLowerCase() === value.trim().toLowerCase(),
  );
}

export function bloomSeasonLabel(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  return value
    .split(/([|,] *)/)
    .map((part) => (isSeason139(part) ? "Midseason-Late" : part))
    .join("");
}

export function bloomSeasonFilter(value?: string) {
  return value
    ?.split("|")
    .flatMap((part) => (isSeason139(part) ? season139 : [part]))
    .join("|");
}
