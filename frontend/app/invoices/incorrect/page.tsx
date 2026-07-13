"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { fetchInvoices as apiFetchInvoices, type Invoice } from "@/lib/api";
import Link from "next/link";
import {
  FileText,
  AlertCircle,
  XCircle,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Trash2,
  Calendar,
  DollarSign,
  ArrowLeft,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { deleteInvoice } from "@/lib/api";
import { useRouter } from "next/navigation";

const UNKNOWN_SUPPLIER = "Unknown supplier";

type SortField = "supplier_name" | "invoice_number" | "invoice_date" | "total_amount" | "created_at";
type SortDirection = "asc" | "desc";

export default function IncorrectInvoicesPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortField, setSortField] = useState<SortField>("created_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    async function fetchIncorrectInvoices() {
      setLoading(true);
      try {
        const data = await apiFetchInvoices({
          status: "incorrect",
          include_incorrect: true,
          sort_by: "created_at",
          sort_dir: "desc",
          limit: 5000,
        });
        setInvoices(data || []);
      } catch (err: any) {
        console.error("Error fetching incorrect invoices:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchIncorrectInvoices();
  }, []);

  const filteredInvoices = useMemo(() => {
    let result = invoices;

    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase();
      result = result.filter((inv) => {
        const matchesSupplier = inv.supplier_name?.toLowerCase().includes(searchLower);
        const matchesNumber = inv.invoice_number?.toLowerCase().includes(searchLower);
        const matchesRaw = inv.supplier_raw_extracted?.toLowerCase().includes(searchLower);
        return matchesSupplier || matchesNumber || matchesRaw;
      });
    }

    return result;
  }, [invoices, searchTerm]);

  const sortedInvoices = useMemo(() => {
    const sorted = [...filteredInvoices];
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "supplier_name":
          cmp = (a.supplier_name || "").localeCompare(b.supplier_name || "");
          break;
        case "invoice_number":
          cmp = (a.invoice_number || "").localeCompare(b.invoice_number || "");
          break;
        case "invoice_date":
          cmp = (a.invoice_date || "").localeCompare(b.invoice_date || "");
          break;
        case "total_amount":
          cmp = (a.total_amount ?? 0) - (b.total_amount ?? 0);
          break;
        case "created_at":
          cmp = (a.created_at || "").localeCompare(b.created_at || "");
          break;
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [filteredInvoices, sortField, sortDirection]);

  const handleSort = useCallback((field: SortField) => {
    setSortField((prev) => {
      if (prev === field) {
        setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDirection("asc");
      return field;
    });
  }, []);

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 opacity-40" />;
    return sortDirection === "asc" ? (
      <ArrowUp className="w-3 h-3" />
    ) : (
      <ArrowDown className="w-3 h-3" />
    );
  };

  const handleDelete = async (invoiceId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm("Are you sure you want to delete this invoice? This action cannot be undone.")) {
      return;
    }
    setDeleting(invoiceId);
    try {
      await deleteInvoice(invoiceId);
      setInvoices((prev) => prev.filter((inv) => inv.id !== invoiceId));
    } catch (err: any) {
      alert(`Failed to delete invoice: ${err.message}`);
    } finally {
      setDeleting(null);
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

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <div className="w-full py-8">
          <div className="h-96 shimmer rounded-xl border border-border" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="w-full py-8">
        {/* Header */}
        <div className="mb-8 animate-fade-in">
          <Link
            href="/invoices"
            className="inline-flex items-center gap-2 text-text-secondary hover:text-text-primary mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Invoices
          </Link>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-4xl font-bold gradient-text mb-2">
                Incorrect Invoices
              </h1>
              <p className="text-text-secondary">
                Review invoices marked as incorrect. These are excluded from the main list.
              </p>
            </div>
          </div>
        </div>

        {/* Search */}
        <div className="mb-6 animate-fade-in">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-text-tertiary" />
            <input
              type="text"
              placeholder="Search by supplier, invoice number, or extracted supplier..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
        </div>

        {/* Invoice list */}
        {sortedInvoices.length === 0 ? (
          <div className="bg-surface rounded-xl border border-border p-12 text-center">
            <XCircle className="w-16 h-16 text-text-muted mx-auto mb-4" />
            <p className="text-text-secondary text-lg">
              {searchTerm.trim() ? "No incorrect invoices match your search" : "No incorrect invoices found"}
            </p>
          </div>
        ) : (
          <>
            {/* Sortable table header */}
            <div className="bg-surface rounded-t-xl border border-border border-b-0 overflow-hidden">
              <div className="grid grid-cols-12 gap-2 px-6 py-3 bg-surface-elevated text-xs font-medium text-text-tertiary uppercase tracking-wider">
                <button
                  onClick={() => handleSort("supplier_name")}
                  className="col-span-3 flex items-center gap-1 hover:text-text-primary transition-colors text-left"
                >
                  Supplier <SortIcon field="supplier_name" />
                </button>
                <button
                  onClick={() => handleSort("invoice_number")}
                  className="col-span-2 flex items-center gap-1 hover:text-text-primary transition-colors text-left"
                >
                  Invoice # <SortIcon field="invoice_number" />
                </button>
                <button
                  onClick={() => handleSort("invoice_date")}
                  className="col-span-2 flex items-center gap-1 hover:text-text-primary transition-colors text-left"
                >
                  Date <SortIcon field="invoice_date" />
                </button>
                <button
                  onClick={() => handleSort("total_amount")}
                  className="col-span-2 flex items-center gap-1 hover:text-text-primary transition-colors text-left"
                >
                  Amount <SortIcon field="total_amount" />
                </button>
                <div className="col-span-2 text-left">Extracted Supplier</div>
                <div className="col-span-1" />
              </div>
            </div>

            {/* Invoice rows */}
            <div className="space-y-0 border-x border-border">
              {sortedInvoices.map((invoice, index) => {
                const isDeleting = deleting === invoice.id;

                return (
                  <div
                    key={invoice.id}
                    className={cn(
                      "grid grid-cols-12 gap-2 px-6 py-4 bg-surface border-b border-border hover:bg-surface-elevated transition-colors animate-fade-in items-center group",
                      invoice.status === "incorrect" && "bg-red-50/30"
                    )}
                    style={{ animationDelay: `${index * 0.03}s` }}
                  >
                    <Link href={`/invoices/${invoice.id}?from=incorrect`} className="col-span-11 grid grid-cols-11 gap-2 cursor-pointer">
                      <div className="col-span-3 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-text-primary truncate">
                            {invoice.supplier_name || UNKNOWN_SUPPLIER}
                          </span>
                          {invoice.status === "incorrect" && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-800 border border-red-200">
                              Incorrect
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="col-span-2 text-sm text-text-secondary truncate">
                        {invoice.invoice_number || "N/A"}
                      </div>
                      <div className="col-span-2 text-sm text-text-secondary">
                        {formatDate(invoice.invoice_date)}
                      </div>
                      <div className="col-span-2 text-sm text-text-secondary font-medium">
                        {formatCurrency(invoice.total_amount, invoice.currency)}
                      </div>
                      <div className="col-span-2 text-sm text-text-tertiary">
                        {invoice.supplier_raw_extracted || "—"}
                      </div>
                    </Link>
                    <div className="col-span-1 flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => handleDelete(invoice.id, e)}
                        disabled={isDeleting}
                        className={cn(
                          "p-1.5 rounded hover:bg-red-50 text-red-600 transition-colors",
                          isDeleting && "opacity-50 cursor-not-allowed"
                        )}
                        title="Delete invoice"
                      >
                        {isDeleting ? (
                          <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="h-1 bg-surface rounded-b-xl border-x border-b border-border" />
          </>
        )}
      </div>
    </div>
  );
}
