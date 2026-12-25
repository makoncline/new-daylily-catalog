"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpDown,
  ChevronDown,
  Download,
  ExternalLink,
  Flower2,
  LockKeyhole,
  PencilLine,
  Printer,
  Search,
  X,
} from "lucide-react";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { createSpreadsheetCsv } from "@/lib/catalog-importer";
import { normalizeSearchText } from "@/lib/search-normalization";
import { fromCultivarRouteSegment } from "@/lib/utils/cultivar-utils";
import styles from "./preview-catalog.module.css";
import type { PreviewCatalog } from "./types";

type Props = {
  catalog: PreviewCatalog;
  onEdit: () => void;
  onUpgrade: () => void;
  onTrack: (
    event:
      | "search"
      | "empty_search"
      | "sort"
      | "download"
      | "print"
      | "source"
      | "row_open",
  ) => void;
  busy: boolean;
  error: string | null;
  controls?: React.ReactNode;
  recovery?: React.ReactNode;
};

const masked = {
  // eslint-disable-next-line shadcn/no-unknown-classes -- Exclude draft contents from PostHog.
  className: "ph-no-capture",
  "data-sentry-mask": true,
};
const offer = SUBSCRIPTION_CONFIG.OFFER;
const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function spreadsheetText(value: string) {
  return /^[\s\p{Cf}\p{Cc}]*[=+@＝＋－＠-]|^[\t\r\n]/u.test(value)
    ? "'" + value
    : value;
}

type Row = PreviewCatalog["rows"][number];

function hasReference({ reference }: Row) {
  return (
    reference &&
    /^cr-(?:v2-)?ahs-\d+$/.test(reference.id) &&
    fromCultivarRouteSegment(reference.slug)
  );
}

function verifiedThumbnail({ reference }: Row) {
  if (!reference?.thumbnailUrl) return;
  const match =
    /^https:\/\/media\.daylilycatalog\.com\/cultivars\/([a-zA-Z0-9_-]+)\/[a-zA-Z0-9_-]+\/thumb-200\.webp$/.exec(
      reference.thumbnailUrl,
    );
  if (match?.[1] === reference.id) return reference.thumbnailUrl;
}

