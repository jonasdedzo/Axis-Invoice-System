"use client";

import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { fetchInvoices as apiFetchInvoices, findInvoiceIdsBySku, type Invoice } from "@/lib/api";
import Link from "next/link";
import {
  FileText,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Clock,
  Archive,
  Search,
  Filter,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
  Calendar,
  DollarSign,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { markInvoiceIncorrect } from "@/lib/api";
import { useRouter } from "next/navigation";
import { InvoiceDetailPane, DetailPaneSkeleton } from "@/components/InvoiceDetailPane";

const UNKNOWN_SUPPLIER = "Unknown supplier";

type SortField = "supplier_name" | "invoice_number" | "invoice_date" | "total_amount" | "status" | "created_at";
type SortDirection = "asc" | "desc";

const statusConfig: Record<string, { label: string; color: string; icon: any }> =
  {
    received: {
      label: "Received",
      color: "bg-blue-100 text-blue-700 border-blue-200",
      icon: Clock,
    },
    parsed: {
      label: "Parsed",
      color: "bg-purple-100 text-purple-700 border-purple-200",
      icon: FileText,
    },
    validated: {
      label: "Validated",
      color: "bg-green-100 text-green-700 border-green-200",
      icon: CheckCircle2,
    },
    needs_review: {
      label: "Needs Review",
      color: "bg-orange-100 text-orange-700 border-orange-200",
      icon: AlertCircle,
    },
    approved: {
      label: "Approved",
      color: "bg-green-100 text-green-700 border-green-200",
      icon: CheckCircle2,
    },
    closed: {
      label: "Closed",
      color: "bg-gray-100 text-gray-700 border-gray-200",
      icon: Archive,
    },
    incorrect: {
      label: "Incorrect",
      color: "bg-red-100 text-red-700 border-red-200",
      icon: XCircle,
    },
  };

export default function InvoicesPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [markingIncorrect, setMarkingIncorrect] = useState<string | null>(null);

  // Feature 8: Advanced filters
  const [skuSearch, setSkuSearch] = useState<string>("");
  const [supplierFilter, setSupplierFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [amountMin, setAmountMin] = useState<string>("");
  const [amountMax, setAmountMax] = useState<string>("");

  // Feature 9: Sorting
  const [sortField, setSortField] = useState<SortField>("created_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  // Currently selected invoice for right-side detail pane
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);

  // Trigger list refetch when invoice is approved from detail pane
  const [listRefreshKey, setListRefreshKey] = useState(0);

  // Distinct supplier names for dropdown
  const [supplierList, setSupplierList] = useState<string[]>([]);

  // Debounce SKU search to avoid refetching on every keystroke
  const [skuSearchDebounced, setSkuSearchDebounced] = useState(skuSearch);
  useEffect(() => {
    const t = setTimeout(() => setSkuSearchDebounced(skuSearch), 400);
    return () => clearTimeout(t);
  }, [skuSearch]);

  // Track that we've restored from localStorage so we don't overwrite on first paint
  const filtersRestoredRef = useRef(false);

  // Load filters from localStorage on mount (so "Back to invoices" keeps your filters)
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem("invoices-filters");
      if (saved) {
        const filters = JSON.parse(saved);
        if (filters.statusFilter !== undefined) setStatusFilter(filters.statusFilter);
        if (filters.supplierFilter !== undefined) setSupplierFilter(filters.supplierFilter);
        if (filters.dateFrom !== undefined) setDateFrom(filters.dateFrom);
        if (filters.dateTo !== undefined) setDateTo(filters.dateTo);
        if (filters.amountMin !== undefined) setAmountMin(filters.amountMin);
        if (filters.amountMax !== undefined) setAmountMax(filters.amountMax);
        if (filters.sortField !== undefined) setSortField(filters.sortField);
        if (filters.sortDirection !== undefined) setSortDirection(filters.sortDirection);
        if (filters.skuSearch !== undefined) setSkuSearch(filters.skuSearch);
      }
      // Allow saving after this run so we don't overwrite with defaults on first paint
      queueMicrotask(() => {
        filtersRestoredRef.current = true;
      });
    } catch (err) {
      console.error("Failed to load saved filters:", err);
      filtersRestoredRef.current = true;
    }
  }, []);

  // Save filters to localStorage when user changes them (skip first run to avoid overwriting restored values)
  useEffect(() => {
    if (typeof window === "undefined" || !filtersRestoredRef.current) return;
    try {
      const filters = {
        statusFilter,
        supplierFilter,
        dateFrom,
        dateTo,
        amountMin,
        amountMax,
        sortField,
        sortDirection,
        skuSearch,
      };
      localStorage.setItem("invoices-filters", JSON.stringify(filters));
    } catch (err) {
      console.error("Failed to save filters:", err);
    }
  }, [statusFilter, supplierFilter, dateFrom, dateTo, amountMin, amountMax, sortField, sortDirection, skuSearch]);

  // Server-side pagination
  const PAGE_SIZE = 50;
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Reset to page 1 when any filter or sort changes
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, skuSearchDebounced, supplierFilter, dateFrom, dateTo, amountMin, amountMax, sortField, sortDirection]);

  useEffect(() => {
    async function loadInvoices() {
      setLoading(true);
      try {
        const skuTrimmed = skuSearchDebounced.trim();

        // Build server-side filter params
        const params: any = { sort_by: sortField, sort_dir: sortDirection };
        if (statusFilter !== "all") params.status = statusFilter;
        if (supplierFilter !== "all") params.supplier_name = supplierFilter;
        if (dateFrom) params.date_from = dateFrom;
        if (dateTo) params.date_to = dateTo;
        if (amountMin !== "") {
          const min = parseFloat(amountMin);
          if (!isNaN(min)) params.amount_min = min;
        }
        if (amountMax !== "") {
          const max = parseFloat(amountMax);
          if (!isNaN(max)) params.amount_max = max;
        }

        if (skuTrimmed) {
          // SKU search mode: load matching IDs and fetch them all (no pagination)
          const invoiceIds = await findInvoiceIdsBySku(skuTrimmed);
          if (invoiceIds.length === 0) {
            setInvoices([]);
            setHasNextPage(false);
            return;
          }
          params.limit = 5000;
          const data = await apiFetchInvoices(params);
          setInvoices(data.filter((inv) => invoiceIds.includes(inv.id)));
          setHasNextPage(false);
        } else {
          // Paginated mode
          params.skip = (currentPage - 1) * PAGE_SIZE;
          params.limit = PAGE_SIZE + 1;
          const data = await apiFetchInvoices(params);
          const more = data.length > PAGE_SIZE;
          setInvoices(more ? data.slice(0, PAGE_SIZE) : data);
          setHasNextPage(more);
        }
      } catch (err: any) {
        console.error("Error fetching invoices:", err);
      } finally {
        setLoading(false);
      }
    }

    loadInvoices();
  }, [statusFilter, skuSearchDebounced, supplierFilter, dateFrom, dateTo, amountMin, amountMax, sortField, sortDirection, currentPage, listRefreshKey]);

  // Load supplier dropdown list once on mount (lightweight; doesn't block main render)
  useEffect(() => {
    async function loadSuppliers() {
      try {
        const data = await apiFetchInvoices({ sort_by: "supplier_name", sort_dir: "asc", limit: 5000 });
        const suppliers = Array.from(
          new Set(data.map((inv) => inv.supplier_name).filter((s): s is string => s != null))
        ).sort((a, b) => a.localeCompare(b));
        setSupplierList(suppliers);
      } catch (err) {
        console.error("Error loading suppliers:", err);
      }
    }
    loadSuppliers();
  }, []);

  // Combine all client-side filters
  const filteredInvoices = useMemo(() => {
    let result = invoices;

    // Supplier filter
    if (supplierFilter !== "all") {
      result = result.filter((inv) => inv.supplier_name === supplierFilter);
    }

    // Date from
    if (dateFrom) {
      result = result.filter((inv) => {
        if (!inv.invoice_date) return false;
        return inv.invoice_date.slice(0, 10) >= dateFrom;
      });
    }

    // Date to
    if (dateTo) {
      result = result.filter((inv) => {
        if (!inv.invoice_date) return false;
        return inv.invoice_date.slice(0, 10) <= dateTo;
      });
    }

    // Amount min
    if (amountMin !== "") {
      const min = parseFloat(amountMin);
      if (!isNaN(min)) {
        result = result.filter((inv) => (inv.total_amount ?? 0) >= min);
      }
    }

    // Amount max
    if (amountMax !== "") {
      const max = parseFloat(amountMax);
      if (!isNaN(max)) {
        result = result.filter((inv) => (inv.total_amount ?? 0) <= max);
      }
    }

    return result;
  }, [invoices, supplierFilter, dateFrom, dateTo, amountMin, amountMax]);

  // Apply sorting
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
        case "status":
          cmp = (a.status || "").localeCompare(b.status || "");
          break;
        case "created_at":
          cmp = (a.created_at || "").localeCompare(b.created_at || "");
          break;
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [filteredInvoices, sortField, sortDirection]);

  // When the sorted list changes, ensure we always have a valid selection
  useEffect(() => {
    if (sortedInvoices.length === 0) {
      setSelectedInvoiceId(null);
    } else if (!selectedInvoiceId || !sortedInvoices.some((inv) => inv.id === selectedInvoiceId)) {
      setSelectedInvoiceId(sortedInvoices[0].id);
    }
  }, [sortedInvoices, selectedInvoiceId]);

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

  const hasActiveFilters =
    skuSearch.trim() !== "" ||
    supplierFilter !== "all" ||
    dateFrom ||
    dateTo ||
    amountMin ||
    amountMax;

  const clearAllFilters = () => {
    setSkuSearch("");
    setSupplierFilter("all");
    setDateFrom("");
    setDateTo("");
    setAmountMin("");
    setAmountMax("");
    setStatusFilter("all");
    // Clear localStorage as well
    if (typeof window !== "undefined") {
      localStorage.removeItem("invoices-filters");
    }
  };

  const handleMarkIncorrect = async (invoiceId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm("Mark this invoice as incorrect? It will be moved to the incorrect invoices list for review.")) {
      return;
    }
    setMarkingIncorrect(invoiceId);
    try {
      await markInvoiceIncorrect(invoiceId);
      // Refresh the list
      setInvoices((prev) => prev.filter((inv) => inv.id !== invoiceId));
    } catch (err: any) {
      alert(`Failed to mark invoice as incorrect: ${err.message}`);
    } finally {
      setMarkingIncorrect(null);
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
          <div className="flex items-center justify-between mb-4">
            <div>
              <h1 className="text-4xl font-bold gradient-text mb-2">Invoices</h1>
              <p className="text-text-secondary">
                View and manage all invoices in the system
              </p>
            </div>
            <Link
              href="/invoices/incorrect"
              className="px-4 py-2 bg-surface border border-border rounded-lg hover:bg-surface-elevated transition-colors flex items-center gap-2 text-sm"
            >
              <XCircle className="w-4 h-4 text-red-600" />
              Incorrect Invoices
            </Link>
          </div>
        </div>

        {/* Filters */}
        <div className="mb-6 space-y-4 animate-fade-in">
          {/* Row 1: SKU search + Status + Supplier */}
          <div className="flex flex-col sm:flex-row gap-4 flex-wrap">
            <div className="relative min-w-[200px]">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-text-tertiary pointer-events-none" />
              <input
                type="text"
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
                placeholder="Search by SKU (e.g. 054-0082-13)"
                className="w-full pl-10 pr-4 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm placeholder:text-text-tertiary"
                title="Find all invoices that contain this SKU"
              />
            </div>
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-text-tertiary" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="pl-10 pr-8 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent appearance-none cursor-pointer"
              >
                <option value="all">All statuses</option>
                <option value="received">Received</option>
                <option value="parsed">Parsed</option>
                <option value="validated">Validated</option>
                <option value="needs_review">Needs Review</option>
                <option value="approved">Approved</option>
                <option value="closed">Closed</option>
              </select>
            </div>

            <div className="relative">
              <select
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="pl-4 pr-8 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent appearance-none cursor-pointer min-w-[200px]"
              >
                <option value="all">All suppliers</option>
                {supplierList.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Row 2: Date range + Amount range */}
          <div className="flex flex-col sm:flex-row gap-4 items-end">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-text-tertiary flex-shrink-0" />
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-3 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm"
                  placeholder="From"
                  title="Invoice date from"
                />
                <span className="text-text-tertiary text-sm">to</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-3 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm"
                  placeholder="To"
                  title="Invoice date to"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-text-tertiary flex-shrink-0" />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={amountMin}
                  onChange={(e) => setAmountMin(e.target.value)}
                  className="w-28 px-3 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm"
                  placeholder="Min"
                  min="0"
                  step="0.01"
                  title="Minimum invoice amount"
                />
                <span className="text-text-tertiary text-sm">to</span>
                <input
                  type="number"
                  value={amountMax}
                  onChange={(e) => setAmountMax(e.target.value)}
                  className="w-28 px-3 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm"
                  placeholder="Max"
                  min="0"
                  step="0.01"
                  title="Maximum invoice amount"
                />
              </div>
            </div>

            {hasActiveFilters && (
              <button
                onClick={clearAllFilters}
                className="flex items-center gap-1.5 px-3 py-2 text-sm text-text-secondary hover:text-text-primary bg-surface border border-border rounded-lg hover:bg-surface-elevated transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Clear filters
              </button>
            )}
          </div>

          {/* Active filter count / SKU hint */}
          {hasActiveFilters && (
            <div className="text-sm text-text-tertiary">
              {skuSearch.trim() ? (
                <>
                  Invoices containing SKU <span className="font-medium text-text-secondary">{skuSearch.trim()}</span>
                  {" · "}
                  {sortedInvoices.length} result{sortedInvoices.length !== 1 ? "s" : ""}
                </>
              ) : (
                <>Showing {sortedInvoices.length} of {invoices.length} invoices</>
              )}
            </div>
          )}
        </div>

        {loading ? (
          <div className="mt-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)] gap-6 items-stretch">
            <div className="bg-surface rounded-xl border border-border overflow-hidden flex flex-col">
              <div className="grid grid-cols-12 gap-2 px-6 py-3 bg-surface-elevated">
                <div className="col-span-3 h-4 shimmer rounded" />
                <div className="col-span-2 h-4 shimmer rounded" />
                <div className="col-span-2 h-4 shimmer rounded" />
                <div className="col-span-2 h-4 shimmer rounded" />
                <div className="col-span-2 h-4 shimmer rounded" />
              </div>
              <div className="flex-1 border-t border-border p-4 space-y-2">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="h-14 w-full shimmer rounded" />
                ))}
              </div>
            </div>
            <div className="hidden lg:block min-h-[420px]">
              <DetailPaneSkeleton />
            </div>
          </div>
        ) : sortedInvoices.length === 0 ? (
          <div className="text-center py-12 bg-surface rounded-xl border border-border">
            <FileText className="w-16 h-16 text-text-muted mx-auto mb-4" />
            <p className="text-text-secondary text-lg">
              {hasActiveFilters ? "No invoices match the current filters" : "No invoices found"}
            </p>
            {hasActiveFilters && (
              <button
                onClick={clearAllFilters}
                className="mt-4 text-primary hover:underline text-sm"
              >
                Clear all filters
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)] gap-6 items-stretch">
            {/* Left: invoice list */}
            <div className="bg-surface rounded-xl border border-border overflow-hidden flex flex-col">
              {/* Sortable table header */}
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
                <button
                  onClick={() => handleSort("status")}
                  className="col-span-2 flex items-center gap-1 hover:text-text-primary transition-colors text-left"
                >
                  Status <SortIcon field="status" />
                </button>
                <div className="col-span-1" />
              </div>

              <div className="flex-1 overflow-auto border-t border-border">
                {sortedInvoices.map((invoice, index) => {
                  const statusInfo = statusConfig[invoice.status] || statusConfig.received;
                  const StatusIcon = statusInfo.icon;

                  const isUnknownSupplier = invoice.supplier_name == null;
                  const isMarking = markingIncorrect === invoice.id;
                  const isSelected = selectedInvoiceId === invoice.id;

                  return (
                    <button
                      key={invoice.id}
                      type="button"
                      onClick={() => setSelectedInvoiceId(invoice.id)}
                      className={cn(
                        "w-full text-left grid grid-cols-12 gap-2 px-6 py-4 bg-surface border-b border-border hover:bg-surface-elevated transition-colors animate-fade-in items-center group focus:outline-none",
                        invoice.status === "needs_review" &&
                          "bg-orange-50/40 hover:bg-orange-50/70",
                        isSelected && "ring-1 ring-primary/60 bg-surface-elevated"
                      )}
                      style={{ animationDelay: `${index * 0.03}s` }}
                    >
                      <div className="col-span-11 grid grid-cols-11 gap-2">
                        <div className="col-span-3 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-text-primary truncate">
                              {invoice.supplier_name || UNKNOWN_SUPPLIER}
                            </span>
                            {isUnknownSupplier && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 border border-amber-200">
                                Unknown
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
                        <div className="col-span-2">
                          <span
                            className={cn(
                              "px-2.5 py-1 rounded-full text-xs font-medium border inline-flex items-center gap-1 whitespace-nowrap",
                              statusInfo.color
                            )}
                          >
                            <StatusIcon className="w-3 h-3" />
                            {statusInfo.label}
                          </span>
                        </div>
                      </div>
                      <div className="col-span-1 flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => handleMarkIncorrect(invoice.id, e)}
                          disabled={isMarking}
                          className={cn(
                            "p-1.5 rounded hover:bg-red-50 text-red-600 transition-colors",
                            isMarking && "opacity-50 cursor-not-allowed"
                          )}
                          title="Mark as incorrect (move to incorrect invoices list)"
                        >
                          {isMarking ? (
                            <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                          ) : (
                            <XCircle className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Pagination controls — hidden when SKU search is active */}
              {!skuSearchDebounced.trim() && (
                <div className="px-6 py-3 border-t border-border flex items-center justify-between gap-3 flex-wrap bg-surface-elevated">
                  <p className="text-xs text-text-secondary">
                    Page <span className="font-semibold text-text-primary">{currentPage}</span>
                    {" · "}
                    {sortedInvoices.length} on this page
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage === 1 || loading}
                      className={cn(
                        "px-3 py-1.5 bg-surface border border-border rounded text-xs font-medium hover:bg-surface-elevated transition-colors",
                        (currentPage === 1 || loading) && "opacity-50 cursor-not-allowed"
                      )}
                    >
                      ← Prev
                    </button>
                    <button
                      onClick={() => setCurrentPage((p) => p + 1)}
                      disabled={!hasNextPage || loading}
                      className={cn(
                        "px-3 py-1.5 bg-surface border border-border rounded text-xs font-medium hover:bg-surface-elevated transition-colors",
                        (!hasNextPage || loading) && "opacity-50 cursor-not-allowed"
                      )}
                    >
                      Next →
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right: invoice detail pane (hidden on very small screens) */}
            <div className="hidden lg:block min-h-[420px]">
              <InvoiceDetailPane
                invoiceId={selectedInvoiceId}
                onInvoiceApproved={() => setListRefreshKey((k) => k + 1)}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

