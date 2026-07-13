"""
Reconcile invoice lines against buying_price_records.

Loads ALL price records and ALL invoice lines, then for each line:
  1. SKU exists in price records → compare prices → match / mismatch
  2. SKU does NOT exist in price records → create new price record
  3. No SKU or no unit_price → unknown

After processing all lines for an invoice, recalculates the invoice status.

Usage:
  From project root (/home/invoice_processor):
      python -m backend.services.reconcile_invoice_lines

  Optional:
      --invoice-id ID     Process only one invoice
      --status STATUS     Process only invoices in this status (repeatable)
      --dry-run           Print what would change without writing
      --limit N           Process at most N invoices
"""

from __future__ import annotations

import argparse
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set
from uuid import uuid4

_current_file = Path(__file__).resolve()
_project_root = _current_file.parent.parent.parent
if str(_project_root) not in sys.path:
    sys.path.insert(0, str(_project_root))

from backend.core.logging import logger
from backend.db import db


PRICE_TOLERANCE = 0.01

FREIGHT_KEYWORDS = (
    "fragt", "freight", "shipping", "forsendelse", "levering", "delivery",
    "transport", "porto", "postage", "fracht", "versand", "expedition",
)


# ── helpers ────────────────────────────────────────────────────────────────

def _parse_date(value: Any) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).date()
        except Exception:
            return None
    return None


def _is_freight_line(line: Dict[str, Any]) -> bool:
    product = (line.get("product_name") or "").strip()
    desc = (line.get("description") or "").strip()
    combined = f"{product} {desc}".lower()
    return any(kw in combined for kw in FREIGHT_KEYWORDS)


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


# ── data loading ───────────────────────────────────────────────────────────

def _load_all_price_records() -> Dict[str, List[Dict[str, Any]]]:
    """Load every buying_price_record and index by SKU (lowercased).

    Returns dict: sku -> [records...]  (all statuses included).
    """
    tbl = db.get_table("buying_price_records")
    all_records: List[Dict[str, Any]] = []
    page_size = 1000
    offset = 0
    while True:
        batch = tbl.select("*").order("created_at", desc=True).range(offset, offset + page_size - 1).execute()
        rows = batch.data or []
        all_records.extend(rows)
        if len(rows) < page_size:
            break
        offset += page_size

    by_sku: Dict[str, List[Dict[str, Any]]] = {}
    for r in all_records:
        sku = (r.get("sku") or "").strip()
        if not sku:
            continue
        by_sku.setdefault(sku, []).append(r)
    return by_sku


def _load_invoices(
    invoice_id: Optional[str] = None,
    statuses: Optional[List[str]] = None,
    limit: Optional[int] = None,
) -> List[Dict[str, Any]]:
    tbl = db.get_table("invoices")
    q = tbl.select("*")
    if invoice_id:
        q = q.eq("id", invoice_id)
    elif statuses:
        q = q.in_("status", statuses)
    q = q.order("created_at", desc=True)
    if limit:
        q = q.limit(limit)
    return q.execute().data or []


def _load_invoice_lines(invoice_id: str) -> List[Dict[str, Any]]:
    tbl = db.get_table("invoice_lines")
    return tbl.select("*").eq("invoice_id", invoice_id).order("line_no").execute().data or []


# ── price record lookup ───────────────────────────────────────────────────

