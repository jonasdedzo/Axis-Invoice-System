"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import {
  fetchPriceRecords,
  approvePriceRecord,
  rejectPriceRecord,
  updatePriceRecord,
  type PriceRecordResponse,
} from "@/lib/api";
import {
  CheckCircle2,
  AlertCircle,
  XCircle,
  Package,
  Search,
  Filter,
  ChevronDown,
  Edit2,
  Save,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Download,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";

type PriceSortField =
  | "supplier_name"
  | "sku"
  | "product_name"
  | "list_unit_price"
  | "discount_percentage"
  | "effective_price"
  | "valid_from"
  | "valid_to"
  | "status"
  | "approved_by"
  | "approved_at"
  | "created_at";
type SortDirection = "asc" | "desc";

function getEffectivePrice(record: PriceRecordResponse): number {
  return record.effective_unit_price ?? record.unit_price ?? 0;
}

export default function PriceRecordsPage() {
  const { isAdmin } = useAuth();
  const [records, setRecords] = useState<PriceRecordResponse[]>([]);
  const [allRecords, setAllRecords] = useState<PriceRecordResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "need_review">("all");
  const [showStatusFilter, setShowStatusFilter] = useState(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState<string>("");
  const [updatingPriceId, setUpdatingPriceId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<PriceSortField>("created_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const PAGE_SIZE = 50;

  // Debounced search — avoids refetching on every keystroke
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchTerm(searchTerm.trim()), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // Reset to page 1 whenever filter or search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, debouncedSearchTerm]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const isSearching = debouncedSearchTerm !== "";
        // Search mode: load up to 2000 records and filter client-side
        // Paginated mode: fetch only the current page (+1 to detect "has more")
        const params: { skip: number; limit: number; status?: string } = isSearching
          ? { skip: 0, limit: 2000 }
          : { skip: (currentPage - 1) * PAGE_SIZE, limit: PAGE_SIZE + 1 };
        if (statusFilter !== "all") {
          params.status = statusFilter;
        }
        const data = await fetchPriceRecords(params);
        if (cancelled) return;

        if (isSearching) {
          setAllRecords(data);
          setHasNextPage(false);
        } else {
          const more = data.length > PAGE_SIZE;
          setAllRecords(more ? data.slice(0, PAGE_SIZE) : data);
          setHasNextPage(more);
        }
        setLoading(false);
      } catch (err: any) {
        if (!cancelled) {
          console.error("Error fetching price records:", err);
          setLoading(false);
        }
      }
    }
    load();
    return () => { cancelled = true; };
  }, [statusFilter, currentPage, debouncedSearchTerm]);

  const performSearch = useCallback(() => {
    let filtered = allRecords;
    if (statusFilter !== "all") {
      filtered = filtered.filter((record) => record.status === statusFilter);
    }
    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase();
      filtered = filtered.filter((record) => {
        const matchesSKU = record.sku?.toLowerCase().includes(searchLower);
        const matchesSupplier = record.supplier_name?.toLowerCase().includes(searchLower);
        const matchesProduct = record.product_name?.toLowerCase().includes(searchLower);
        return matchesSKU || matchesSupplier || matchesProduct;
      });
    }
    setRecords(filtered);
    setSelectedIds(new Set());
  }, [searchTerm, statusFilter, allRecords]);

  useEffect(() => {
    performSearch();
  }, [performSearch]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".status-filter-container")) {
        setShowStatusFilter(false);
      }
    };
    if (showStatusFilter) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showStatusFilter]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") performSearch();
  };

  const handlePriceSort = useCallback((field: PriceSortField) => {
    setSortField((prev) => {
      if (prev === field) {
        setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDirection("asc");
      return field;
    });
  }, []);

  const sortedRecords = useMemo(() => {
    const sorted = [...records];
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "supplier_name":
          cmp = (a.supplier_name || "").localeCompare(b.supplier_name || "");
          break;
        case "sku":
          cmp = (a.sku || "").localeCompare(b.sku || "");
          break;
        case "product_name":
          cmp = (a.product_name || "").localeCompare(b.product_name || "");
          break;
        case "list_unit_price":
          cmp = (a.list_unit_price ?? 0) - (b.list_unit_price ?? 0);
          break;
        case "discount_percentage":
          cmp = (a.discount_percentage ?? 0) - (b.discount_percentage ?? 0);
          break;
        case "effective_price":
          cmp = getEffectivePrice(a) - getEffectivePrice(b);
          break;
        case "valid_from":
          cmp = (a.valid_from || "").localeCompare(b.valid_from || "");
          break;
        case "valid_to":
          cmp = (a.valid_to || "").localeCompare(b.valid_to || "");
          break;
        case "status":
          cmp = (a.status || "").localeCompare(b.status || "");
          break;
        case "approved_by":
          cmp = (a.approved_by || "").localeCompare(b.approved_by || "");
          break;
        case "approved_at":
          cmp = (a.approved_at || "").localeCompare(b.approved_at || "");
          break;
        case "created_at":
          cmp = (a.created_at || "").localeCompare(b.created_at || "");
          break;
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [records, sortField, sortDirection]);

  const PriceSortIcon = ({ field }: { field: PriceSortField }) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 opacity-40" />;
    return sortDirection === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />;
  };

  const refreshRecord = (updated: PriceRecordResponse) => {
    const updater = (r: PriceRecordResponse) => (r.id === updated.id ? updated : r);
    setAllRecords((prev) => prev.map(updater));
    setRecords((prev) => prev.map(updater));
  };

  const reviewableIds = useMemo(
    () => new Set(sortedRecords.filter((r) => r.status === "need_review" && r.sku).map((r) => r.id)),
    [sortedRecords]
  );

  const visibleSelectedIds = useMemo(
    () => new Set([...selectedIds].filter((id) => reviewableIds.has(id))),
    [selectedIds, reviewableIds]
  );

  const allReviewableSelected = reviewableIds.size > 0 && [...reviewableIds].every((id) => selectedIds.has(id));
  const someReviewableSelected = reviewableIds.size > 0 && [...reviewableIds].some((id) => selectedIds.has(id));

  const handleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (allReviewableSelected) return new Set();
      return new Set([...prev, ...reviewableIds]);
    });
  }, [allReviewableSelected, reviewableIds]);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBulkApprove = async () => {
    const ids = [...visibleSelectedIds];
    if (ids.length === 0) return;
    if (!confirm(`Approve ${ids.length} price record${ids.length > 1 ? "s" : ""}?`)) return;
    setBulkProcessing(true);
    let successCount = 0;
    let failCount = 0;
    for (const id of ids) {
      try {
        const updated = await approvePriceRecord(id);
        refreshRecord(updated);
        successCount++;
      } catch (err: any) {
        console.error(`Error approving ${id}:`, err);
        failCount++;
      }
    }
    setSelectedIds(new Set());
    setBulkProcessing(false);
    if (failCount > 0) {
      alert(`Approved ${successCount} record${successCount !== 1 ? "s" : ""}, ${failCount} failed.`);
    }
  };

  const handleBulkReject = async () => {
    const ids = [...visibleSelectedIds];
    if (ids.length === 0) return;
    if (!confirm(`Reject ${ids.length} price record${ids.length > 1 ? "s" : ""}?`)) return;
    setBulkProcessing(true);
    let successCount = 0;
    let failCount = 0;
    for (const id of ids) {
      try {
        const updated = await rejectPriceRecord(id);
        refreshRecord(updated);
        successCount++;
      } catch (err: any) {
        console.error(`Error rejecting ${id}:`, err);
        failCount++;
      }
    }
    setSelectedIds(new Set());
    setBulkProcessing(false);
    if (failCount > 0) {
      alert(`Rejected ${successCount} record${successCount !== 1 ? "s" : ""}, ${failCount} failed.`);
    }
  };

  const handleApprove = async (record: PriceRecordResponse) => {
    if (!record.sku) {
      alert("Cannot approve: SKU is missing");
      return;
    }
    setActionId(record.id);
    try {
      const updated = await approvePriceRecord(record.id);
      refreshRecord(updated);
    } catch (err: any) {
      console.error("Error approving price record:", err);
      alert(`Failed to approve price record: ${err.message}`);
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (record: PriceRecordResponse) => {
    setActionId(record.id);
    try {
      const updated = await rejectPriceRecord(record.id);
      refreshRecord(updated);
    } catch (err: any) {
      console.error("Error rejecting price record:", err);
      alert(`Failed to reject price record: ${err.message}`);
    } finally {
      setActionId(null);
    }
  };

  const handleStartEditPrice = (record: PriceRecordResponse) => {
    setEditingPriceId(record.id);
    setEditingPriceValue(getEffectivePrice(record).toString());
  };

  const handleCancelEditPrice = () => {
    setEditingPriceId(null);
    setEditingPriceValue("");
  };

  const handleUpdatePrice = async (record: PriceRecordResponse) => {
    const newPrice = parseFloat(editingPriceValue);
    if (isNaN(newPrice) || newPrice < 0) {
      alert("Please enter a valid number (0 or greater)");
      return;
    }
    setUpdatingPriceId(record.id);
    try {
      const updated = await updatePriceRecord(record.id, {
        list_unit_price: newPrice,
        discount_percent: 0,
      });
      refreshRecord(updated);
      setEditingPriceId(null);
      setEditingPriceValue("");
    } catch (err: any) {
      console.error("Error updating price:", err);
      alert(`Failed to update price: ${err.message}`);
    } finally {
      setUpdatingPriceId(null);
    }
  };

  const formatDate = (dateString: string | null | undefined) => {
    if (!dateString) return "—";
    return new Date(dateString).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const formatCurrency = (amount: number, currency: string | null) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
    }).format(amount);
  };

  const handleDownloadCSV = useCallback(() => {
    const headers = [
      "Supplier", "SKU", "Product", "Currency", "List Price", "Discount %",
      "Effective Price", "Valid From", "Valid To", "Status", "Approved By",
      "Approved At", "Source", "Note", "Created At",
    ];
    const escapeCSV = (value: string) => {
      if (value.includes(",") || value.includes('"') || value.includes("\n")) {
        return `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    };
    const rows = sortedRecords.map((r) => [
      escapeCSV(r.supplier_name || ""),
      escapeCSV(r.sku || ""),
      escapeCSV(r.product_name || ""),
      escapeCSV(r.currency || ""),
      r.list_unit_price != null ? r.list_unit_price.toString() : "",
      r.discount_percentage != null ? r.discount_percentage.toString() : "",
      getEffectivePrice(r).toString(),
      r.valid_from || "",
      r.valid_to || "",
      r.status || "",
      escapeCSV(r.approved_by || ""),
      r.approved_at || "",
      escapeCSV(r.source || ""),
      escapeCSV(r.note || ""),
      r.created_at || "",
    ]);
    const csvContent = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const timestamp = new Date().toISOString().slice(0, 10);
    link.download = `price-records-${timestamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [sortedRecords]);

  const getStatusBadge = (status: string | null) => {
    switch (status) {
      case "active":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700 border border-green-200">
            <CheckCircle2 className="w-3 h-3" />
            Active
          </span>
        );
      case "need_review":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700 border border-yellow-200">
            <AlertCircle className="w-3 h-3" />
            Need Review
          </span>
        );
      case "inactive":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200">
            <XCircle className="w-3 h-3" />
            Inactive
          </span>
        );
      default:
        return null;
    }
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
          <h1 className="text-4xl font-bold gradient-text mb-2">Price Records</h1>
          <p className="text-text-secondary">
            Manage buying price records for automatic validation
          </p>
          <p className="mt-1 text-sm font-medium text-text-primary">
            Total: <span className="font-semibold">{allRecords.length.toLocaleString()}</span> price records
            {records.length !== allRecords.length && (
              <span className="text-text-secondary font-normal">
                {" "}
                (showing {sortedRecords.length.toLocaleString()} after filter)
              </span>
            )}
          </p>
        </div>

        {/* Search Bar */}
        <div className="mb-6 animate-fade-in">
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-text-tertiary cursor-pointer hover:text-text-secondary transition-colors"
              onClick={performSearch}
            />
            <input
              type="text"
              placeholder="Search by SKU, Supplier, or Product..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={handleKeyDown}
              className="w-full pl-10 pr-4 py-2 bg-surface border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
        </div>

        {/* Price Records Table */}
        <div className="bg-surface rounded-xl border border-border overflow-hidden">
          <div className="p-6 border-b border-border flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="text-2xl font-bold text-text-primary">Buying Price Records</h2>
              <p className="mt-0.5 text-sm text-text-secondary">
                {sortedRecords.length === allRecords.length ? (
                  <span><strong>{allRecords.length.toLocaleString()}</strong> records</span>
                ) : (
                  <span><strong>{sortedRecords.length.toLocaleString()}</strong> of <strong>{allRecords.length.toLocaleString()}</strong> records (filtered)</span>
                )}
              </p>
            </div>
            {isAdmin && (
              <button
                onClick={handleDownloadCSV}
                disabled={sortedRecords.length === 0}
                className={cn(
                  "flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-primary to-primary/80 text-white rounded-lg text-sm font-medium hover:shadow-lg transition-all duration-200",
                  sortedRecords.length === 0 && "opacity-50 cursor-not-allowed"
                )}
              >
                <Download className="w-4 h-4" />
                Download CSV
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-surface-elevated">
                <tr>
                  {isAdmin && (
                    <th className="px-3 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={allReviewableSelected}
                        ref={(el) => { if (el) el.indeterminate = someReviewableSelected && !allReviewableSelected; }}
                        onChange={handleSelectAll}
                        disabled={reviewableIds.size === 0 || bulkProcessing}
                        className="w-4 h-4 rounded border-border text-primary focus:ring-primary cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed accent-[var(--color-primary,#6366f1)]"
                        title={allReviewableSelected ? "Deselect all" : "Select all need-review records"}
                      />
                    </th>
                  )}
                  {(
                    [
                      ["supplier_name", "Supplier"],
                      ["sku", "SKU"],
                      ["product_name", "Product"],
                      ["list_unit_price", "List Price"],
                      ["discount_percentage", "Discount %"],
                      ["effective_price", "Effective Price"],
                      ["valid_from", "Valid From"],
                      ["valid_to", "Valid To"],
                    ] as [PriceSortField, string][]
                  ).map(([field, label]) => (
                    <th
                      key={field}
                      className="px-6 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider"
                    >
                      <button
                        onClick={() => handlePriceSort(field)}
                        className="flex items-center gap-1 hover:text-text-primary transition-colors"
                      >
                        {label} <PriceSortIcon field={field} />
                      </button>
                    </th>
                  ))}
                  <th className="px-6 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    <div className="flex items-center gap-2">
                      <span>Status</span>
                      <div className="relative status-filter-container">
                        <button
                          className="flex items-center gap-1 px-2 py-1 rounded hover:bg-surface-elevated transition-colors"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowStatusFilter(!showStatusFilter);
                          }}
                        >
                          <Filter className="w-3.5 h-3.5" />
                          <ChevronDown className={cn("w-3 h-3 transition-transform", showStatusFilter && "rotate-180")} />
                        </button>
                        {showStatusFilter && (
                          <div className="absolute left-0 top-full mt-1 w-40 bg-background border border-border rounded-lg shadow-xl z-50">
                            <div className="py-1 bg-background rounded-lg">
                              {(["all", "active", "need_review"] as const).map((val) => (
                                <button
                                  key={val}
                                  onClick={() => {
                                    setStatusFilter(val);
                                    setShowStatusFilter(false);
                                  }}
                                  className={cn(
                                    "w-full text-left px-4 py-2 text-sm hover:bg-surface-elevated",
                                    statusFilter === val && "bg-surface-elevated font-medium"
                                  )}
                                >
                                  {val === "all" ? "All" : val === "active" ? "Active" : "Need Review"}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    <button
                      onClick={() => handlePriceSort("approved_by")}
                      className="flex items-center gap-1 hover:text-text-primary transition-colors"
                    >
                      Approved By <PriceSortIcon field="approved_by" />
                    </button>
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    <button
                      onClick={() => handlePriceSort("approved_at")}
                      className="flex items-center gap-1 hover:text-text-primary transition-colors"
                    >
                      Approved At <PriceSortIcon field="approved_at" />
                    </button>
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-text-tertiary uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 13 : 12} className="px-6 py-12 text-center">
                      <Package className="w-12 h-12 text-text-muted mx-auto mb-4" />
                      <p className="text-text-secondary">
                        {searchTerm.trim() || statusFilter !== "all"
                          ? "No price records match your filters"
                          : "No price records found"}
                      </p>
                    </td>
                  </tr>
                ) : (
                  sortedRecords.map((record, index) => {
                    const isNeedReview = record.status === "need_review";
                    const isProcessing = actionId === record.id;

                    return (
                      <tr
                        key={record.id}
                        className={cn(
                          "hover:bg-surface-elevated transition-colors animate-fade-in",
                          isNeedReview && "bg-yellow-50/50",
                          selectedIds.has(record.id) && "bg-primary/5 ring-1 ring-inset ring-primary/20"
                        )}
                        style={{ animationDelay: `${index * 0.05}s` }}
                      >
                        {isAdmin && (
                          <td className="px-3 py-2 w-10">
                            {isNeedReview && record.sku ? (
                              <input
                                type="checkbox"
                                checked={selectedIds.has(record.id)}
                                onChange={() => handleToggleSelect(record.id)}
                                disabled={bulkProcessing}
                                className="w-4 h-4 rounded border-border text-primary focus:ring-primary cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed accent-[var(--color-primary,#6366f1)]"
                              />
                            ) : (
                              <span className="block w-4" />
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-primary">
                          {record.supplier_name}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {record.sku || "—"}
                        </td>
                        <td className="px-3 py-2 text-sm text-text-primary">
                          <div>
                            <div className="font-medium">{record.product_name || "—"}</div>
                            {record.note && (
                              <div className="text-text-tertiary text-xs mt-1">{record.note}</div>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {record.list_unit_price != null
                            ? formatCurrency(record.list_unit_price, record.currency)
                            : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {record.discount_percentage != null && record.discount_percentage > 0
                            ? `${record.discount_percentage}%`
                            : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm font-medium text-text-primary">
                          {isAdmin && editingPriceId === record.id ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editingPriceValue}
                                onChange={(e) => setEditingPriceValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleUpdatePrice(record);
                                  else if (e.key === "Escape") handleCancelEditPrice();
                                }}
                                className="w-24 px-2 py-1 bg-surface border border-border rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                autoFocus
                                disabled={updatingPriceId === record.id}
                              />
                              <span className="text-text-tertiary text-xs">{record.currency}</span>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => handleUpdatePrice(record)}
                                  disabled={updatingPriceId === record.id}
                                  className={cn(
                                    "p-1 rounded hover:bg-surface-elevated transition-colors",
                                    updatingPriceId === record.id && "opacity-50 cursor-not-allowed"
                                  )}
                                  title="Save"
                                >
                                  {updatingPriceId === record.id ? (
                                    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                                  ) : (
                                    <Save className="w-4 h-4 text-green-500" />
                                  )}
                                </button>
                                <button
                                  onClick={handleCancelEditPrice}
                                  disabled={updatingPriceId === record.id}
                                  className={cn(
                                    "p-1 rounded hover:bg-surface-elevated transition-colors",
                                    updatingPriceId === record.id && "opacity-50 cursor-not-allowed"
                                  )}
                                  title="Cancel"
                                >
                                  <X className="w-4 h-4 text-red-500" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 group">
                              <span>{formatCurrency(getEffectivePrice(record), record.currency)}</span>
                              {isAdmin && (
                                <button
                                  onClick={() => handleStartEditPrice(record)}
                                  className="opacity-50 group-hover:opacity-100 p-1 rounded-md border border-gray-700 hover:bg-surface-elevated transition-all"
                                  title="Edit effective price"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-text-tertiary hover:text-primary" />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {formatDate(record.valid_from)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {formatDate(record.valid_to)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{getStatusBadge(record.status)}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {record.approved_by || "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-sm text-text-secondary">
                          {formatDate(record.approved_at)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {isAdmin && record.status === "need_review" && (
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => handleApprove(record)}
                                disabled={isProcessing || bulkProcessing || !record.sku}
                                className={cn(
                                  "px-3 py-1.5 bg-gradient-to-r from-green-500 to-green-600 text-white rounded-lg text-xs font-medium hover:shadow-lg transition-all duration-200 flex items-center gap-1.5",
                                  (isProcessing || bulkProcessing || !record.sku) && "opacity-50 cursor-not-allowed"
                                )}
                              >
                                {isProcessing ? (
                                  <>
                                    <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                    ...
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    Approve
                                  </>
                                )}
                              </button>
                              <button
                                onClick={() => handleReject(record)}
                                disabled={isProcessing || bulkProcessing}
                                className={cn(
                                  "px-3 py-1.5 bg-gradient-to-r from-red-500 to-red-600 text-white rounded-lg text-xs font-medium hover:shadow-lg transition-all duration-200 flex items-center gap-1.5",
                                  (isProcessing || bulkProcessing) && "opacity-50 cursor-not-allowed"
                                )}
                              >
                                <ShieldX className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination controls — only shown when not searching */}
          {debouncedSearchTerm === "" && (
            <div className="p-4 border-t border-border flex items-center justify-between gap-3 flex-wrap">
              <p className="text-sm text-text-secondary">
                Page <span className="font-semibold text-text-primary">{currentPage}</span>
                {" · "}
                Showing <span className="font-semibold text-text-primary">{sortedRecords.length}</span> records
                {statusFilter !== "all" && <> · filtered to <span className="font-semibold text-text-primary">{statusFilter}</span></>}
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1 || loading}
                  className={cn(
                    "px-4 py-2 bg-surface border border-border rounded-lg text-sm font-medium hover:bg-surface-elevated transition-colors",
                    (currentPage === 1 || loading) && "opacity-50 cursor-not-allowed"
                  )}
                >
                  ← Previous
                </button>
                <button
                  onClick={() => setCurrentPage((p) => p + 1)}
                  disabled={!hasNextPage || loading}
                  className={cn(
                    "px-4 py-2 bg-surface border border-border rounded-lg text-sm font-medium hover:bg-surface-elevated transition-colors",
                    (!hasNextPage || loading) && "opacity-50 cursor-not-allowed"
                  )}
                >
                  Next →
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bulk action bar */}
        {isAdmin && visibleSelectedIds.size > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-in">
            <div className="flex items-center gap-3 px-5 py-3 bg-surface border border-border rounded-xl shadow-2xl backdrop-blur-sm">
              <span className="text-sm font-medium text-text-primary whitespace-nowrap">
                {visibleSelectedIds.size} selected
              </span>
              <div className="w-px h-6 bg-border" />
              <button
                onClick={handleBulkApprove}
                disabled={bulkProcessing}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-green-500 to-green-600 text-white rounded-lg text-sm font-medium hover:shadow-lg transition-all duration-200",
                  bulkProcessing && "opacity-50 cursor-not-allowed"
                )}
              >
                {bulkProcessing ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                Approve All
              </button>
              <button
                onClick={handleBulkReject}
                disabled={bulkProcessing}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-red-500 to-red-600 text-white rounded-lg text-sm font-medium hover:shadow-lg transition-all duration-200",
                  bulkProcessing && "opacity-50 cursor-not-allowed"
                )}
              >
                {bulkProcessing ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <ShieldX className="w-4 h-4" />
                )}
                Reject All
              </button>
              <div className="w-px h-6 bg-border" />
              <button
                onClick={() => setSelectedIds(new Set())}
                disabled={bulkProcessing}
                className="flex items-center gap-1 px-3 py-2 text-sm text-text-secondary hover:text-text-primary hover:bg-surface-elevated rounded-lg transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
