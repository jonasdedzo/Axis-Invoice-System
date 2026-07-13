"use client";

import { useEffect, useState } from "react";
import {
  fetchInvoices as apiFetchInvoices,
  findInvoiceIdsBySku,
  fetchLineStatusCounts,
  transitionInvoiceStatus,
  type Invoice,
} from "@/lib/api";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  XCircle,
  DollarSign,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { InvoiceDetailPane, DetailPaneSkeleton } from "@/components/InvoiceDetailPane";
import { useAuth } from "@/contexts/AuthContext";

const UNKNOWN_SUPPLIER = "Unknown supplier";

export default function ReviewPage() {
  const { isAdmin } = useAuth();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [validationCounts, setValidationCounts] = useState<
    Record<string, { mismatches: number; noMatches: number; createdRecords: number; discountMismatches: number }>
  >({});
  const [loading, setLoading] = useState(true);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const [skuSearch, setSkuSearch] = useState("");
  const [skuSearchDebounced, setSkuSearchDebounced] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setSkuSearchDebounced(skuSearch.trim()), 400);
    return () => clearTimeout(t);
  }, [skuSearch]);

  useEffect(() => {
    async function fetchReviewInvoices() {
      try {
        let invoicesData: Invoice[] = [];

        if (skuSearchDebounced) {
          const invoiceIds = await findInvoiceIdsBySku(skuSearchDebounced);
          if (invoiceIds.length === 0) {
            setInvoices([]);
            setValidationCounts({});
            setSelectedInvoiceId(null);
            return;
          }
          const all = await apiFetchInvoices({ status: "needs_review", sort_by: "created_at", sort_dir: "desc", limit: 5000 });
          invoicesData = all.filter((inv) => invoiceIds.includes(inv.id));
        } else {
          invoicesData = await apiFetchInvoices({ status: "needs_review", sort_by: "created_at", sort_dir: "desc", limit: 5000 });
        }

        setInvoices(invoicesData);
        setLoading(false); // Show list immediately without waiting for counts

        // Pre-fill counts with zeros so badges render right away
        const counts: Record<string, { mismatches: number; noMatches: number; createdRecords: number; discountMismatches: number }> = {};
        (invoicesData || []).forEach((invoice) => {
          counts[invoice.id] = { mismatches: 0, noMatches: 0, createdRecords: 0, discountMismatches: 0 };
        });
        setValidationCounts(counts);

        // Fetch line status counts in background — list is already visible
        if (invoicesData.length > 0) {
          try {
            const ids = invoicesData.map((inv) => inv.id);
            const lineStatusMap = await fetchLineStatusCounts(ids);
            for (const [invId, statusMap] of Object.entries(lineStatusMap)) {
              if (!counts[invId]) counts[invId] = { mismatches: 0, noMatches: 0, createdRecords: 0, discountMismatches: 0 };
              counts[invId].mismatches = statusMap["mismatch"] || 0;
              counts[invId].noMatches = statusMap["no_match"] || 0;
              counts[invId].createdRecords = statusMap["created_price_record"] || 0;
              counts[invId].discountMismatches = statusMap["discount_mismatch"] || 0;
            }
            setValidationCounts({ ...counts });
          } catch (err) {
            console.error("Error fetching line status counts:", err);
          }
        }
      } catch (err: any) {
        console.error("Error fetching review invoices:", err);
        setLoading(false);
      }
    }

    fetchReviewInvoices();
  }, [skuSearchDebounced, listRefreshKey]);

  const handleApprove = async (invoiceId: string) => {
    try {
      await transitionInvoiceStatus(invoiceId, { new_status: "approved" });

      setInvoices((prev) => {
        const idx = prev.findIndex((inv) => inv.id === invoiceId);
        const nextList = prev.filter((inv) => inv.id !== invoiceId);

        if (prev.length === 0) {
          setSelectedInvoiceId(null);
          return nextList;
        }

        const nextIndex = idx < nextList.length ? idx : nextList.length - 1;
        const nextSelected = nextList[nextIndex] ?? null;
        setSelectedInvoiceId(nextSelected ? nextSelected.id : null);

        return nextList;
      });
    } catch (err: any) {
      console.error("Error approving invoice:", err);
      alert(`Failed to approve invoice: ${err.message}`);
    }
  };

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

  return (
    <div className="min-h-screen bg-background">
      <div className="w-full py-8">
        <div className="mb-8 animate-fade-in">
          <h1 className="text-4xl font-bold gradient-text mb-2">Manual Review</h1>
          <p className="text-text-secondary">
            Review and approve invoices with mismatches, missing matches, or created price records
          </p>
        </div>

        {loading ? (
          <div className="mt-2 grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1.45fr)] gap-6 items-start">
            <div className="space-y-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-40 shimmer rounded-xl border border-border" />
              ))}
            </div>
            <div className="hidden lg:block min-h-[420px]">
              <DetailPaneSkeleton />
            </div>
          </div>
        ) : invoices.length === 0 ? (
          <div className="text-center py-12 bg-surface rounded-xl border border-border">
            <CheckCircle2 className="w-16 h-16 text-green-500 mx-auto mb-4" />
            <p className="text-text-secondary text-lg">
              No invoices require manual review
            </p>
          </div>
        ) : (
          <>
            {/* SKU search */}
            <div className="mb-4 max-w-md">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-text-tertiary" />
                <input
                  type="text"
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="Search by SKU within needs-review invoices"
                  className="w-full pl-9 pr-3 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm"
                />
              </div>
              {skuSearchDebounced && (
                <p className="mt-1 text-xs text-text-tertiary">
                  Showing invoices containing SKU <span className="font-medium text-text-secondary">{skuSearchDebounced}</span>
                </p>
              )}
            </div>

            <div className="mt-2 grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1.45fr)] gap-6 items-start">
            {/* Left: list of needs_review invoices */}
            <div className="space-y-4">
              {invoices.map((invoice, index) => {
              const counts = validationCounts[invoice.id] || {
                mismatches: 0,
                noMatches: 0,
                createdRecords: 0,
                discountMismatches: 0,
              };
              const hasIssues = counts.mismatches > 0 || counts.noMatches > 0 || counts.createdRecords > 0 || counts.discountMismatches > 0;
              const isSelected = selectedInvoiceId === invoice.id;

              return (
                <div
                  key={invoice.id}
                  className={cn(
                    "bg-surface rounded-xl p-6 border border-border hover-lift animate-fade-in cursor-pointer",
                    hasIssues && "border-orange-300 bg-orange-50/50",
                    isSelected && "ring-1 ring-primary/60 bg-surface-elevated"
                  )}
                  style={{ animationDelay: `${index * 0.1}s` }}
                  onClick={() => setSelectedInvoiceId(invoice.id)}
                >
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-xl font-semibold text-text-primary">
                            {invoice.supplier_name || UNKNOWN_SUPPLIER}
                          </h3>
                          {invoice.supplier_name === UNKNOWN_SUPPLIER && (
                            <span className="px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-800 border border-amber-200">
                              Unknown supplier
                            </span>
                          )}
                        </div>
                        <span className="px-3 py-1 rounded-full text-xs font-medium bg-orange-100 text-orange-700 border border-orange-200">
                          Needs Review
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-sm text-text-secondary mb-4">
                        <span>
                          <strong>Invoice #:</strong>{" "}
                          {invoice.invoice_number || "N/A"}
                        </span>
                        <span>
                          <strong>Date:</strong> {formatDate(invoice.invoice_date)}
                        </span>
                        <span className="flex items-center gap-1">
                          <DollarSign className="w-4 h-4" />
                          <strong>Total:</strong>{" "}
                          {formatCurrency(invoice.total_amount, invoice.currency)}
                        </span>
                      </div>

                      {/* Issue indicators */}
                      {hasIssues && (
                        <div className="flex flex-wrap gap-4 mb-4">
                          {counts.mismatches > 0 && (
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-red-100 text-red-700 rounded-lg border border-red-200">
                              <AlertCircle className="w-4 h-4" />
                              <span className="text-sm font-medium">
                                {counts.mismatches} Mismatch
                                {counts.mismatches !== 1 ? "es" : ""}
                              </span>
                            </div>
                          )}
                          {counts.noMatches > 0 && (
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-yellow-100 text-yellow-700 rounded-lg border border-yellow-200">
                              <XCircle className="w-4 h-4" />
                              <span className="text-sm font-medium">
                                {counts.noMatches} No Match
                                {counts.noMatches !== 1 ? "es" : ""}
                              </span>
                            </div>
                          )}
                          {counts.createdRecords > 0 && (
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg border border-blue-200">
                              <CheckCircle2 className="w-4 h-4" />
                              <span className="text-sm font-medium">
                                {counts.createdRecords} Price Record
                                {counts.createdRecords !== 1 ? "s" : ""} Created
                              </span>
                            </div>
                          )}
                          {counts.discountMismatches > 0 && (
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-100 text-amber-700 rounded-lg border border-amber-200">
                              <AlertCircle className="w-4 h-4" />
                              <span className="text-sm font-medium">
                                {counts.discountMismatches} Discount issue
                                {counts.discountMismatches !== 1 ? "s" : ""}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <Link
                      href={`/invoices/${invoice.id}?from=review`}
                      className="flex-1 px-4 py-2 bg-gradient-to-r from-[#06b6d4] to-[#0891b2] text-white rounded-lg font-medium hover:shadow-lg transition-all duration-200 text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      View full invoice
                    </Link>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleApprove(invoice.id);
                        }}
                        className="px-4 py-2 bg-green-500 text-white rounded-lg text-sm font-medium hover:bg-green-600 transition-colors flex items-center gap-2"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Approve & next
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            </div>

            {/* Right: invoice detail pane */}
            <div className="hidden lg:block min-h-[420px]">
              <InvoiceDetailPane
                invoiceId={selectedInvoiceId}
                onInvoiceApproved={() => setListRefreshKey((k) => k + 1)}
                fromContext="review"
              />
            </div>
          </div>
          </>
        )}
      </div>
    </div>
  );
}

