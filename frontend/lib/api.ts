import { getApiAuthToken } from "@/lib/auth";

const getApiBase = () => process.env.NEXT_PUBLIC_API_URL || "/ics";

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const base = getApiBase();
  // empty base = same-origin (e.g. /api/v1/...), perfectly valid
  const url = base ? `${base.replace(/\/$/, "")}${path}` : path;
  const token = await getApiAuthToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options?.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.detail === "string"
        ? data.detail
        : data?.detail?.message ?? data?.message ?? res.statusText;
    throw new Error(message || `Request failed: ${res.status}`);
  }
  return data as T;
}

export interface ApprovalEligibility {
  can_approve: boolean;
  blocking_reasons: string[];
  unresolved_line_count?: number;
  need_review_price_count?: number;
}

export interface TotalCheckResult {
  total_check_ok: boolean;
  calculated_total?: number | null;
  extracted_total?: number | null;
  tolerance?: number;
  message?: string;
  comparison_basis?: "incl_vat" | "excl_vat" | null;
}

export interface ApproveInvoiceResult {
  status: string;
  approved_at?: string | null;
  approved_by?: string | null;
}

export async function fetchApprovalEligibility(
  invoiceId: string
): Promise<ApprovalEligibility> {
  return apiFetch<ApprovalEligibility>(
    `/api/v1/invoices/${invoiceId}/approval-eligibility`
  );
}

export async function fetchInvoiceTotalCheck(
  invoiceId: string
): Promise<TotalCheckResult> {
  return apiFetch<TotalCheckResult>(
    `/api/v1/invoices/${invoiceId}/total-check`
  );
}

export async function approveInvoice(
  invoiceId: string,
  approvedBy?: string
): Promise<ApproveInvoiceResult> {
  const query = approvedBy ? `?approved_by=${encodeURIComponent(approvedBy)}` : "";
  return apiFetch<ApproveInvoiceResult>(
    `/api/v1/invoices/${invoiceId}/approve${query}`,
    { method: "POST" }
  );
}

export interface Invoice {
  id: string;
  supplier_name: string | null;
  supplier_raw_extracted?: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  total_amount: number | null;
  currency: string | null;
  status: string;
  approved_at?: string | null;
  approved_by?: string | null;
  created_at: string;
}

export async function markInvoiceIncorrect(invoiceId: string): Promise<Invoice> {
  return apiFetch<Invoice>(
    `/api/v1/invoices/${invoiceId}/mark-incorrect`,
    { method: "POST" }
  );
}

export async function deleteInvoice(invoiceId: string): Promise<void> {
  return apiFetch<void>(
    `/api/v1/invoices/${invoiceId}`,
    { method: "DELETE" }
  );
}

export interface ReparseInvoiceResult {
  status: string;
  message: string;
}

export async function reparseInvoice(invoiceId: string): Promise<ReparseInvoiceResult> {
  return apiFetch<ReparseInvoiceResult>(
    `/api/v1/invoices/${invoiceId}/reparse`,
    { method: "POST" }
  );
}

export interface InvoiceUpdatePayload {
  frieght_amount?: number | null;
  custom_note?: string | null;
}

export async function updateInvoice(
  invoiceId: string,
  payload: InvoiceUpdatePayload
): Promise<{ id: string; frieght_amount?: number | null; custom_note?: string | null }> {
  return apiFetch<{ id: string; frieght_amount?: number | null; custom_note?: string | null }>(
    `/api/v1/invoices/${invoiceId}`,
    { method: "PATCH", body: JSON.stringify(payload) }
  );
}

export interface MismatchSummary {
  price_mismatch_count: number;
  discount_mismatch_count: number;
  quantity_mismatch_count: number;
  missing_discount_count: number;
  no_match_count: number;
  created_price_record_count: number;
  freight_excluded_note?: string | null;
  summary_line: string;
}

export async function fetchMismatchSummary(
  invoiceId: string
): Promise<MismatchSummary> {
  return apiFetch<MismatchSummary>(
    `/api/v1/invoices/${invoiceId}/mismatch-summary`
  );
}

// ---------------------------------------------------------------------------
// Price Record API
// ---------------------------------------------------------------------------