def _best_price_record(
    records: List[Dict[str, Any]],
    invoice_date: Optional[date],
) -> Optional[Dict[str, Any]]:
    """Pick the best price record for the given invoice date.

    Only records whose validity window [valid_from, valid_to) contains the
    invoice_date are considered. Past invoices must use the price that was
    valid on that date, not the current price.

    Priority among date-covering records:
      1. active over need_review
      2. most recent valid_from
    Returns None if the list is empty or no record covers invoice_date.
    """
    if not records:
        return None

    STATUS_RANK = {"active": 0, "need_review": 1}

    def _covers_date(rec: Dict[str, Any]) -> bool:
        if invoice_date is None:
            return True
        vf = _parse_date(rec.get("valid_from"))
        vt = _parse_date(rec.get("valid_to"))
        return (vf is None or vf <= invoice_date) and (vt is None or invoice_date < vt)

    usable = [r for r in records if r.get("status") in ("active", "need_review")]
    if not usable:
        usable = records

    # When invoice_date is set, only use records that cover that date
    if invoice_date is not None:
        covering = [r for r in usable if _covers_date(r)]
        if not covering:
            return None
        usable = covering

    usable.sort(
        key=lambda r: (
            STATUS_RANK.get(r.get("status", ""), 9),
            _parse_date(r.get("valid_from")) or date.min,
        ),
        reverse=False,
    )
    return usable[0]


def _is_open_ended_and_strictly_before_invoice(record: Dict[str, Any], invoice_date: Optional[date]) -> bool:
    """True if record has no valid_to and valid_from is strictly before invoice_date."""
    if invoice_date is None:
        return False
    if record.get("valid_to") is not None:
        return False
    vf = _parse_date(record.get("valid_from"))
    return vf is not None and vf < invoice_date


# ── price comparison ──────────────────────────────────────────────────────

def _compare_price(line: Dict[str, Any], price_record: Dict[str, Any]) -> str:
    expected = _safe_float(
        price_record.get("effective_unit_price") or price_record.get("unit_price")
    )
    actual = _safe_float(line.get("unit_price"))

    if actual is None or expected is None:
        return "unknown"

    if abs(actual - expected) < PRICE_TOLERANCE:
        return "match"

    record_discount = _safe_float(price_record.get("discount_percentage"))
    line_discount = _safe_float(line.get("discount"))

    if record_discount and record_discount > 0:
        if line_discount is None or abs(line_discount - record_discount) > 0.01:
            return "discount_mismatch"

    return "mismatch"


# ── price record creation ─────────────────────────────────────────────────

def _create_price_record(
    supplier_name: str,
    sku: str,
    product_name: Optional[str],
    currency: str,
    unit_price: float,
    invoice_date: Optional[date],
    discount_pct: float = 0,
) -> Dict[str, Any]:
    """Insert a new buying_price_record with valid_from = invoice_date.

    Closes any previous open-ended record for this SKU/supplier so its valid_to
    equals this invoice_date (exclusive end). Past invoices keep using the
    previous record; this one applies from invoice_date onward.
    """
    from backend.services.price_record_service import prepare_price_record_insert, find_capped_valid_to

    effective = float(unit_price)
    if discount_pct and discount_pct > 0:
        list_price = 0.0 if discount_pct >= 100.0 else effective / (1.0 - discount_pct / 100.0)
    else:
        list_price = effective
        discount_pct = 0

    valid_from_d = invoice_date or date.today()
    # Cap valid_to at the earliest future record so we never create an open-ended conflict.
    valid_to_d = find_capped_valid_to(sku, valid_from_d, supplier_name or None)
    err = prepare_price_record_insert(sku, valid_from_d, valid_to_d, supplier_name or "")
    if err:
        raise ValueError(err)

    record_id = str(uuid4())
    record = {
        "id": record_id,
        "supplier_name": supplier_name,
        "sku": sku,
        "product_name": product_name,
        "currency": currency,
        "unit_price": effective,
        "list_unit_price": round(list_price, 4),
        "discount_percentage": round(discount_pct, 2),
        "effective_unit_price": round(effective, 4),
        "status": "need_review",
        "valid_from": valid_from_d.isoformat(),
        "valid_to": valid_to_d.isoformat() if valid_to_d else None,
        "source": "reconciliation_script",
        "note": None,
    }
    tbl = db.get_table("buying_price_records")
    tbl.insert(record).execute()
    return record


# ── DB writes ─────────────────────────────────────────────────────────────

