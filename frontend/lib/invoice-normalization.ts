/**
 * Cross-vendor invoice line normalization.
 *
 * Different suppliers use varying invoice layouts and terminology.
 * This module maps every vendor's raw line data into a single,
 * canonical shape so the review UI is always consistent.
 *
 * Normalized columns:
 *   quantity, unit_price, discount (%), net_amount, line_total
 */

export interface RawInvoiceLine {
  id: string;
  line_no: number;
  sku: string | null;
  product_name: string | null;
  description: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  discount: number | null;
  discount_total: number | null;
  net_amount: number | null;
  computed_net_amount?: number | null;
  vat_percentage: number | null;
  line_total: number | null;
  line_total_incl_vat: number | null;
  currency: string | null;
  status: string | null;
}

export interface NormalizedInvoiceLine {
  id: string;
  lineNo: number;
  sku: string;
  productName: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  /** Discount percentage (0-100). Always present, defaults to 0. */
  discountPct: number;
  /** Absolute discount amount per-line (qty × unitPrice × discount/100). */
  discountAmount: number;
  /**
   * Net amount: qty × unitPrice × (1 - discount/100).
   * Prefers the PDF-extracted value; falls back to computed.
   */
  netAmount: number;
  /** Where the net amount value came from */
  netAmountSource: "pdf" | "calculated";
  vatPct: number;
  /** Line total excl. VAT (same as netAmount in most cases) */
  lineTotal: number;
  /** Line total incl. VAT, if available */
  lineTotalInclVat: number | null;
  currency: string;
  status: string;
  /** Original raw line, preserved for edge-case inspection */
  _raw: RawInvoiceLine;
}

/**
 * Normalize a single raw invoice line into the canonical shape.
 * Vendor-specific quirks handled:
 *  - Missing quantity → defaults to 1
 *  - Missing unit → defaults to "pcs"
 *  - Missing unit_price → derives from net_amount / quantity
 *  - Missing discount → defaults to 0%
 *  - Discount given only as total → derives percentage
 *  - net_amount missing → calculated from qty × unitPrice × (1 - disc/100)
 *  - VAT percentage missing → defaults to 0
 */
export function normalizeInvoiceLine(
  raw: RawInvoiceLine,
  invoiceCurrency: string
): NormalizedInvoiceLine {
  const quantity = raw.quantity != null && raw.quantity > 0 ? raw.quantity : 1;
  const unit = raw.unit?.trim() || "pcs";
  const currency = raw.currency?.trim() || invoiceCurrency || "USD";

  let unitPrice = raw.unit_price ?? 0;
  let discountPct = raw.discount ?? 0;

  // If discount_total is provided but discount percentage is not, derive it
  if (discountPct === 0 && raw.discount_total != null && raw.discount_total > 0) {
    const grossTotal = unitPrice * quantity;
    if (grossTotal > 0) {
      discountPct = (raw.discount_total / grossTotal) * 100;
    }
  }

  // Clamp discount to 0-100 range
  discountPct = Math.max(0, Math.min(100, discountPct));

  // If unit_price is missing but we have net_amount, derive it
  if (unitPrice === 0 && raw.net_amount != null && raw.net_amount > 0) {
    const factor = 1 - discountPct / 100;
    unitPrice = factor > 0 ? raw.net_amount / (quantity * factor) : raw.net_amount / quantity;
  }

  // Compute discount amount
  const discountAmount = unitPrice * quantity * (discountPct / 100);

  // Net amount: prefer PDF-extracted, then computed_net_amount, then calculate
  let netAmount: number;
  let netAmountSource: "pdf" | "calculated";

  if (raw.net_amount != null) {
    netAmount = raw.net_amount;
    netAmountSource = "pdf";
  } else if (raw.computed_net_amount != null) {
    netAmount = raw.computed_net_amount;
    netAmountSource = "calculated";
  } else {
    netAmount = unitPrice * quantity * (1 - discountPct / 100);
    netAmountSource = "calculated";
  }

  const vatPct = raw.vat_percentage ?? 0;

  // Line total: prefer raw.line_total, else use netAmount
  const lineTotal = raw.line_total ?? netAmount;
  const lineTotalInclVat = raw.line_total_incl_vat ?? null;

  return {
    id: raw.id,
    lineNo: raw.line_no,
    sku: raw.sku?.trim() || "—",
    productName: raw.product_name?.trim() || "—",
    description: raw.description?.trim() || "",
    quantity,
    unit,
    unitPrice,
    discountPct,
    discountAmount,
    netAmount,
    netAmountSource,
    vatPct,
    lineTotal,
    lineTotalInclVat,
    currency,
    status: raw.status || "unknown",
    _raw: raw,
  };
}

/**
 * Normalize an entire set of invoice lines.
 * Returns lines sorted by lineNo.
 */
export function normalizeInvoiceLines(
  rawLines: RawInvoiceLine[],
  invoiceCurrency: string
): NormalizedInvoiceLine[] {
  return rawLines
    .map((raw) => normalizeInvoiceLine(raw, invoiceCurrency))
    .sort((a, b) => a.lineNo - b.lineNo);
}