export interface PriceRecordResponse {
  id: string;
  supplier_name: string | null;
  sku: string | null;
  product_name: string | null;
  currency: string | null;
  unit_price: number | null;
  list_unit_price: number | null;
  discount_percentage: number | null;
  effective_unit_price: number | null;
  status: string | null;
  valid_from: string | null;
  valid_to: string | null;
  source: string | null;
  note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface PriceRecordCreatePayload {
  supplier_name: string;
  sku: string;
  product_name?: string | null;
  currency?: string;
  list_unit_price: number;
  discount_percent: number;
  valid_from_date: string;
  valid_to_date?: string | null;
  note?: string | null;
}

export interface PriceRecordUpdatePayload {
  list_unit_price?: number | null;
  discount_percent?: number | null;
  valid_from_date?: string | null;
  valid_to_date?: string | null;
  product_name?: string | null;
  note?: string | null;
}

const PRICE_RECORDS_PAGE_SIZE = 2000;

export async function fetchPriceRecords(params?: {
  sku?: string;
  supplier_name?: string;
  status?: string;
  skip?: number;
  limit?: number;
}): Promise<PriceRecordResponse[]> {
  const query = new URLSearchParams();
  if (params?.sku) query.set("sku", params.sku);
  if (params?.supplier_name) query.set("supplier_name", params.supplier_name);
  if (params?.status) query.set("status", params.status);
  if (params?.skip != null) query.set("skip", String(params.skip));
  if (params?.limit != null) query.set("limit", String(params.limit));
  const qs = query.toString();
  return apiFetch<PriceRecordResponse[]>(`/api/v1/pricerecords/${qs ? `?${qs}` : ""}`);
}

/** Fetch all price records in pages. Returns full list and total count. */
export async function fetchAllPriceRecords(params?: {
  sku?: string;
  supplier_name?: string;
  status?: string;
}): Promise<{ records: PriceRecordResponse[]; total: number }> {
  const all: PriceRecordResponse[] = [];
  let skip = 0;
  let page: PriceRecordResponse[];
  do {
    page = await fetchPriceRecords({
      ...params,
      skip,
      limit: PRICE_RECORDS_PAGE_SIZE,
    });
    all.push(...page);
    skip += page.length;
  } while (page.length === PRICE_RECORDS_PAGE_SIZE);
  return { records: all, total: all.length };
}

export async function fetchPriceHistory(sku: string, supplierName?: string): Promise<PriceRecordResponse[]> {
  const query = supplierName ? `?supplier_name=${encodeURIComponent(supplierName)}` : "";
  return apiFetch<PriceRecordResponse[]>(`/api/v1/pricerecords/history/${encodeURIComponent(sku)}${query}`);
}

export async function createPriceRecord(payload: PriceRecordCreatePayload): Promise<PriceRecordResponse> {
  return apiFetch<PriceRecordResponse>("/api/v1/pricerecords/", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updatePriceRecord(
  recordId: string,
  payload: PriceRecordUpdatePayload
): Promise<PriceRecordResponse> {
  return apiFetch<PriceRecordResponse>(`/api/v1/pricerecords/${recordId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function approvePriceRecord(
  recordId: string,
  note?: string
): Promise<PriceRecordResponse> {
  return apiFetch<PriceRecordResponse>(`/api/v1/pricerecords/${recordId}/approve`, {
    method: "POST",
    body: JSON.stringify({ note: note || null }),
  });
}

export async function rejectPriceRecord(
  recordId: string,
  note?: string
): Promise<PriceRecordResponse> {
  return apiFetch<PriceRecordResponse>(`/api/v1/pricerecords/${recordId}/reject`, {
    method: "POST",
    body: JSON.stringify({ note: note || null }),
  });
}

// ---------------------------------------------------------------------------
// Invoice Status Transition
// ---------------------------------------------------------------------------

export interface InvoiceStatusTransitionPayload {
  new_status: string;
  note?: string | null;
  performed_by?: string | null;
  pending_vendor_feedback_note?: string | null;
  dispute_credit_note_ref?: string | null;
  dispute_corrected_invoice_ref?: string | null;
  resolution_type?: string | null;
  resolution_note?: string | null;
}

export async function transitionInvoiceStatus(
  invoiceId: string,
  payload: InvoiceStatusTransitionPayload
): Promise<{ invoice_id: string; status: string; previous_status: string }> {
  return apiFetch<{ invoice_id: string; status: string; previous_status: string }>(
    `/api/v1/invoices/${invoiceId}/status`,
    { method: "PATCH", body: JSON.stringify(payload) }
  );
}

// ---------------------------------------------------------------------------
// User Management API
// ---------------------------------------------------------------------------

export interface UserResponse {
  id: string;
  email: string;
  role: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface UserCreatePayload {
  email: string;
  password: string;
  role: string;
}

export interface UserUpdatePayload {
  role?: string;
  password?: string;
}

export async function fetchUsers(): Promise<UserResponse[]> {
  return apiFetch<UserResponse[]>("/api/v1/users/");
}

export async function createUser(payload: UserCreatePayload): Promise<UserResponse> {
  return apiFetch<UserResponse>("/api/v1/users/", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateUser(
  userId: string,
  payload: UserUpdatePayload
): Promise<UserResponse> {
  return apiFetch<UserResponse>(`/api/v1/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteUser(userId: string): Promise<void> {
  await apiFetch<void>(`/api/v1/users/${userId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Validation Detail
// ---------------------------------------------------------------------------

export interface ValidationDetailLine {
  line_id: string;
  sku: string | null;
  product_name: string | null;
  status: string;
  matched_price_record: {
    valid_from: string | null;
    valid_to: string | null;
    effective_unit_price: number | null;
  } | null;
  mismatch_reason: string | null;
}

export interface ValidationDetail {
  invoice_id: string;
  invoice_date: string | null;
  lines: ValidationDetailLine[];
}

export async function fetchValidationDetail(
  invoiceId: string
): Promise<ValidationDetail> {
  return apiFetch<ValidationDetail>(
    `/api/v1/validation/invoice/${invoiceId}/validation-detail`
  );
}

// ---------------------------------------------------------------------------
// Phase 2: Direct-to-API functions (replaces Supabase client calls)
// ---------------------------------------------------------------------------

export interface InvoiceStats {
  total: number;
  received: number;
  parsed: number;
  validated: number;
  needs_review: number;
  approved: number;
  closed: number;
  incorrect: number;
  total_amount: number;
}

export async function fetchInvoiceStats(): Promise<InvoiceStats> {
  return apiFetch<InvoiceStats>("/api/v1/invoices/stats");
}

export async function fetchInvoices(params?: {
  status?: string;
  supplier_name?: string;
  date_from?: string;
  date_to?: string;
  amount_min?: number;
  amount_max?: number;
  sort_by?: string;
  sort_dir?: string;
  include_incorrect?: boolean;
  skip?: number;
  limit?: number;
}): Promise<Invoice[]> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.supplier_name) query.set("supplier_name", params.supplier_name);
  if (params?.date_from) query.set("date_from", params.date_from);
  if (params?.date_to) query.set("date_to", params.date_to);
  if (params?.amount_min != null) query.set("amount_min", String(params.amount_min));
  if (params?.amount_max != null) query.set("amount_max", String(params.amount_max));
  if (params?.sort_by) query.set("sort_by", params.sort_by);
  if (params?.sort_dir) query.set("sort_dir", params.sort_dir);
  if (params?.include_incorrect) query.set("include_incorrect", "true");
  if (params?.skip != null) query.set("skip", String(params.skip));
  if (params?.limit != null) query.set("limit", String(params.limit));
  const qs = query.toString();
  return apiFetch<Invoice[]>(`/api/v1/invoices/${qs ? `?${qs}` : ""}`);
}

export interface InvoiceDetail {
  id: string;
  supplier_name: string | null;
  supplier_raw_extracted?: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  total_amount: number | null;
  total_excl_vat: number | null;
  total_incl_vat: number | null;
  totals_are_incl_vat: boolean | null;
  subtotal_amount: number | null;
  tax_amount: number | null;
  currency: string | null;
  status: string;
  storage_path: string | null;
  frieght_amount?: number | null;
  custom_note?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  created_at: string;
  lines: InvoiceLine[];
}

export interface InvoiceLine {
  id: string;
  line_no: number;
  sku: string | null;
  product_name: string | null;
  description: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  discount: number | null;
  discount_total?: number | null;
  net_amount: number | null;
  computed_net_amount?: number | null;
  vat_percentage: number | null;
  line_total: number | null;
  line_total_incl_vat: number | null;
  currency?: string | null;
  status: string | null;
}

export async function fetchInvoiceDetail(invoiceId: string): Promise<InvoiceDetail> {
  return apiFetch<InvoiceDetail>(`/api/v1/invoices/${invoiceId}`);
}

export async function fetchInvoiceLines(invoiceId: string): Promise<InvoiceLine[]> {
  return apiFetch<InvoiceLine[]>(`/api/v1/invoices/${invoiceId}/lines`);
}

export async function fetchLineStatusCounts(
  invoiceIds: string[]
): Promise<Record<string, Record<string, number>>> {
  return apiFetch<Record<string, Record<string, number>>>(
    "/api/v1/invoices/line-status-counts",
    { method: "POST", body: JSON.stringify({ invoice_ids: invoiceIds }) }
  );
}

export async function findInvoiceIdsBySku(sku: string): Promise<string[]> {
  return apiFetch<string[]>(
    "/api/v1/invoices/find-by-sku",
    { method: "POST", body: JSON.stringify({ sku }) }
  );
}

export async function downloadInvoicePdf(invoiceId: string): Promise<Blob> {
  const base = getApiBase();
  const url = base
    ? `${base.replace(/\/$/, "")}/api/v1/invoices/${invoiceId}/pdf`
    : `/api/v1/invoices/${invoiceId}/pdf`;
  const token = await getApiAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.detail || `Failed to download PDF: ${res.status}`);
  }
  return res.blob();
}

export async function fetchInvoicePdfUrl(invoiceId: string): Promise<{ url: string; storage_path: string }> {
  return apiFetch<{ url: string; storage_path: string }>(
    `/api/v1/invoices/${invoiceId}/pdf-url`
  );
}

export async function findPriceRecordForLine(
  invoiceId: string,
  lineId: string
): Promise<{ found: boolean; price_record: { id: string; status: string } | null }> {
  return apiFetch<{ found: boolean; price_record: { id: string; status: string } | null }>(
    `/api/v1/invoices/${invoiceId}/lines/${lineId}/find-price-record`,
    { method: "POST" }
  );
}

export interface PriceRecordForSku {
  list_unit_price: number | null;
  discount_percentage: number | null;
  effective_unit_price: number;
}

export async function fetchPriceRecordsBySku(
  invoiceId: string
): Promise<Record<string, PriceRecordForSku>> {
  const result = await apiFetch<{ price_records: Record<string, PriceRecordForSku> }>(
    `/api/v1/invoices/${invoiceId}/price-records-by-sku`
  );
  return result.price_records;
}