def _update_line_status(line_id: str, new_status: str) -> None:
    db.get_table("invoice_lines").update(
        {"status": new_status}
    ).eq("id", line_id).execute()


def _update_invoice_status(invoice_id: str, new_status: str) -> None:
    update: Dict[str, Any] = {"status": new_status}
    if new_status == "validated":
        update["validated_at"] = datetime.utcnow().isoformat()
    db.get_table("invoices").update(update).eq("id", invoice_id).execute()


def reconcile_single_invoice(invoice_id: str, dry_run: bool = False) -> Dict[str, Any]:
    """
    Reconcile all lines for a single invoice.

    This is a thin wrapper around `reconcile_invoice` so it can be called from
    the API without going through the CLI entrypoint. It will:
      * load all price records
      * load the specific invoice
      * run reconciliation for that invoice
    """
    invoices = _load_invoices(invoice_id=invoice_id, statuses=None, limit=1)
    if not invoices:
        raise ValueError(f"Invoice {invoice_id} not found")

    price_map = _load_all_price_records()
    created_skus: Set[str] = set()
    counts = reconcile_invoice(invoices[0], price_map, created_skus, dry_run=dry_run)
    return {
        "invoice_id": invoice_id,
        "counts": counts,
        "created_skus": list(created_skus),
    }


# ── main reconcile logic ──────────────────────────────────────────────────

