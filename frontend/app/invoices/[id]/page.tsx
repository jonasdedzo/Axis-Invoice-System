"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  fetchApprovalEligibility,
  approveInvoice,
  fetchInvoiceTotalCheck,
  updateInvoice,
  fetchMismatchSummary,
  fetchValidationDetail,
  approvePriceRecord,
  fetchInvoiceDetail,
  fetchInvoiceLines,
  downloadInvoicePdf,
  findPriceRecordForLine,
  fetchPriceRecordsBySku,
  type InvoiceLine,
  type MismatchSummary,
  type ValidationDetail,
  type ValidationDetailLine,
} from "@/lib/api";
import { getSocket, ensureConnected } from "@/lib/socket";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  XCircle,
  FileText,
  Download,
  Eye,
  ShieldCheck,
  Percent,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  normalizeInvoiceLines,
  type RawInvoiceLine,
  type NormalizedInvoiceLine,
} from "@/lib/invoice-normalization";
import { useAuth } from "@/contexts/AuthContext";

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
  created_at: string;
  frieght_amount: number | null;
  custom_note: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
}

const UNKNOWN_SUPPLIER = "Unknown supplier";

interface PriceRecordForLine {
  list_unit_price: number | null;
  discount_percentage: number | null;
  effective_unit_price: number;
}

type Currency = "DKK" | "EUR";