function CultivarName({
  row,
  onTrack,
}: {
  row: Row;
  onTrack: Props["onTrack"];
}) {
  const [failed, setFailed] = useState(false);
  const { reference, name } = row;
  const note = sourceNote(row);
  const label = (
    <span>
      <span>{name}</span>
      {note && <small>{note}</small>}
    </span>
  );
  if (!reference || !hasReference(row)) return label;
  const thumbnail = verifiedThumbnail(row);
  return (
    <a
      {...masked}
      href={"https://daylilycatalog.com/cultivar/" + reference.slug}
      title="Open cultivar reference in a new tab"
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      onClick={() => onTrack("row_open")}
    >
      {thumbnail && !failed && (
        // eslint-disable-next-line @next/next/no-img-element -- The source is a pre-sized first-party thumbnail.
        <img
          {...masked}
          src={thumbnail}
          width={48}
          height={48}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
      {label}
      <ExternalLink size={13} aria-hidden />
    </a>
  );
}

function sourceNote(row: Row) {
  if (row.veryLimited) return "Very limited on price list";
  return row.limited ? "Limited on price list" : "";
}

function downloadCatalog({
  rows,
  sourceName,
  season,
  checkedAt,
}: PreviewCatalog) {
  const hasNotes = rows.some(sourceNote);
  const checked = Date.parse(checkedAt);
  const noteHeading = Number.isFinite(checked)
    ? "Price list note (" + date.format(checked) + ")"
    : "Original price list note";
  const csv = createSpreadsheetCsv([
    ["Name", "Price", "Unit", ...(hasNotes ? [noteHeading] : [])],
    ...rows.map((row) => [
      spreadsheetText(row.name),
      row.priceCents === null ? "" : (row.priceCents / 100).toFixed(2),
      spreadsheetText(row.unit),
      ...(hasNotes ? [sourceNote(row)] : []),
    ]),
  ]);
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  const filename = [sourceName, season]
    .join("-")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 100);
  link.download = filename + "-draft.csv";
  link.href = url;
  link.className = masked.className;
  link.setAttribute("data-sentry-mask", "");
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function PreviewCatalogView({
  catalog,
  onEdit,
  onUpgrade,
  onTrack,
  busy,
  error,
  controls,
  recovery,
}: Props) {
  const {
    sourceName,
    sourceUrl,
    season,
    checkedAt,
    rows,
    review = [],
  } = catalog;
  const showUnits = rows.some((row) => row.unit.trim());
  const pro = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("name");
  const [fileError, setFileError] = useState<string | null>(null);
  const [upgrading, setUpgrading] = useState(false);

  function showFirstMatch() {
    if (start.current && start.current.getBoundingClientRect().top < 0) {
      start.current.scrollIntoView();
    }
  }

  function clearSearch() {
    showFirstMatch();
    setQuery("");
  }

  const search = normalizeSearchText(query);
  const visible = useMemo(() => {
    const matches = rows.filter((row) =>
      normalizeSearchText(row.name).includes(search),
    );
    return matches.sort((a, b) => {
      if (order !== "name" && a.priceCents !== b.priceCents) {
        if (a.priceCents === null) return 1;
        if (b.priceCents === null) return -1;
        return (a.priceCents - b.priceCents) * (order === "low" ? 1 : -1);
      }
      return names.compare(a.name, b.name);
    });
  }, [rows, search, order]);
  const empty = visible.length === 0;
  const trackSearch = useEffectEvent(() =>
    onTrack(empty ? "empty_search" : "search"),
  );
  useEffect(() => {
    if (!search) return;
    const timer = window.setTimeout(trackSearch, 750);
    return () => window.clearTimeout(timer);
  }, [search, empty]);

  function printList() {
    const current = new URL(window.location.href);
    const share =
      current.pathname === "/playground" && current.searchParams.has("catalog");
    if (current.hash || (current.search && !share)) {
      setFileError(
        "This address may contain a private link. Download the CSV instead.",
      );
      return;
    }
    setFileError(null);
    onTrack("print");
    // Print headers can include the entire address.
    if (share) history.replaceState(history.state, "", current.pathname);
    try {
      window.print();
    } finally {
      if (share) history.replaceState(history.state, "", current.href);
    }
  }

  function save() {
    setFileError(null);
    try {
      downloadCatalog(catalog);
      onTrack("download");
    } catch {
      setFileError("Could not download the CSV. Try again or print the list.");
    }
  }

  const status = busy ? (
    <p role="status">
      {upgrading ? "Preparing Pro options…" : "Preparing your copy…"}
    </p>
  ) : error ? (
    <>
      <p role="alert">{error}</p>
      {recovery}
    </>
  ) : null;
  const checked = Date.parse(checkedAt);
  return (
    <main {...masked}>
      <div className={styles.catalog}>
        <header className={styles.masthead}>
          <div className={styles.frame}>
            <div className={styles.brand}>
              <strong>
                <Flower2 size={23} aria-hidden /> Daylily Catalog
              </strong>
              <span>
                <LockKeyhole size={15} aria-hidden /> Unlisted draft
              </span>
            </div>
            <div className={styles.cover}>
              <p className={styles.season}>{season}</p>
              <h1>{sourceName}</h1>
              <div className={styles.edit}>
                <button
                  {...masked}
                  type="button"
                  disabled={busy || !rows.length}
                  onClick={() => {
                    setUpgrading(false);
                    onEdit();
                  }}
                >
                  <PencilLine size={17} aria-hidden /> Edit a free copy
                </button>
                <span>Playground · No signup</span>
              </div>
              {!upgrading && status}
            </div>
          </div>
        </header>
        <div className={styles.frame}>
          <div className={styles.source}>
            {/^https:\/\//i.test(sourceUrl) && (
              <a
                {...masked}
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                onClick={() => onTrack("source")}
              >
                Original list <ExternalLink size={14} aria-hidden />
              </a>
            )}
            {Number.isFinite(checked) && (
              <span>
                Checked <time dateTime={checkedAt}>{date.format(checked)}</time>
              </span>
            )}
            <span>Availability is unconfirmed.</span>
            <span>Anyone with the link can view this draft.</span>
            {!!rows.length && (
              <button
                {...masked}
                type="button"
                disabled={busy}
                onClick={() => pro.current?.focus()}
              >
                Pro options <ArrowDown size={14} aria-hidden />
              </button>
            )}
          </div>
          <div className={styles.notices}>
            {review.length > 0 && (
              <section className={styles.review}>
                <button
                  {...masked}
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {review.length}{" "}
                  {review.length === 1 ? "review note" : "review notes"}{" "}
                  <ChevronDown size={16} aria-hidden />
                </button>
                <div>
                  <p>The table and CSV exclude entries on hold.</p>
                  <ul>
                    {review.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
            {rows.some(
              (row) => hasReference(row) && verifiedThumbnail(row),
            ) && <p>Images are generated cultivar references.</p>}
          </div>
          {controls}
          <div ref={start} />
          <div className={styles.toolbar}>
            <div className={styles.filters}>
              <div className={styles.search}>
                <Search size={19} aria-hidden />
                <input
                  {...masked}
                  type="search"
                  placeholder="Search cultivars"
                  aria-label="Search cultivars"
                  value={query}
                  autoComplete="off"
                  onChange={(event) => {
                    showFirstMatch();
                    setQuery(event.target.value);
                  }}
                />
                {query && (
                  <button
                    {...masked}
                    type="button"
                    aria-label="Clear search"
                    onClick={clearSearch}
                  >
                    <X size={17} aria-hidden />
                  </button>
                )}
              </div>
              <label className={styles.sort}>
                <ArrowUpDown size={16} aria-hidden />
                <select
                  {...masked}
                  aria-label="Sort listings"
                  value={order}
                  onChange={(event) => {
                    showFirstMatch();
                    setOrder(event.target.value);
                    onTrack("sort");
                  }}
                >
                  <option value="name">Name A–Z</option>
                  <option value="low">Low price</option>
                  <option value="high">High price</option>
                </select>
                <ChevronDown size={16} aria-hidden />
              </label>
            </div>
            <div className={styles.count} role="status">
              {search && visible.length + " of "}
              {rows.length} {rows.length === 1 ? "cultivar" : "cultivars"}
            </div>
            <div className={styles.tools}>
              <button
                {...masked}
                type="button"
                aria-label="Download full CSV"
                disabled={!rows.length}
                onClick={save}
              >
                <Download size={17} aria-hidden /> Full CSV
              </button>
              <button
                {...masked}
                type="button"
                aria-label="Print visible cultivars"
                disabled={empty}
                onClick={printList}
              >
                <Printer size={17} aria-hidden /> Print
              </button>
            </div>
            {fileError && <p role="alert">{fileError}</p>}
          </div>

          {empty ? (
            <div className={styles.empty}>
              {rows.length ? (
                <>
                  <p>No matching cultivars.</p>
                  <button {...masked} type="button" onClick={clearSearch}>
                    Show all cultivars
                  </button>
                </>
              ) : (
                <p>This draft has no entries. Check the original list.</p>
              )}
            </div>
          ) : (
            <table aria-label="Draft catalog">
              <thead>
                <tr>
                  <th scope="col">Cultivar</th>
                  <th scope="col">Source</th>
                  {showUnits && <th scope="col">Unit</th>}
                  <th scope="col">Price (USD)</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.sourceRow}>
                    <th scope="row">
                      <CultivarName row={row} onTrack={onTrack} />
                    </th>
                    <td>{row.sourceRow}</td>
                    {showUnits && <td>{row.unit || "Unspecified"}</td>}
                    <td>
                      {row.priceCents === null
                        ? "Unpriced"
                        : money.format(row.priceCents / 100)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!!rows.length && (
            <section className={styles.pro}>
              <div>
                <h2>Publish with {offer.PRODUCT_NAME}</h2>
                <p>
                  Optional paid membership · {offer.MONTHLY_USD} per month or{" "}
                  {offer.ANNUAL_USD} per year.
                </p>
                <p>
                  Only publish with the grower’s permission. This link grants
                  review access only.
                </p>
              </div>
              <button
                {...masked}
                ref={pro}
                type="button"
                disabled={busy}
                onClick={() => {
                  setUpgrading(true);
                  onUpgrade();
                }}
              >
                {SUBSCRIPTION_CONFIG.COPY.CTA.UPGRADE_TO_PRO}{" "}
                <ArrowRight size={16} aria-hidden />
              </button>
              {upgrading && status}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