def reconcile_invoice(
    invoice: Dict[str, Any],
    price_map: Dict[str, List[Dict[str, Any]]],
    created_skus: Set[str],
    dry_run: bool = False,
) -> Dict[str, int]:
    """Reconcile every line of one invoice.

    Args:
        invoice:     invoice row dict
        price_map:   SKU -> [price_record, ...] (mutable – new records are added)
        created_skus: set of SKUs already created in this run (prevents duplicates)
        dry_run:     if True, don't write to DB
    """
    invoice_id = invoice["id"]
    supplier_name = (invoice.get("supplier_name") or "").strip()
    invoice_date = _parse_date(invoice.get("invoice_date"))
    currency = (invoice.get("currency") or "").strip()

    lines = _load_invoice_lines(invoice_id)

    counts: Dict[str, int] = {
        "total": len(lines),
        "match": 0,
        "mismatch": 0,
        "discount_mismatch": 0,
        "created_price_record": 0,
        "unknown": 0,
        "freight": 0,
    }

    for line in lines:
        line_id = line["id"]
        sku = (line.get("sku") or "").strip()
        product_name = line.get("product_name")
        unit_price = _safe_float(line.get("unit_price"))
        line_currency = (line.get("currency") or currency or "").strip()
        old_status = (line.get("status") or "").strip()

        # ── freight: always match ──
        if _is_freight_line(line):
            if old_status != "match" and not dry_run:
                _update_line_status(line_id, "match")
            counts["match"] += 1
            counts["freight"] += 1
            continue

        # ── no SKU: unknown ──
        if not sku:
            if old_status != "unknown" and not dry_run:
                _update_line_status(line_id, "unknown")
            counts["unknown"] += 1
            continue

        # ── no unit price: unknown ──
        if unit_price is None:
            if old_status != "unknown" and not dry_run:
                _update_line_status(line_id, "unknown")
            counts["unknown"] += 1
            continue

        # ── look up price record by SKU ──
        existing_records = price_map.get(sku, [])
        best = _best_price_record(existing_records, invoice_date)

        if best:
            # ── price record exists → compare ──
            new_status = _compare_price(line, best)

            # If mismatch/discount_mismatch and the record is open-ended with valid_from < invoice_date,
            # treat as price change: create new price (valid_from = invoice_date) and show approve.
            if new_status in ("mismatch", "discount_mismatch") and supplier_name and line_currency and unit_price is not None:
                if _is_open_ended_and_strictly_before_invoice(best, invoice_date):
                    if not dry_run:
                        try:
                            new_record = _create_price_record(
                                supplier_name, sku, product_name,
                                line_currency, unit_price, invoice_date,
                                _safe_float(line.get("discount")) or 0.0,
                            )
                            price_map.setdefault(sku, []).append(new_record)
                            # Mark the previous open-ended record as closed in memory so later lines use the new one
                            valid_from_iso = (invoice_date or date.today()).isoformat()
                            for r in price_map.get(sku, []):
                                if (
                                    r.get("valid_to") is None
                                    and (r.get("supplier_name") or "").strip() == supplier_name
                                    and _parse_date(r.get("valid_from")) is not None
                                    and _parse_date(r.get("valid_from")) < (invoice_date or date.today())
                                ):
                                    r["valid_to"] = valid_from_iso
                                    break
                            _update_line_status(line_id, "created_price_record")
                        except ValueError:
                            # Overlap or other insert error: keep as mismatch
                            if old_status != new_status:
                                _update_line_status(line_id, new_status)
                            counts[new_status] = counts.get(new_status, 0) + 1
                            if old_status != new_status:
                                pr_price = _safe_float(best.get("effective_unit_price") or best.get("unit_price"))
                                print(
                                    f"    SKU {sku}: {old_status} → {new_status}"
                                    f"  (invoice={unit_price}, record={pr_price})"
                                )
                            continue
                    else:
                        print(
                            f"    SKU {sku}: would create new price from invoice (current record open-ended, valid_from < invoice date)"
                        )
                    counts["created_price_record"] = counts.get("created_price_record", 0) + 1
                    continue

            if old_status != new_status and not dry_run:
                _update_line_status(line_id, new_status)
            counts[new_status] = counts.get(new_status, 0) + 1

            if old_status != new_status:
                pr_price = _safe_float(best.get("effective_unit_price") or best.get("unit_price"))
                print(
                    f"    SKU {sku}: {old_status} → {new_status}"
                    f"  (invoice={unit_price}, record={pr_price})"
                )
        else:
            # ── no price record for this SKU → create one ──
            if sku in created_skus:
                # Already created for this SKU in an earlier line during this run;
                # re-read from price_map (it was added) and compare.
                just_created = price_map.get(sku, [])
                if just_created:
                    new_status = _compare_price(line, just_created[0])
                    if old_status != new_status and not dry_run:
                        _update_line_status(line_id, new_status)
                    counts[new_status] = counts.get(new_status, 0) + 1
                else:
                    if old_status != "unknown" and not dry_run:
                        _update_line_status(line_id, "unknown")
                    counts["unknown"] += 1
                continue

            if not supplier_name or not line_currency:
                if old_status != "unknown" and not dry_run:
                    _update_line_status(line_id, "unknown")
                counts["unknown"] += 1
                continue

            discount_pct = _safe_float(line.get("discount")) or 0.0

            print(
                f"    SKU {sku}: NO price record → creating "
                f"(price={unit_price} {line_currency}, supplier={supplier_name})"
            )

            if not dry_run:
                new_record = _create_price_record(
                    supplier_name, sku, product_name,
                    line_currency, unit_price, invoice_date,
                    discount_pct,
                )
                price_map.setdefault(sku, []).append(new_record)

            created_skus.add(sku)

            new_status = "created_price_record"
            if old_status != new_status and not dry_run:
                _update_line_status(line_id, new_status)
            counts["created_price_record"] += 1

    # ── recalculate invoice status ──
    bad = (
        counts["mismatch"]
        + counts["discount_mismatch"]
        + counts["created_price_record"]
        + counts["unknown"]
    )
    if counts["total"] == 0:
        overall = "needs_review"
    elif bad > 0:
        overall = "needs_review"
    else:
        overall = "validated"

    current_inv_status = (invoice.get("status") or "").strip()
    if current_inv_status not in ("approved", "disputed"):
        if not dry_run:
            _update_invoice_status(invoice_id, overall)

    return counts


