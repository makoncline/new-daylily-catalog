"use client";

import {
  createTempListSpreadsheet,
  TEMP_TEXT_CARD_COLORS,
  type TempPreviewRow,
} from "./temp-list";
import { normalizeCatalogImportName } from "./temp-list-values";
import { downloadCatalogImportFile } from "@/lib/catalog-importer-file";
import type { jsPDF } from "jspdf";
import {
  CULTIVAR_NOTE_TOP_HEADER,
  CULTIVAR_SHEET_SIZE,
  CULTIVAR_TEXT_LEFT,
  CULTIVAR_TEXT_WIDTH,
  getCultivarShareImagePath,
  SOCIAL_CARD_SIZE,
} from "@/lib/social-card";
import { toCultivarRouteSegment } from "@/lib/utils/cultivar-utils";
import { formatPrice } from "@/lib/utils";

export function downloadTempListSpreadsheet(rows: TempPreviewRow[]) {
  const spreadsheet = createTempListSpreadsheet(rows);
  return downloadCatalogImportFile({
    fileName: spreadsheet.fileName,
    spreadsheet,
  });
}

export type SaleCardImage = { data: Uint8Array; noteTop: number };

function drawSaleDetails(
  pdf: jsPDF,
  { listing, match }: TempPreviewRow,
  left: number,
  top: number,
  scale: number,
  ink: string,
  noteTop: number,
) {
  const width = CULTIVAR_SHEET_SIZE.width * scale;
  const height = CULTIVAR_SHEET_SIZE.height * scale;
  const inset = CULTIVAR_TEXT_LEFT * scale;
  const price = listing.price === null ? "" : formatPrice(listing.price);
  const priceSize = 52 * scale;
  pdf.setFont("helvetica", "bold").setFontSize(priceSize);
  const priceWidth = price ? pdf.getTextWidth(price) + priceSize : 0;
  if (price) {
    const x = left + width - priceWidth - inset * 0.65;
    const y = top + inset * 0.65;
    const radius = priceSize * 0.48;
    pdf.setFillColor("#f1f5f9");
    pdf.roundedRect(x, y, priceWidth, priceSize * 1.5, radius, radius, "F");
    pdf.setTextColor("#0f172a");
    pdf.text(price, x + priceWidth / 2, y + priceSize * 1.1, {
      align: "center",
    });
  }

  pdf.setTextColor(ink);
  let textTop = top + noteTop * scale;
  if (!match) {
    const titleSize = 48 * scale;
    pdf.setFontSize(titleSize);
    const title = pdf.splitTextToSize(
      listing.name,
      width - 2 * inset - priceWidth,
    ) as string[];
    textTop = top + 2 * inset + title.length * titleSize * 1.15;
    if (textTop > top + height)
      throw new Error("Shorten the flower name to fit the card.");
    pdf.text(title, left + inset, top + inset + titleSize, {
      lineHeightFactor: 1.15,
    });
  }

  const customName =
    match &&
    normalizeCatalogImportName(listing.name) !==
      normalizeCatalogImportName(match.displayName)
      ? listing.name
      : "";
  const note = [customName, listing.description.trim()]
    .filter(Boolean)
    .join("\n");
  if (!note) return;
  const noteWidth = match ? CULTIVAR_TEXT_WIDTH * scale : width - 2 * inset;
  const bottom = top + height - 38 * scale;
  pdf.setFont("helvetica", "normal");
  for (let size = Math.round(32 * scale); size >= 7; size -= 0.5) {
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(note, noteWidth) as string[];
    const firstLine = bottom - (lines.length - 1) * size * 1.18;
    if (firstLine - size < textTop) continue;
    pdf.text(lines, left + inset, firstLine, { lineHeightFactor: 1.18 });
    return;
  }
  throw new Error(
    `The text for ${listing.name} is too long. Shorten it or choose fewer cards per page.`,
  );
}