export default function InvoiceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isAdmin } = useAuth();
  const invoiceId = params.id as string;
  const fromParam = searchParams.get("from");
  const fromIncorrectList = fromParam === "incorrect";
  const fromReviewList = fromParam === "review" || fromParam === "needreview";
  const backToListHref = fromIncorrectList
    ? "/invoices/incorrect"
    : fromReviewList
      ? "/review"
      : "/invoices";
  const backToListLabel = fromIncorrectList
    ? "Back to Incorrect Invoices"
    : fromReviewList
      ? "Back to Need Review"
      : "Back to Invoices";

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<InvoiceLine[]>([]);
  const [normalizedLines, setNormalizedLines] = useState<NormalizedInvoiceLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [approvingLineId, setApprovingLineId] = useState<string | null>(null);
  const [currencyType, setCurrencyType] = useState<Currency>("DKK");
  const [approvalEligibility, setApprovalEligibility] = useState<{
    canApprove: boolean;
    blockingReasons: string[];
  } | null>(null);
  const [approvingInvoice, setApprovingInvoice] = useState(false);
  const [reparsingInvoice, setReparsingInvoice] = useState(false);
  const [bulkApprovingPrices, setBulkApprovingPrices] = useState(false);
  const [recheckingLineId, setRecheckingLineId] = useState<string | null>(null);
  const [priceRecordsBySku, setPriceRecordsBySku] = useState<Record<string, PriceRecordForLine>>({});
  const [totalCheck, setTotalCheck] = useState<{
    total_check_ok: boolean;
    calculated_total: number | null;
    extracted_total: number | null;
    tolerance: number;
    message: string;
    comparison_basis?: "incl_vat" | "excl_vat" | null;
  } | null>(null);
  const [freightInput, setFreightInput] = useState<string>("");
  const [customNoteInput, setCustomNoteInput] = useState<string>("");
  const [savingFreight, setSavingFreight] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [mismatchSummary, setMismatchSummary] = useState<MismatchSummary | null>(null);
  const [validationDetail, setValidationDetail] = useState<ValidationDetail | null>(null);

  const fetchInvoiceDetails = useCallback(async () => {
    if (!invoiceId) return;
    try {
      const invoiceData = await fetchInvoiceDetail(invoiceId);
      setInvoice(invoiceData as Invoice);
      setFreightInput(
        invoiceData?.frieght_amount != null ? String(invoiceData.frieght_amount) : ""
      );
      setCustomNoteInput(invoiceData?.custom_note ?? "");

      const linesData = await fetchInvoiceLines(invoiceId);
      setLines(linesData || []);
      setNormalizedLines(
        normalizeInvoiceLines(
          (linesData || []) as RawInvoiceLine[],
          invoiceData?.currency || "USD"
        )
      );

      if (invoiceData?.supplier_name && linesData?.length) {
        try {
          const bySku = await fetchPriceRecordsBySku(invoiceId);
          setPriceRecordsBySku(bySku);
        } catch {
          setPriceRecordsBySku({});
        }
      } else {
        setPriceRecordsBySku({});
      }
    } catch (err: any) {
      console.error("Error fetching invoice details:", err);
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    fetchInvoiceDetails();
  }, [fetchInvoiceDetails]);

  useEffect(() => {
    if (!invoiceId || loading) return;
    let cancelled = false;
    fetchMismatchSummary(invoiceId)
      .then((s) => {
        if (!cancelled) setMismatchSummary(s);
      })
      .catch(() => {
        if (!cancelled) setMismatchSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId, loading, lines.length]);

  useEffect(() => {
    if (!invoiceId || loading) return;
    let cancelled = false;
    fetchValidationDetail(invoiceId)
      .then((detail) => {
        if (!cancelled) setValidationDetail(detail);
      })
      .catch(() => {
        if (!cancelled) setValidationDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId, loading, lines.map((l) => l.status).join(",")]);

  useEffect(() => {
    if (!invoiceId || loading) return;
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
      .catch(() => {
        if (!cancelled) setTotalCheck(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId, loading, lines.length]);

  useEffect(() => {
    if (!invoiceId || loading) return;
    let cancelled = false;
    fetchApprovalEligibility(invoiceId)
      .then((el) => {
        if (!cancelled)
          setApprovalEligibility({
            canApprove: el.can_approve,
            blockingReasons: el.blocking_reasons || [],
          });
      })
      .catch(() => {
        if (!cancelled) setApprovalEligibility(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId, loading, invoice?.status, lines.map((l) => l.status).join(",")]);

  // Socket.IO: listen for reparse_done / reparse_error so we refresh or show error without polling
  useEffect(() => {
    if (!invoiceId) return;
    const socket = getSocket();
    if (!socket) return;

    const onReparseDone = (data: { invoice_id?: string }) => {
      if (data?.invoice_id !== invoiceId) return;
      setReparsingInvoice(false);
      setLoading(true);
      fetchInvoiceDetails().finally(() => setLoading(false));
      fetchInvoiceTotalCheck(invoiceId)
        .then((totalData) => {
          setTotalCheck({
            total_check_ok: totalData.total_check_ok,
            calculated_total: totalData.calculated_total ?? null,
            extracted_total: totalData.extracted_total ?? null,
            tolerance: totalData.tolerance ?? 0,
            message: totalData.message || "",
            comparison_basis: totalData.comparison_basis ?? undefined,
          });
        })
        .catch(() => setTotalCheck(null));
      fetchApprovalEligibility(invoiceId)
        .then((el) => {
          setApprovalEligibility({
            canApprove: el.can_approve,
            blockingReasons: el.blocking_reasons || [],
          });
        })
        .catch(() => setApprovalEligibility(null));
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
  }, [invoiceId, fetchInvoiceDetails]);

  const handleApproveForPayment = async () => {
    if (!invoice || !approvalEligibility?.canApprove) return;
    setApprovingInvoice(true);
    try {
      await approveInvoice(invoice.id);
      await fetchInvoiceDetails();
      setApprovalEligibility((prev) => (prev ? { ...prev, canApprove: false } : null));
      router.push(backToListHref);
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
      // reparse_started / reparse_done / reparse_error are handled in useEffect; they will refresh data or show error
    } catch (err) {
      console.error("Socket connection failed:", err);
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
      // The backend returns an auth-protected proxy URL; opening it directly in a new
      // tab fails with 401 because the new tab has no Authorization header.
      // Fetch as blob (auth applied by downloadInvoicePdf) then open a blob: URL,
      // which the browser can render without re-authenticating.
      const blob = await downloadInvoicePdf(invoice.id);
      const blobUrl = window.URL.createObjectURL(
        new Blob([blob], { type: "application/pdf" })
      );
      const win = window.open(blobUrl, "_blank");
      if (!win) {
        // Popup blocked — fall back to navigating current tab so user still sees the PDF.
        window.location.href = blobUrl;
      }
      // Revoke after a delay so the new tab has time to load the blob.
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60_000);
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
        // Already active: just update local state
        setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, status: "match" } : l)));
        setNormalizedLines((prev) =>
          prev.map((nl) =>
            nl.id === line.id ? { ...nl, status: "match", _raw: { ...nl._raw, status: "match" } } : nl
          )
        );
        return;
      }

      // Approve through the API (server-side enforcement + audit logging)
      await approvePriceRecord(priceRecord.id);

      // Refresh to pick up all server-side changes
      await fetchInvoiceDetails();
    } catch (err: any) {
      console.error("Error approving price from invoice line:", err);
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
      await fetchInvoiceDetails();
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
      await fetchInvoiceDetails();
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
    (l) => l.status === "created_price_record" && l.sku
  ).length;

  const formatDate = (dateString: string | null) => {
    if (!dateString) return "N/A";
    return new Date(dateString).toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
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

  const getValidationStatus = (line: InvoiceLine) => {
    if (!line.status) return null;

    return {
      status: line.status,
    };
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <div className="w-full py-3">
          <div className="h-96 shimmer rounded-xl border border-border" />
        </div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="min-h-screen bg-background">
        <div className="w-full py-3">
          <div className="text-center py-12">
            <p className="text-text-secondary text-lg">Invoice not found</p>
            <Link
              href={backToListHref}
              className="mt-4 inline-block text-primary hover:underline"
            >
              {backToListLabel}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="w-full py-3">
        {/* Header */}
        <div className="mb-3 animate-fade-in">
          <Link
            href={backToListHref}
            className="inline-flex items-center gap-2 text-text-secondary hover:text-text-primary mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {backToListLabel}
          </Link>
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <h1 className="text-4xl font-bold gradient-text">
                  {invoice.supplier_name || UNKNOWN_SUPPLIER}
                </h1>
                {invoice.supplier_name === UNKNOWN_SUPPLIER && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-amber-100 text-amber-800 border border-amber-200" title="Supplier could not be matched to known list; review and map in admin if needed">
                    Unknown supplier
                  </span>
                )}
                {invoice.supplier_raw_extracted && invoice.supplier_name !== invoice.supplier_raw_extracted && (
                  <span className="text-sm text-text-tertiary" title="Extracted from PDF">
                    (extracted: {invoice.supplier_raw_extracted})
                  </span>
                )}
                {invoice.status === "approved" && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-green-100 text-green-800 border border-green-200">
                    <ShieldCheck className="w-4 h-4" />
                    Approved
                  </span>
                )}
              </div>
              <p className="text-text-secondary">
                Invoice #{invoice.invoice_number || "N/A"} •{" "}
                {formatDate(invoice.invoice_date)}
                {invoice.status === "approved" && invoice.approved_at && (
                  <span className="ml-2 text-text-tertiary">
                    • Approved {formatDate(invoice.approved_at)}
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 items-start">
              {invoice.storage_path && (
                <>
                  <button
                    onClick={handleDownload}
                    className="px-4 py-2 bg-surface border border-border rounded-lg hover:bg-surface-elevated transition-colors flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    Download PDF
                  </button>
                  <button
                    onClick={handleViewPDF}
                    className="px-4 py-2 bg-surface border border-border rounded-lg hover:bg-surface-elevated transition-colors flex items-center gap-2"
                  >
                    <Eye className="w-4 h-4" />
                    View PDF
                  </button>
                  {isAdmin && (
                    <button
                      onClick={handleReparsePDF}
                      disabled={reparsingInvoice}
                      className="px-4 py-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg hover:bg-amber-100 transition-colors flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                      title="Re-extract all data from the PDF (use when supplier, product names, or line data were scraped incorrectly)"
                    >
                      {reparsingInvoice ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          Re-parsing...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="w-4 h-4" />
                          Re-parse PDF
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
              {isAdmin && createdPriceLineCount > 0 && (
                <button
                  onClick={handleBulkApproveAllPrices}
                  disabled={bulkApprovingPrices}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                  title={`Approve all ${createdPriceLineCount} new price record(s)`}
                >
                  {bulkApprovingPrices ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Approving prices...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Approve all prices ({createdPriceLineCount})
                    </>
                  )}
                </button>
              )}
              {invoice.status !== "approved" && (
                <>
                  {isAdmin && approvalEligibility?.canApprove ? (
                    <button
                      onClick={handleApproveForPayment}
                      disabled={approvingInvoice}
                      className="px-6 py-2 bg-gradient-to-r from-green-500 to-green-600 text-white rounded-lg font-medium hover:shadow-lg transition-all duration-200 flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {approvingInvoice ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          Approving...
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" />
                          Approve for payment
                        </>
                      )}
                    </button>
                  ) : isAdmin ? (
                    <div className="flex flex-col items-end gap-1">
                      <button
                        disabled
                        className="px-6 py-2 bg-gray-200 text-gray-500 rounded-lg font-medium cursor-not-allowed flex items-center gap-2"
                        title={approvalEligibility?.blockingReasons?.join(". ") ?? "Cannot approve yet"}
                      >
                        <ShieldCheck className="w-4 h-4" />
                        Approve for payment
                      </button>
                      {approvalEligibility?.blockingReasons?.length ? (
                        <div className="text-xs text-amber-700 max-w-xs text-right">
                          {approvalEligibility.blockingReasons.slice(0, 2).join(". ")}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Invoice Summary */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
          <div className="bg-surface rounded-xl p-6 border border-border hover-lift">
            <h3 className="text-sm font-medium text-text-tertiary mb-2">
              Subtotal
            </h3>
            <p className="text-2xl font-bold text-text-primary">
              {formatCurrency(invoice.subtotal_amount, invoice.currency)}
            </p>
          </div>
          <div className="bg-surface rounded-xl p-6 border border-border hover-lift">
            <h3 className="text-sm font-medium text-text-tertiary mb-2">
              Tax
            </h3>
            <p className="text-2xl font-bold text-text-primary">
              {formatCurrency(invoice.tax_amount, invoice.currency)}
            </p>
          </div>
          <div className="bg-surface rounded-xl p-6 border border-border hover-lift">
            <h3 className="text-sm font-medium text-text-tertiary mb-2">
              Freight (invoiced)
            </h3>
            <div className="flex items-center gap-2">
              {isAdmin ? (
                <>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={freightInput}
                    onChange={(e) => setFreightInput(e.target.value)}
                    onBlur={async () => {
                      const num = freightInput === "" ? null : parseFloat(freightInput);
                      if (num !== null && (isNaN(num) || num < 0)) return;
                      if ((invoice?.frieght_amount ?? null) === (num ?? null)) return;
                      setSavingFreight(true);
                      try {
                        await updateInvoice(invoice!.id, { frieght_amount: num ?? null });
                        setInvoice((prev) => (prev ? { ...prev, frieght_amount: num ?? null } : null));
                      } catch (err: any) {
                        console.error("Failed to save freight:", err);
                      } finally {
                        setSavingFreight(false);
                      }
                    }}
                    className="w-32 text-right text-2xl font-bold text-text-primary bg-transparent border border-border rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-[#06b6d4]"
                    placeholder="0"
                  />
                  {savingFreight && (
                    <div className="w-4 h-4 border-2 border-text-tertiary border-t-transparent rounded-full animate-spin" />
                  )}
                </>
              ) : (
                <span className="text-2xl font-bold text-text-primary">
                  {freightInput !== "" ? formatCurrency(parseFloat(freightInput) || 0, invoice.currency) : "—"}
                </span>
              )}
              {invoice.currency && (
                <span className="text-text-tertiary text-sm">{invoice.currency}</span>
              )}
            </div>
          </div>
          {(() => {
            const exclVat = invoice.total_excl_vat ?? (invoice.totals_are_incl_vat === false ? invoice.total_amount : null);
            const inclVat = invoice.total_incl_vat ?? (invoice.totals_are_incl_vat === true ? invoice.total_amount : null);
            const totalOnly = invoice.total_amount != null && exclVat == null && inclVat == null;
            return (
              <>
                {exclVat != null && (
                  <div className="bg-surface rounded-xl p-6 border border-border hover-lift">
                    <h3 className="text-sm font-medium text-text-tertiary mb-2">Total (excl. VAT)</h3>
                    <p className="text-2xl font-bold text-text-primary">
                      {formatCurrency(exclVat, invoice.currency)}
                    </p>
                  </div>
                )}
                {inclVat != null && (
                  <div className="bg-gradient-to-br from-[#06b6d4] to-[#0891b2] rounded-xl p-6 text-white hover-lift">
                    <h3 className="text-sm font-medium opacity-90 mb-2">Total (incl. VAT)</h3>
                    <p className="text-2xl font-bold">
                      {formatCurrency(inclVat, invoice.currency)}
                    </p>
                  </div>
                )}
                {totalOnly && (
                  <div className="bg-gradient-to-br from-[#06b6d4] to-[#0891b2] rounded-xl p-6 text-white hover-lift">
                    <h3 className="text-sm font-medium opacity-90 mb-2">Total (as on PDF)</h3>
                    <p className="text-2xl font-bold">
                      {formatCurrency(invoice.total_amount, invoice.currency)}
                    </p>
                  </div>
                )}
              </>
            );
          })()}
        </div>

        {/* Custom note */}
        <div className="mb-3">
          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-sm font-medium text-text-tertiary mb-2">Custom note</h3>
            {isAdmin ? (
              <>
                <textarea
                  value={customNoteInput}
                  onChange={(e) => setCustomNoteInput(e.target.value)}
                  onBlur={async () => {
                    const val = customNoteInput.trim() || null;
                    if ((invoice?.custom_note ?? null) === (val ?? null)) return;
                    setSavingNote(true);
                    try {
                      await updateInvoice(invoice!.id, { custom_note: val });
                      setInvoice((prev) => (prev ? { ...prev, custom_note: val } : null));
                    } catch (err: any) {
                      console.error("Failed to save note:", err);
                    } finally {
                      setSavingNote(false);
                    }
                  }}
                  placeholder="Add a note for this invoice..."
                  rows={3}
                  className="w-full text-text-primary bg-background border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#06b6d4] resize-y min-h-[80px]"
                />
                {savingNote && (
                  <p className="text-xs text-text-tertiary mt-2 flex items-center gap-1">
                    <span className="w-3 h-3 border-2 border-text-tertiary border-t-transparent rounded-full animate-spin" />
                    Saving...
                  </p>
                )}
              </>
            ) : (
              <p className="text-text-primary whitespace-pre-wrap min-h-[60px]">
                {customNoteInput || "—"}
              </p>
            )}
          </div>
        </div>

        {/* Total cross-check: calculated vs PDF-extracted (same VAT basis) */}
        {totalCheck && (
          <div className="mb-3">
            <div className="bg-surface rounded-xl border border-border p-4">
              <h3 className="text-sm font-medium text-text-tertiary mb-2">Total cross-check</h3>
              <div className="flex flex-wrap items-baseline gap-4 text-sm">
                <span>
                  <strong className="text-text-primary">
                    Total from lines{totalCheck.comparison_basis === "incl_vat" ? " (incl. VAT)" : totalCheck.comparison_basis === "excl_vat" ? " (excl. VAT)" : ""}:
                  </strong>{" "}
                  {totalCheck.calculated_total != null
                    ? formatCurrency(totalCheck.calculated_total, invoice.currency)
                    : "—"}
                </span>
                <span>
                  <strong className="text-text-primary">
                    Total on invoice (PDF){totalCheck.comparison_basis === "incl_vat" ? ", incl. VAT" : totalCheck.comparison_basis === "excl_vat" ? ", excl. VAT" : ""}:
                  </strong>{" "}
                  {totalCheck.extracted_total != null
                    ? formatCurrency(totalCheck.extracted_total, invoice.currency)
                    : "—"}
                </span>
              </div>
            </div>
            {!totalCheck.total_check_ok && (
              <div
                className="mt-3 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-800"
                role="alert"
              >
                <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">Total mismatch</p>
                  <p className="text-sm mt-1">
                    {totalCheck.message || "Lines sum does not match invoice total. Approval blocked until resolved."}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mismatch summary (auto-generated) – always show when data is loaded */}
        {mismatchSummary != null && (
          <div className="mb-3">
            <div className="bg-surface rounded-xl border border-border p-4">
              <h3 className="text-sm font-medium text-text-tertiary mb-2">Mismatch summary</h3>
              <p className="text-text-primary font-medium">
                {mismatchSummary.summary_line || "No mismatches"}
              </p>
              {mismatchSummary.freight_excluded_note && (
                <p className="text-sm text-text-tertiary mt-2">{mismatchSummary.freight_excluded_note}</p>
              )}
            </div>
          </div>
        )}

        {/* Invoice Lines – harmonized across all vendors */}
        <div className="bg-surface rounded-xl border border-border overflow-hidden">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="text-xl font-bold text-text-primary">
              Invoice Lines
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-surface-elevated">
                <tr>
                  <th className="px-3 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    #
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    SKU
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Product
                  </th>
                  <th className="px-3 py-3 text-right text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Qty
                  </th>
                  <th className="px-3 py-3 text-right text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Unit Price
                  </th>
                  <th className="px-3 py-3 text-right text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Disc.
                  </th>
                  <th className="px-3 py-3 text-right text-xs font-medium text-text-tertiary uppercase tracking-wider" title="Net: qty × unit price × (1 − discount/100). Source shown in tooltip.">
                    Net
                  </th>
                  <th className="px-3 py-3 text-right text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Total
                  </th>
                  <th className="px-3 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Status
                  </th>
                  <th className="sticky right-0 z-10 bg-surface-elevated border-l border-border px-3 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {normalizedLines.map((nl, index) => {
                  const rawLine = nl._raw;
                  const validation = getValidationStatus(rawLine);
                  const hasIssue =
                    validation &&
                    (validation.status === "mismatch" ||
                      validation.status === "no_match" ||
                      validation.status === "discount_mismatch");
                  const priceRecord = rawLine.sku ? priceRecordsBySku[rawLine.sku] : null;
                  const valDetail = validationDetail?.lines?.find((vl) => vl.line_id === rawLine.id);

                  return (
                    <tr
                      key={nl.id}
                      className={cn(
                        "group hover:bg-surface-elevated transition-colors animate-fade-in",
                        hasIssue && "bg-orange-50/50",
                        validation?.status === "discount_mismatch" && "bg-amber-50/70"
                      )}
                      style={{ animationDelay: `${index * 0.05}s` }}
                    >
                      <td className="px-3 py-3 whitespace-nowrap text-sm text-text-primary">
                        {nl.lineNo}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-sm text-text-secondary">
                        {nl.sku}
                      </td>
                      <td className="px-3 py-3 text-sm text-text-primary">
                        <div className="max-w-[14rem]">
                          <div className="font-medium break-words">{nl.productName}</div>
                          {nl.description && (
                            <div className="text-text-tertiary text-xs mt-0.5 break-words">
                              {nl.description}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-sm text-text-secondary text-right">
                        {nl.quantity}
                        <span className="text-text-tertiary text-xs ml-1">
                          {nl.unit}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-sm text-text-secondary text-right">
                        {formatCurrency(nl.unitPrice, invoice.currency)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-sm text-text-secondary text-right">
                        {nl.discountPct > 0 ? (
                          <div>
                            <span>{nl.discountPct.toFixed(1)}%</span>
                            <div className="text-xs text-text-tertiary">
                              {formatCurrency(nl.discountAmount, invoice.currency)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td
                        className="px-3 py-3 whitespace-nowrap text-sm text-text-secondary text-right"
                        title={nl.netAmountSource === "pdf" ? "Extracted from PDF" : "Calculated: qty × unit price × (1 − discount%)"}
                      >
                        <div>
                          {formatCurrency(nl.netAmount, invoice.currency)}
                          <span className="ml-1 text-[10px] text-text-tertiary align-super">
                            {nl.netAmountSource === "pdf" ? "PDF" : "calc"}
                          </span>
                        </div>
                        {nl.vatPct > 0 && (
                          <div className="text-xs text-text-tertiary">
                            VAT {nl.vatPct}%
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-sm font-medium text-text-primary text-right">
                        <div className="space-y-0.5">
                          {formatCurrency(nl.lineTotal, invoice.currency)}
                          {nl.lineTotalInclVat != null && (
                            <div className="text-xs text-text-tertiary font-normal">
                              Incl. VAT: {formatCurrency(nl.lineTotalInclVat, invoice.currency)}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 max-w-[12rem]">
                        {(() => {
                          const fmtDate = (d: string | null | undefined) =>
                            d ? new Date(d).toLocaleDateString("en-US", { year: "2-digit", month: "short", day: "numeric" }) : "—";
                          const validFrom = valDetail?.matched_price_record?.valid_from
                            ? fmtDate(valDetail.matched_price_record.valid_from) : null;
                          const validTo = valDetail?.matched_price_record?.valid_to
                            ? fmtDate(valDetail.matched_price_record.valid_to) : "Open";
                          const tooltipParts: string[] = [];
                          if (priceRecord) {
                            const expList = priceRecord.list_unit_price != null
                              ? formatCurrency(priceRecord.list_unit_price, invoice.currency) : "—";
                            const expDisc = priceRecord.discount_percentage && priceRecord.discount_percentage > 0
                              ? `, ${priceRecord.discount_percentage}% off` : "";
                            const expEff = formatCurrency(priceRecord.effective_unit_price, invoice.currency);
                            tooltipParts.push(`Expected: ${expList}${expDisc} → ${expEff}`);
                            const invPrice = rawLine.unit_price != null
                              ? formatCurrency(rawLine.unit_price, invoice.currency) : "—";
                            const invDisc = rawLine.discount && rawLine.discount > 0
                              ? `, ${rawLine.discount}%` : " (no discount)";
                            tooltipParts.push(`Invoice: ${invPrice}${invDisc}`);
                          }
                          if (validFrom) tooltipParts.push(`Price valid: ${validFrom} → ${validTo}`);
                          if (valDetail?.matched_price_record?.effective_unit_price != null) {
                            tooltipParts.push(`Effective: ${formatCurrency(valDetail.matched_price_record.effective_unit_price, invoice.currency)}`);
                          }
                          if (valDetail?.mismatch_reason) tooltipParts.push(valDetail.mismatch_reason);
                          const tooltip = tooltipParts.join("\n");

                          return (
                            <div className="flex flex-col gap-0.5" title={tooltip || undefined}>
                              {validation ? (
                                <div className="flex items-center">
                                  {validation.status === "match" && (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700 border border-green-200">
                                      <CheckCircle2 className="w-3 h-3" /> Match
                                    </span>
                                  )}
                                  {validation.status === "mismatch" && (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-700 border border-red-200">
                                      <AlertCircle className="w-3 h-3" /> Mismatch
                                    </span>
                                  )}
                                  {validation.status === "no_match" && (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700 border border-yellow-200">
                                      <XCircle className="w-3 h-3" /> No Match
                                    </span>
                                  )}
                                  {validation.status === "created_price_record" && (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-700 border border-blue-200">
                                      <FileText className="w-3 h-3" /> New Price
                                    </span>
                                  )}
                                  {validation.status === "discount_mismatch" && (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800 border border-amber-200">
                                      <Percent className="w-3 h-3" /> Disc.
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-text-muted">—</span>
                              )}
                              {validation?.status === "mismatch" && priceRecord && (
                                <div className="text-xs text-text-tertiary leading-tight mt-1">
                                  Exp {formatCurrency(priceRecord.effective_unit_price, invoice.currency)}
                                  {" / "}
                                  Inv {rawLine.unit_price != null ? formatCurrency(rawLine.unit_price, invoice.currency) : "—"}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td
                        className={cn(
                          "sticky right-0 z-10 border-l border-border px-3 py-3 whitespace-nowrap shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]",
                          hasIssue ? "bg-orange-50/95" : "bg-surface",
                          validation?.status === "discount_mismatch" && "bg-amber-50/95",
                          "group-hover:bg-surface-elevated"
                        )}
                      >
                        {isAdmin && (
                          <div className="flex flex-col gap-1">
                            {validation?.status === "created_price_record" && (
                              <button
                                onClick={() => handleApprovePriceFromLine(rawLine)}
                                disabled={approvingLineId === rawLine.id || !rawLine.sku}
                                className={cn(
                                  "px-3 py-1.5 bg-gradient-to-r from-green-500 to-green-600 text-white rounded-md text-xs font-medium hover:shadow-lg transition-all duration-200 flex items-center gap-1.5",
                                  (approvingLineId === rawLine.id || !rawLine.sku) &&
                                    "opacity-50 cursor-not-allowed"
                                )}
                              >
                                {approvingLineId === rawLine.id ? (
                                  <>
                                    <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                    Approving...
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Approve
                                  </>
                                )}
                              </button>
                            )}
                            {rawLine.sku && (
                              <button
                                onClick={() => handleRecheckPriceForLine(rawLine)}
                                disabled={recheckingLineId === rawLine.id}
                                className="px-3 py-1.5 border border-border text-xs text-text-secondary rounded-md hover:bg-surface-elevated flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {recheckingLineId === rawLine.id ? (
                                  <div className="w-3 h-3 border-2 border-text-secondary border-t-transparent rounded-full animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3 h-3" />
                                )}
                                Re-check
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