# ── CLI ───────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Reconcile invoice lines vs buying_price_records"
    )
    parser.add_argument("--invoice-id", type=str, default=None,
                        help="Process single invoice by ID")
    parser.add_argument("--status", action="append", dest="statuses",
                        help="Invoice status filter (repeatable)")
    parser.add_argument("--dry-run", action="store_true",
                        help="Show what would change, don't write")
    parser.add_argument("--limit", type=int, default=None,
                        help="Max invoices to process")
    parser.add_argument("--all-statuses", action="store_true",
                        help="Process invoices in ANY status (except approved/disputed)")
    args = parser.parse_args()

    if args.all_statuses:
        statuses = None
    else:
        statuses = args.statuses or [
            "parsed", "needs_review", "validated",
        ]

    print("=" * 72)
    print("  Invoice Line ↔ Price Record Reconciliation")
    print("=" * 72)
    if args.dry_run:
        print("  *** DRY RUN — no changes will be written ***\n")
    if args.invoice_id:
        print(f"  Invoice: {args.invoice_id}")
    elif statuses:
        print(f"  Statuses: {', '.join(statuses)}")
    else:
        print("  Statuses: ALL (except approved/disputed)")
    if args.limit:
        print(f"  Limit:    {args.limit}")
    print()

    # ── 1. load all price records ──
    print("Loading price records...", end=" ", flush=True)
    price_map = _load_all_price_records()
    total_pr = sum(len(v) for v in price_map.values())
    print(f"{total_pr} records for {len(price_map)} unique SKUs.\n")

    # ── 2. load invoices ──
    invoices = _load_invoices(
        invoice_id=args.invoice_id,
        statuses=statuses if not args.invoice_id else None,
        limit=args.limit,
    )
    if not args.invoice_id and statuses is None:
        invoices = [
            inv for inv in invoices
            if inv.get("status") not in ("approved", "disputed")
        ]
    print(f"Found {len(invoices)} invoice(s) to process.\n")

    # ── 3. reconcile ──
    created_skus: Set[str] = set()
    totals = {
        "invoices": 0,
        "lines": 0,
        "match": 0,
        "mismatch": 0,
        "discount_mismatch": 0,
        "created_price_record": 0,
        "unknown": 0,
    }

    for inv in invoices:
        inv_id = inv["id"]
        supplier = inv.get("supplier_name") or "?"
        inv_status = inv.get("status") or "?"
        print(f"Invoice {inv_id}  supplier={supplier}  status={inv_status}")

        try:
            counts = reconcile_invoice(inv, price_map, created_skus, dry_run=args.dry_run)
        except Exception as e:
            logger.error("Failed to reconcile invoice %s: %s", inv_id, e)
            print(f"  *** ERROR: {e}\n")
            continue

        totals["invoices"] += 1
        totals["lines"] += counts["total"]
        for k in ("match", "mismatch", "discount_mismatch", "created_price_record", "unknown"):
            totals[k] += counts.get(k, 0)

        print(
            f"  {counts['total']} lines →  "
            f"match={counts['match']}  "
            f"mismatch={counts['mismatch']}  "
            f"discount_mismatch={counts['discount_mismatch']}  "
            f"created={counts['created_price_record']}  "
            f"unknown={counts['unknown']}"
        )
        print()

    # ── summary ──
    print("=" * 72)
    print("  SUMMARY")
    print("=" * 72)
    print(f"  Invoices processed:      {totals['invoices']}")
    print(f"  Lines processed:         {totals['lines']}")
    print(f"    Match:                 {totals['match']}")
    print(f"    Mismatch:              {totals['mismatch']}")
    print(f"    Discount mismatch:     {totals['discount_mismatch']}")
    print(f"    Created price record:  {totals['created_price_record']}")
    print(f"    Unknown:               {totals['unknown']}")
    print(f"  New SKUs in price recs:  {len(created_skus)}")
    if args.dry_run:
        print("\n  *** DRY RUN — nothing was written ***")
    print()


if __name__ == "__main__":
    main()