export async function generateTempCatalogPdf({
  rows,
  variant,
  cardsPerPage,
  onProgress,
  imageCache,
  signal,
}: {
  rows: TempPreviewRow[];
  variant: "print" | "share";
  cardsPerPage: 1 | 2 | 4;
  onProgress: (completed: number) => void;
  imageCache: Map<string, SaleCardImage>;
  signal: AbortSignal;
}) {
  signal.throwIfAborted();
  if (rows.length === 0) throw new Error("Add a flower before creating a PDF.");
  const { jsPDF } = await import("jspdf");
  signal.throwIfAborted();
  const columns = cardsPerPage === 4 ? 2 : 1;
  const orientation = cardsPerPage === 2 ? "portrait" : "landscape";
  const pdf = new jsPDF({
    orientation,
    unit: "pt",
    format: "letter",
    compress: true,
  });
  const margin = 18;
  const gap = 12;
  const page = pdf.internal.pageSize;
  const rowCount = cardsPerPage / columns;
  const cellWidth =
    (page.getWidth() - margin * 2 - gap * (columns - 1)) / columns;
  const cellHeight =
    (page.getHeight() - margin * 2 - gap * (rowCount - 1)) / rowCount;
  const scale = Math.min(
    cellWidth / CULTIVAR_SHEET_SIZE.width,
    cellHeight / CULTIVAR_SHEET_SIZE.height,
  );
  const width = CULTIVAR_SHEET_SIZE.width * scale;
  const height = CULTIVAR_SHEET_SIZE.height * scale;
  const x = (page.getWidth() - columns * width - (columns - 1) * gap) / 2;
  const y = (page.getHeight() - rowCount * height - (rowCount - 1) * gap) / 2;
  const radius = 25 * scale;
  const colors = TEMP_TEXT_CARD_COLORS[variant];
  for (const [index, row] of rows.entries()) {
    signal.throwIfAborted();
    const slot = index % cardsPerPage;
    if (index > 0 && slot === 0) pdf.addPage("letter", orientation);
    const { listing, match } = row;
    const left = x + (slot % columns) * (width + gap);
    const top = y + Math.floor(slot / columns) * (height + gap);
    let noteTop: number = SOCIAL_CARD_SIZE.height;
    pdf.saveGraphicsState();
    pdf
      .roundedRect(left, top, width, height, radius, radius, null)
      .clip()
      .discardPath();
    if (match) {
      const segment = toCultivarRouteSegment(match.normalizedName)!;
      const source = getCultivarShareImagePath(segment, variant, "sheet");
      let image = imageCache.get(source);
      if (!image) {
        const response = await fetch(source, { signal });
        if (!response.ok)
          throw new Error(
            `Could not load the card for ${listing.name}. Try again.`,
          );
        const measuredTop = Number(
          response.headers.get(CULTIVAR_NOTE_TOP_HEADER),
        );
        image = {
          data: new Uint8Array(await response.arrayBuffer()),
          noteTop:
            measuredTop > 0 && measuredTop < SOCIAL_CARD_SIZE.height
              ? measuredTop
              : SOCIAL_CARD_SIZE.height,
        };
        signal.throwIfAborted();
      }
      try {
        noteTop = image.noteTop;
        pdf.addImage(image.data, "PNG", left, top, width, height);
        imageCache.set(source, image);
      } catch {
        imageCache.delete(source);
        throw new Error(
          `Could not read the card for ${listing.name}. Try again.`,
        );
      }
    } else {
      pdf.setFillColor(colors.background);
      pdf.rect(left, top, width, height, "F");
    }
    drawSaleDetails(pdf, row, left, top, scale, colors.ink, noteTop);
    pdf.restoreGraphicsState();
    pdf.setDrawColor(variant === "print" ? "#91a498" : "#4b6052");
    pdf.setLineWidth(0.7);
    pdf.roundedRect(left, top, width, height, radius, radius, "S");
    onProgress(index + 1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  return pdf.output("blob");
}

export async function renderTempCatalogFirstPage(
  blob: Blob,
  signal: AbortSignal,
) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  signal.throwIfAborted();
  const task = pdfjs.getDocument({
    data: await blob.arrayBuffer(),
    useSystemFonts: true,
  });
  const cancel = () => {
    void task.destroy();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    signal.throwIfAborted();
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (image) =>
          image
            ? resolve(image)
            : reject(new Error("Could not render the PDF preview.")),
        "image/png",
      ),
    );
  } finally {
    signal.removeEventListener("abort", cancel);
    await task.destroy();
  }
}
