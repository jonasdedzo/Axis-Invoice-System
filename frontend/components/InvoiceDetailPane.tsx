"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  fetchMismatchSummary,
  fetchValidationDetail,
  fetchInvoiceTotalCheck,
  fetchApprovalEligibility,
  approveInvoice,
  approvePriceRecord,
  fetchInvoiceDetail,
  fetchInvoiceLines,
  downloadInvoicePdf,
  fetchInvoicePdfUrl,
  findPriceRecordForLine,
  type MismatchSummary,
  type ValidationDetail,
  type InvoiceLine,
} from "@/lib/api";
import { getSocket, ensureConnected } from "@/lib/socket";
import { useAuth } from "@/contexts/AuthContext";
import {
  ArrowRight,
  FileText,
  AlertCircle,
  XCircle,
  DollarSign,
  Calendar,
  Download,
  Eye,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  Percent,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface Invoice {
  id: string;
  supplier_name: string | null;
  supplier_raw_extracted?: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  currency: string | null;
  subtotal_amount: number | null;
  tax_amount: number | null;
  total_amount: number | null;
  total_excl_vat: number | null;
  total_incl_vat: number | null;
  totals_are_incl_vat: boolean | null;
  status: string;
  storage_path: string | null;
  frieght_amount?: number | null;
  custom_note?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
}

const UNKNOWN_SUPPLIER = "Unknown supplier";

export function DetailPaneSkeleton() {
  return (
    <div className="h-full flex flex-col bg-surface rounded-xl border border-border overflow-hidden">
      <div className="px-5 py-4 border-b border-border">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1">
            <div className="h-5 w-48 shimmer rounded mb-3" />
            <div className="flex gap-4">
              <div className="h-4 w-24 shimmer rounded" />
              <div className="h-4 w-28 shimmer rounded" />
              <div className="h-4 w-20 shimmer rounded" />
            </div>
          </div>
          <div className="h-6 w-20 shimmer rounded-full" />
        </div>
      </div>
      <div className="px-5 py-3 border-b border-border grid grid-cols-3 gap-3 bg-surface-elevated">
        <div className="h-10 shimmer rounded" />
        <div className="h-10 shimmer rounded" />
        <div className="h-10 shimmer rounded" />
      </div>
      <div className="flex-1 overflow-hidden p-4">
        <div className="h-4 w-full shimmer rounded mb-3" />
        {[...Array(6)].map((_, i) => (
          <div key={i} className="h-9 w-full shimmer rounded mb-2 last:mb-0" />
        ))}
      </div>
    </div>
  );
}

export function InvoiceDetailPane({
  invoiceId,
  onInvoiceApproved,
  fromContext,
}: {
  invoiceId: string | null;
  onInvoiceApproved?: () => void;
  fromContext?: "review" | "incorrect";
}) {
  const { isAdmin } = useAuth();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<InvoiceLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mismatchSummary, setMismatchSummary] = useState<MismatchSummary | null>(null);
  const [validationDetail, setValidationDetail] = useState<ValidationDetail | null>(null);
  const [totalCheck, setTotalCheck] = useState<{
    total_check_ok: boolean;
    calculated_total: number | null;
    extracted_total: number | null;
    tolerance: number;
    message: string;
    comparison_basis?: "incl_vat" | "excl_vat" | null;
  } | null>(null);
  const [approvalEligibility, setApprovalEligibility] = useState<{
    canApprove: boolean;
    blockingReasons: string[];
  } | null>(null);
  const [approvingInvoice, setApprovingInvoice] = useState(false);
  const [reparsingInvoice, setReparsingInvoice] = useState(false);
  const [approvingLineId, setApprovingLineId] = useState<string | null>(null);
  const [bulkApprovingPrices, setBulkApprovingPrices] = useState(false);
  const [recheckingLineId, setRecheckingLineId] = useState<string | null>(null);

  const refetchDetail = useCallback(async () => {
    if (!invoiceId) return;
    try {
      const [detail, lineData] = await Promise.all([
        fetchInvoiceDetail(invoiceId).catch(() => null),
        fetchInvoiceLines(invoiceId).catch(() => []),
      ]);
      if (detail) setInvoice(detail as Invoice);
      setLines(lineData as InvoiceLine[]);

      const [mismatch, totalData, eligibility, valDetail] = await Promise.all([
        fetchMismatchSummary(invoiceId).catch(() => null),
        fetchInvoiceTotalCheck(invoiceId).then((d) => ({
          total_check_ok: d.total_check_ok,
          calculated_total: d.calculated_total ?? null,
          extracted_total: d.extracted_total ?? null,
          tolerance: d.tolerance ?? 0,
          message: d.message || "",
          comparison_basis: d.comparison_basis ?? undefined,
        })).catch(() => null),
        fetchApprovalEligibility(invoiceId).then((el) => ({
          canApprove: el.can_approve,
          blockingReasons: el.blocking_reasons || [],
        })).catch(() => null),
        fetchValidationDetail(invoiceId).catch(() => null),
      ]);
      if (mismatch != null) setMismatchSummary(mismatch);
      if (totalData != null) setTotalCheck(totalData);
      if (eligibility != null) setApprovalEligibility(eligibility);
      if (valDetail != null) setValidationDetail(valDetail);
    } catch (e) {
      console.error("Refetch detail failed:", e);
    }
  }, [invoiceId]);

  useEffect(() => {
    if (!invoiceId) {
      setInvoice(null);
      setLines([]);
      setError(null);
      setLoading(false);
      setMismatchSummary(null);
      setValidationDetail(null);
      setTotalCheck(null);
      setApprovalEligibility(null);
      return;
    }

    setInvoice(null);
    setLines([]);
    setError(null);
    setMismatchSummary(null);
    setValidationDetail(null);
    setTotalCheck(null);
    setApprovalEligibility(null);
    setLoading(true);

    let cancelled = false;
    async function fetchDetail() {
      try {
        const inv = await fetchInvoiceDetail(invoiceId!);

        const lineData = await fetchInvoiceLines(invoiceId!);

        if (cancelled) return;
        setInvoice(inv as Invoice);
        setLines((lineData || []) as InvoiceLine[]);
      } catch (err: any) {
        if (cancelled) return;
        console.error("Failed to load invoice detail:", err);
        setError(err?.message ?? "Failed to load invoice details");
        setInvoice(null);
        setLines([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchDetail();
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  // Fetch mismatch, total check, approval, validation when invoice + lines are loaded
  useEffect(() => {
    if (!invoiceId || loading || !invoice) return;
    let cancelled = false;
    fetchMismatchSummary(invoiceId)
      .then((s) => { if (!cancelled) setMismatchSummary(s); })
      .catch(() => { if (!cancelled) setMismatchSummary(null); });
    return () => { cancelled = true; };
  }, [invoiceId, loading, invoice?.id]);

  useEffect(() => {
    if (!invoiceId || loading || !invoice) return;
    let cancelled = false;
    fetchInvoiceTotalCheck(invoiceId)
      .then((data) => {
        if (!cancelled)
          setTotalCheck({
            total_check_ok: data.total_check_ok,
            calculated_total: data.calculated_total ?? null,
            extracted_total: data.extracted_total ?? null,
            tolerance: data.tolerance ?? 0,
            message: data.message || "",
            comparison_basis: data.comparison_basis ?? undefined,
          });
      })
      .catch(() => { if (!cancelled) setTotalCheck(null); });
    return () => { cancelled = true; };
  }, [invoiceId, loading, invoice?.id, lines.length]);

  useEffect(() => {
    if (!invoiceId || loading || !invoice) return;
    let cancelled = false;
    fetchApprovalEligibility(invoiceId)
      .then((el) => {
        if (!cancelled)
          setApprovalEligibility({
            canApprove: el.can_approve,
            blockingReasons: el.blocking_reasons || [],
          });
      })
      .catch(() => { if (!cancelled) setApprovalEligibility(null); });
    return () => { cancelled = true; };
  }, [invoiceId, loading, invoice?.id, invoice?.status, lines.map((l) => l.status).join(",")]);

  useEffect(() => {
    if (!invoiceId || loading || !invoice) return;
    let cancelled = false;
    fetchValidationDetail(invoiceId)
      .then((detail) => { if (!cancelled) setValidationDetail(detail); })
      .catch(() => { if (!cancelled) setValidationDetail(null); });
    return () => { cancelled = true; };
  }, [invoiceId, loading, invoice?.id, lines.map((l) => l.status).join(",")]);

  // Socket: reparse_done / reparse_error
  useEffect(() => {
    if (!invoiceId) return;
    const socket = getSocket();
    if (!socket) return;
    const onReparseDone = (data: { invoice_id?: string }) => {
      if (data?.invoice_id !== invoiceId) return;
      setReparsingInvoice(false);
      refetchDetail();
    };
    const onReparseError = (data: { invoice_id?: string; error?: string }) => {
      if (data?.invoice_id && data.invoice_id !== invoiceId) return;
      setReparsingInvoice(false);
      alert(data?.error ?? "Failed to re-parse PDF");
    };
    socket.on("reparse_done", onReparseDone);
    socket.on("reparse_error", onReparseError);
    return () => {
      socket.off("reparse_done", onReparseDone);
      socket.off("reparse_error", onReparseError);
    };
  }, [invoiceId, refetchDetail]);

  const handleApproveForPayment = async () => {
    if (!invoice || !approvalEligibility?.canApprove) return;
    setApprovingInvoice(true);
    try {
      await approveInvoice(invoice.id);
      await refetchDetail();
      onInvoiceApproved?.();
    } catch (err: any) {
      alert(err?.message ?? "Failed to approve invoice");
    } finally {
      setApprovingInvoice(false);
    }
  };

  const handleReparsePDF = async () => {
    if (!invoice?.id || !invoice?.storage_path) return;
    try {
      const socket = await ensureConnected();
      setReparsingInvoice(true);
      socket.emit("reparse", { invoice_id: invoice.id });
    } catch (err) {
      console.error("Socket connection failed:", err);
      setReparsingInvoice(false);
      alert(
        "Could not connect to the server. Check that the API is reachable and NEXT_PUBLIC_API_URL is set."
      );
    }
  };

  const handleDownload = async () => {
    if (!invoice?.storage_path || !invoice?.id) return;
    try {
      const blob = await downloadInvoicePdf(invoice.id);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = invoice.storage_path.split("/").pop() || "invoice.pdf";
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err: any) {
      console.error("Error downloading file:", err);
      alert(`Failed to download file: ${err.message}`);
    }
  };

  const handleViewPDF = async () => {
    if (!invoice?.storage_path || !invoice?.id) return;
    try {
      const { url } = await fetchInvoicePdfUrl(invoice.id);
      window.open(url, "_blank");
    } catch (err: any) {
      console.error("Error getting PDF URL:", err);
      alert(`Failed to get PDF URL: ${err.message}`);
    }
  };

  const handleApprovePriceFromLine = async (line: InvoiceLine) => {
    if (!line.sku || !invoice?.supplier_name || !invoice?.id) {
      alert("Cannot approve: SKU or supplier information is missing");
      return;
    }
    setApprovingLineId(line.id);
    try {
      const result = await findPriceRecordForLine(invoice.id, line.id);
      if (!result.found || !result.price_record) {
        alert("No price record found for this SKU. Please create one first.");
        return;
      }
      const priceRecord = result.price_record;
      if (priceRecord.status === "active") {
        setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, status: "match" } : l)));
        return;
      }
      await approvePriceRecord(priceRecord.id);
      await refetchDetail();
    } catch (err: any) {
      console.error("Error approving price from line:", err);
      alert(`Failed to approve price: ${err.message}`);
    } finally {
      setApprovingLineId(null);
    }
  };

  const getStoredJwtToken = () => {
    if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const value = localStorage.getItem(key);
        if (value && value.split(".").length === 3) {
          return value;
        }
      }
    } catch {
      // ignore access errors
    }
    return null;
  };

  const handleRecheckPriceForLine = async (line: InvoiceLine) => {
    if (!invoice?.id) return;
    const apiBase = process.env.NEXT_PUBLIC_API_URL || "/ics";
    const base = apiBase.replace(/\/$/, "");
    const url = `${base}/api/v1/invoices/${invoice.id}/lines/${line.id}/reconcile`;

    setRecheckingLineId(line.id);
    try {
      const token = getStoredJwtToken();
      const res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (!res.ok) {
        let message = "Failed to re-check price for this line";
        try {
          const body = await res.json();
          if (body?.detail) {
            message = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
          }
        } catch {
          // ignore JSON parsing errors
        }
        throw new Error(message);
      }
      await refetchDetail();
    } catch (err: any) {
      console.error("Error re-checking price for line:", err);
      alert(err?.message ?? "Failed to re-check price for this line");
    } finally {
      setRecheckingLineId(null);
    }
  };

  const handleBulkApproveAllPrices = async () => {
    if (!invoice?.supplier_name || !invoice?.id) return;
    const eligibleLines = lines.filter(
      (l: InvoiceLine) => l.status === "created_price_record" && l.sku
    );
    if (eligibleLines.length === 0) return;
    setBulkApprovingPrices(true);
    let failCount = 0;
    try {
      for (const line of eligibleLines) {
        try {
          const result = await findPriceRecordForLine(invoice.id, line.id);
          if (!result.found || !result.price_record) { failCount++; continue; }
          if (result.price_record.status === "active") continue;
          await approvePriceRecord(result.price_record.id);
        } catch {
          failCount++;
        }
      }
      await refetchDetail();
      if (failCount > 0) {
        alert(`Approved prices with ${failCount} failure(s). Check lines for details.`);
      }
    } catch (err: any) {
      console.error("Bulk approve prices failed:", err);
      alert(`Bulk approve failed: ${err.message}`);
    } finally {
      setBulkApprovingPrices(false);
    }
  };

  const createdPriceLineCount = lines.filter(
    (l: InvoiceLine) => l.status === "created_price_record" && l.sku
  ).length;

  const formatDate = (dateString: string | null) => {
    if (!dateString) return "N/A";
    return new Date(dateString).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const formatCurrency = (amount: number | null | undefined, currency: string | null) => {
    if (amount == null) return "N/A";
    const currencySymbol = currency || "USD";
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currencySymbol,
    }).format(amount);
  };

  if (!invoiceId) {
    return (
      <div className="h-full flex items-center justify-center text-text-tertiary text-sm px-4">
        <div className="text-center max-w-xs">
          <FileText className="w-10 h-10 mx-auto mb-3 text-text-muted" />
          <p>Select an invoice on the left to see details.</p>
        </div>
      </div>
    );
  }

  if (loading || (invoiceId && !invoice && !error)) {
    return (
      <div className="h-full flex flex-col bg-surface rounded-xl border border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <div className="h-5 w-48 shimmer rounded mb-3" />
              <div className="flex gap-4">
                <div className="h-4 w-24 shimmer rounded" />
                <div className="h-4 w-28 shimmer rounded" />
                <div className="h-4 w-20 shimmer rounded" />
              </div>
            </div>
            <div className="h-6 w-20 shimmer rounded-full" />
          </div>
        </div>
        <div className="px-5 py-3 border-b border-border grid grid-cols-3 gap-3 bg-surface-elevated">
          <div className="h-10 shimmer rounded" />
          <div className="h-10 shimmer rounded" />
          <div className="h-10 shimmer rounded" />
        </div>
        <div className="flex-1 overflow-hidden p-4">
          <div className="h-4 w-full shimmer rounded mb-3" />
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-9 w-full shimmer rounded mb-2 last:mb-0" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center px-4">
        <div className="max-w-md bg-red-50 border border-red-200 rounded-xl p-4 text-red-800 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 mt-0.5" />
          <div>
            <p className="font-medium">Failed to load invoice</p>
            <p className="text-sm mt-1">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!invoice) {
    return null;
  }

  return (
    <div className="h-full flex flex-col bg-surface rounded-xl border border-border overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h2 className="text-lg font-semibold text-text-primary truncate">
              {invoice.supplier_name || UNKNOWN_SUPPLIER}
            </h2>
            {invoice.supplier_name === UNKNOWN_SUPPLIER && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-800 border border-amber-200">
                Unknown
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
            <span className="flex items-center gap-1">
              <FileText className="w-3 h-3" />
              <span>Invoice # {invoice.invoice_number || "N/A"}</span>
            </span>
            <span className="flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>{formatDate(invoice.invoice_date)}</span>
            </span>
            <span className="flex items-center gap-1">
              <DollarSign className="w-3 h-3" />
              <span>{formatCurrency(invoice.total_amount, invoice.currency)}</span>
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span
            className={cn(
              "px-2.5 py-1 rounded-full text-[11px] font-medium border inline-flex items-center gap-1",
              invoice.status === "approved"
                ? "bg-green-100 text-green-700 border-green-200"
                : invoice.status === "needs_review"
                ? "bg-orange-100 text-orange-700 border-orange-200"
                : invoice.status === "incorrect"
                ? "bg-red-100 text-red-700 border-red-200"
                : "bg-blue-50 text-blue-700 border-blue-200"
            )}
          >
            {invoice.status.replace(/_/g, " ")}
          </span>
          <div className="flex flex-wrap items-center gap-2 justify-end">
            {invoice.storage_path && (
              <>
                <button
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary border border-border rounded-md px-2 py-1"
                >
                  <Download className="w-3 h-3" />
                  PDF
                </button>
                <button
                  onClick={handleViewPDF}
                  className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary border border-border rounded-md px-2 py-1"
                >
                  <Eye className="w-3 h-3" />
                  View
                </button>
                {isAdmin && (
                  <button
                    onClick={handleReparsePDF}
                    disabled={reparsingInvoice}
                    className="inline-flex items-center gap-1 text-xs text-amber-700 border border-amber-200 rounded-md px-2 py-1 hover:bg-amber-50 disabled:opacity-60"
                    title="Re-extract data from PDF"
                  >
                    {reparsingInvoice ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    Re-parse
                  </button>
                )}
              </>
            )}
            {isAdmin && createdPriceLineCount > 0 && (
              <button
                onClick={handleBulkApproveAllPrices}
                disabled={bulkApprovingPrices}
                className="inline-flex items-center gap-1 text-xs text-white bg-blue-600 hover:bg-blue-700 rounded-md px-2 py-1 disabled:opacity-60"
                title={`Approve all ${createdPriceLineCount} new price record(s)`}
              >
                {bulkApprovingPrices ? (
                  <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3 h-3" />
                )}
                Approve all prices ({createdPriceLineCount})
              </button>
            )}
            <Link
              href={fromContext ? `/invoices/${invoice.id}?from=${fromContext}` : `/invoices/${invoice.id}`}
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              Open full
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {invoice.status !== "approved" && isAdmin && (
            approvalEligibility?.canApprove ? (
              <button
                onClick={handleApproveForPayment}
                disabled={approvingInvoice}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs font-medium hover:bg-green-700 disabled:opacity-60"
              >
                {approvingInvoice ? (
                  <>
                    <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Approving...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Approve for payment
                  </>
                )}
              </button>
            ) : approvalEligibility && approvalEligibility.blockingReasons.length > 0 ? (
              <div className="text-right">
                <span className="text-[11px] text-amber-700" title={approvalEligibility.blockingReasons.join(". ")}>
                  {approvalEligibility.blockingReasons[0]}
                </span>
              </div>
            ) : null
          )}
        </div>
      </div>

      {mismatchSummary != null && (
        <div className="px-5 py-2 border-b border-border bg-surface-elevated">
          <p className="text-xs font-medium text-text-primary">
            {mismatchSummary.summary_line || "No mismatches"}
          </p>
          {mismatchSummary.freight_excluded_note && (
            <p className="text-[11px] text-text-tertiary mt-0.5">{mismatchSummary.freight_excluded_note}</p>
          )}
        </div>
      )}

      {totalCheck != null && (
        <div className="px-5 py-2 border-b border-border bg-surface-elevated">
          <div className="text-[11px] text-text-secondary">
            <span className="font-medium text-text-primary">Total check:</span>{" "}
            {totalCheck.total_check_ok ? (
              <span className="text-green-700">OK</span>
            ) : (
              <span className="text-amber-700">{totalCheck.message || "Mismatch"}</span>
            )}
            {totalCheck.calculated_total != null && totalCheck.extracted_total != null && (
              <span className="ml-2">
                {formatCurrency(totalCheck.calculated_total, invoice.currency)} vs{" "}
                {formatCurrency(totalCheck.extracted_total, invoice.currency)}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="px-5 py-3 border-b border-border grid grid-cols-3 gap-3 text-xs text-text-secondary bg-surface-elevated">
        <div>
          <div className="font-medium text-text-tertiary mb-0.5">Subtotal</div>
          <div className="font-semibold text-text-primary">
            {formatCurrency(invoice.subtotal_amount, invoice.currency)}
          </div>
        </div>
        <div>
          <div className="font-medium text-text-tertiary mb-0.5">Tax</div>
          <div className="font-semibold text-text-primary">
            {formatCurrency(invoice.tax_amount, invoice.currency)}
          </div>
        </div>
        <div>
          <div className="font-medium text-text-tertiary mb-0.5">Total (incl. VAT)</div>
          <div className="font-semibold text-text-primary">
            {formatCurrency(
              invoice.total_incl_vat ??
                (invoice.totals_are_incl_vat === true ? invoice.total_amount : null),
              invoice.currency
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {lines.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-text-tertiary px-4 py-6">
            <div className="text-center max-w-xs">
              <FileText className="w-8 h-8 mx-auto mb-3 text-text-muted" />
              <p>No invoice lines found for this invoice.</p>
            </div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-surface-elevated sticky top-0 z-10">
              <tr className="text-[11px] text-text-tertiary uppercase">
                <th className="px-4 py-2 text-left font-medium">Line</th>
                <th className="px-4 py-2 text-left font-medium">SKU</th>
                <th className="px-4 py-2 text-left font-medium">Product</th>
                <th className="px-4 py-2 text-right font-medium">Qty</th>
                <th className="px-4 py-2 text-right font-medium">Unit Price</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
                <th className="px-4 py-2 text-left font-medium">Status</th>
                {isAdmin && (
                  <th className="sticky right-0 z-20 bg-surface-elevated border-l border-border px-4 py-2 text-left font-medium shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]">
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const valDetail = validationDetail?.lines?.find((vl) => vl.line_id === line.id);
                const status = line.status;
                const showApprovePrice = isAdmin && status === "created_price_record";
                return (
                  <tr
                    key={line.id}
                    className={cn(
                      "group border-t border-border hover:bg-surface-elevated transition-colors",
                      (status === "mismatch" || status === "no_match") && "bg-orange-50/50",
                      status === "discount_mismatch" && "bg-amber-50/70"
                    )}
                  >
                    <td className="px-4 py-2 align-top text-text-secondary">{line.line_no}</td>
                    <td className="px-4 py-2 align-top text-text-secondary">
                      {line.sku || <span className="text-text-muted">—</span>}
                    </td>
                    <td className="px-4 py-2 align-top text-text-primary">
                      <div className="truncate max-w-[180px]" title={line.product_name || undefined}>
                        {line.product_name || <span className="text-text-muted">(no name)</span>}
                      </div>
                      {line.description && (
                        <div className="text-[11px] text-text-tertiary line-clamp-2">
                          {line.description}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2 align-top text-right text-text-secondary">
                      {line.quantity ?? <span className="text-text-muted">—</span>}
                      {line.unit && (
                        <span className="ml-1 text-[11px] text-text-tertiary">{line.unit}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 align-top text-right text-text-secondary">
                      {formatCurrency(line.unit_price, invoice.currency)}
                    </td>
                    <td className="px-4 py-2 align-top text-right text-text-primary font-medium">
                      {formatCurrency(
                        line.line_total_incl_vat ?? line.line_total ?? line.net_amount,
                        invoice.currency
                      )}
                    </td>
                    <td className="px-4 py-2 align-top">
                      {status ? (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px]",
                            status === "match" && "bg-green-50 text-green-700 border-green-200",
                            status === "mismatch" && "bg-red-50 text-red-700 border-red-200",
                            status === "no_match" && "bg-yellow-50 text-yellow-700 border-yellow-200",
                            status === "created_price_record" &&
                              "bg-blue-50 text-blue-700 border-blue-200",
                            status === "discount_mismatch" &&
                              "bg-amber-50 text-amber-800 border-amber-200"
                          )}
                        >
                          {status === "match" && <CheckCircle2 className="w-3 h-3" />}
                          {status === "mismatch" && <AlertCircle className="w-3 h-3" />}
                          {status === "no_match" && <XCircle className="w-3 h-3" />}
                          {status === "created_price_record" && <FileText className="w-3 h-3" />}
                          {status === "discount_mismatch" && <Percent className="w-3 h-3" />}
                          {status.replace(/_/g, " ")}
                        </span>
                      ) : (
                        <span className="text-[11px] text-text-muted">—</span>
                      )}
                      {valDetail?.matched_price_record && (
                        <div className="mt-1 text-[11px] text-text-tertiary">
                          Valid:{" "}
                          {valDetail.matched_price_record.valid_from
                            ? new Date(valDetail.matched_price_record.valid_from).toLocaleDateString("en-US", {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              })
                            : "—"}
                          {" → "}
                          {valDetail.matched_price_record.valid_to
                            ? new Date(valDetail.matched_price_record.valid_to).toLocaleDateString("en-US", {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              })
                            : "Open"}
                          {valDetail.matched_price_record.effective_unit_price != null && (
                            <> · {formatCurrency(valDetail.matched_price_record.effective_unit_price, invoice.currency)}</>
                          )}
                        </div>
                      )}
                      {valDetail?.mismatch_reason && (
                        <div className="mt-1 text-[11px] text-amber-700">
                          {valDetail.mismatch_reason}
                        </div>
                      )}
                    </td>
                    {isAdmin && (
                      <td
                        className={cn(
                          "sticky right-0 z-10 border-l border-border px-4 py-2 align-top shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]",
                          (status === "mismatch" || status === "no_match") ? "bg-orange-50/95"
                            : status === "discount_mismatch" ? "bg-amber-50/95"
                            : "bg-surface",
                          "group-hover:bg-surface-elevated"
                        )}
                      >
                        <div className="flex flex-col gap-1">
                          {showApprovePrice && (
                            <button
                              onClick={() => handleApprovePriceFromLine(line)}
                              disabled={approvingLineId === line.id || !line.sku}
                              className={cn(
                                "inline-flex items-center gap-1 px-2 py-1 bg-green-600 text-white rounded text-[11px] font-medium hover:bg-green-700 disabled:opacity-50"
                              )}
                            >
                              {approvingLineId === line.id ? (
                                <>
                                  <span className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                  Approving...
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="w-3 h-3" />
                                  Approve price
                                </>
                              )}
                            </button>
                          )}
                          {line.sku && (
                            <button
                              onClick={() => handleRecheckPriceForLine(line)}
                              disabled={recheckingLineId === line.id}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-border text-[11px] text-text-secondary rounded hover:bg-surface-elevated disabled:opacity-50"
                            >
                              {recheckingLineId === line.id ? (
                                <span className="w-2.5 h-2.5 border-2 border-text-secondary border-t-transparent rounded-full animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              Re-check price
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
