"""
Price record lifecycle: non-overlapping validity per SKU (and supplier when applicable).
When inserting a new price record we close the previous open-ended record and reject overlaps.
"""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID, uuid4

from backend.core.logging import logger
from backend.db import db


def _parse_date(v: Any) -> Optional[date]:
    if v is None:
        return None
    if isinstance(v, date) and not isinstance(v, datetime):
        return v
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, str):
        try:
            return datetime.fromisoformat(v.replace("Z", "+00:00")).date()
        except Exception:
            return None
    return None


def _get_open_ended_and_overlaps(
    sku: str,
    valid_from: date,
    valid_to: Optional[date],
    supplier_name: Optional[str],
    exclude_id: Optional[str] = None,
) -> Tuple[List[Dict], List[Dict]]:
    """Return (open_ended_rows, overlapping_rows) for this SKU (and supplier if given)."""
    tbl = db.get_table("buying_price_records")
    q = tbl.select("*").eq("sku", sku)
    if supplier_name:
        q = q.eq("supplier_name", supplier_name)
    if exclude_id:
        q = q.neq("id", exclude_id)
    result = q.execute()
    rows = result.data or []
    open_ended = [r for r in rows if r.get("valid_to") is None]
    overlapping = []
    for r in rows:
        rf = _parse_date(r.get("valid_from"))
        rt = _parse_date(r.get("valid_to"))
        # Overlap: [valid_from, valid_to) intersects [rf, rt) where rt None means open-ended
        # New interval: [valid_from, valid_to or +inf)
        # Existing: [rf, rt or +inf)
        # Overlap if: valid_from < (rt or +inf) and (valid_to or +inf) > rf
        if valid_to is None:
            new_end = None  # open-ended
        else:
            new_end = valid_to
        if rf is None:
            existing_start = date.min
        else:
            existing_start = rf
        if rt is None:
            existing_end = None
        else:
            existing_end = rt
        # overlap: new_start < existing_end && (new_end or inf) > existing_start
        if existing_end is not None and valid_from >= existing_end:
            continue
        if new_end is not None and existing_start >= new_end:
            continue
        overlapping.append(r)
    return open_ended, overlapping


def close_previous_open_ended(
    sku: str,
    new_valid_from: date,
    supplier_name: Optional[str] = None,
    exclude_id: Optional[str] = None,
) -> int:
    """Set valid_to = new_valid_from on open-ended records for this SKU whose valid_from is before new_valid_from.
    Skips records where valid_from >= new_valid_from to avoid backwards/zero-duration ranges."""
    open_ended, _ = _get_open_ended_and_overlaps(sku, new_valid_from, None, supplier_name, exclude_id)
    if not open_ended:
        return 0
    updated = 0
    for row in open_ended:
        existing_vf = _parse_date(row.get("valid_from"))
        if existing_vf is not None and new_valid_from <= existing_vf:
            logger.warning(
                "close_previous_open_ended: skipping %s (SKU=%s) — new valid_from %s "
                "is not after existing valid_from %s; would produce backwards range",
                row["id"], sku, new_valid_from, existing_vf,
            )
            continue
        db.get_table("buying_price_records").update({
            "valid_to": new_valid_from.isoformat(),
            "updated_at": datetime.utcnow().isoformat(),
        }).eq("id", row["id"]).execute()
        updated += 1
        logger.info("Closed open-ended price record %s (SKU=%s) with valid_to=%s", row["id"], sku, new_valid_from)
    return updated


def find_capped_valid_to(
    sku: str,
    valid_from: date,
    supplier_name: Optional[str] = None,
    exclude_id: Optional[str] = None,
) -> Optional[date]:
    """Return the earliest valid_from of any existing record for this SKU that starts AFTER valid_from.

    Use this to cap a new price record's valid_to so it never produces an open-ended
    conflict with a future record.  Returns None when no future records exist (new
    record may be open-ended).
    """
    tbl = db.get_table("buying_price_records")
    q = tbl.select("id, valid_from").eq("sku", sku)
    if supplier_name:
        q = q.eq("supplier_name", supplier_name)
    if exclude_id:
        q = q.neq("id", exclude_id)
    result = q.execute()
    rows = result.data or []
    future_dates: List[date] = []
    for r in rows:
        vf = _parse_date(r.get("valid_from"))
        if vf and vf > valid_from:
            future_dates.append(vf)
    return min(future_dates) if future_dates else None


def check_no_overlap_and_single_open_ended(
    sku: str,
    valid_from: date,
    valid_to: Optional[date],
    supplier_name: Optional[str],
    exclude_id: Optional[str] = None,
) -> Optional[str]:
    """
    Ensure no overlapping validity and at most one open-ended record.
    Returns None if ok, or an error message.
    """
    open_ended, overlapping = _get_open_ended_and_overlaps(sku, valid_from, valid_to, supplier_name, exclude_id)
    if valid_to is None and open_ended:
        return f"Only one open-ended record allowed per SKU (and supplier). Existing open-ended record(s) for SKU {sku}."
    if overlapping:
        return f"Validity period overlaps existing record(s) for SKU {sku}. Non-overlapping validity required."
    return None


def check_sku_exists(
    sku: str,
    exclude_id: Optional[str] = None,
) -> Optional[str]:
    """
    Legacy helper kept for backward compatibility.

    Historically this enforced global SKU uniqueness across active/need_review
    records. That prevented storing a full price history per SKU, which we now
    support via validity periods.

    New behavior: only guard against multiple *open-ended active* records for
    the same SKU. Historical (inactive) records and time-bounded records are
    allowed.
    """
    if not sku:
        return None
    tbl = db.get_table("buying_price_records")
    q = (
        tbl.select("id, supplier_name, status, valid_to")
        .eq("sku", sku)
        .eq("status", "active")
        .is_("valid_to", None)
    )
    if exclude_id:
        q = q.neq("id", exclude_id)
    result = q.limit(1).execute()
    if result.data:
        row = result.data[0]
        return (
            f"SKU '{sku}' already has a price record "
            f"(supplier='{row.get('supplier_name')}', status='{row.get('status')}'). "
            f"SKU must be globally unique."
        )
    return None


def check_sku_supplier_conflict(
    sku: str,
    supplier_name: Optional[str],
    exclude_id: Optional[str] = None,
) -> Optional[str]:
    """Kept for backward compatibility. Now delegates to check_sku_exists."""
    return check_sku_exists(sku, exclude_id)


def prepare_price_record_insert(
    sku: str,
    valid_from: date,
    valid_to: Optional[date],
    supplier_name: Optional[str],
) -> Optional[str]:
    """
    Before inserting: close previous open-ended record (if any), then verify
    there is no overlapping validity window for this SKU (and supplier).

    This allows multiple historical price records per SKU while still
    guaranteeing:
      * at most one open-ended record
      * no overlapping [valid_from, valid_to) ranges.
    Returns None on success, error message on failure.
    """
    close_previous_open_ended(sku, valid_from, supplier_name, exclude_id=None)
    err = check_no_overlap_and_single_open_ended(sku, valid_from, valid_to, supplier_name, exclude_id=None)
    if err:
        return err
    return None


def prepare_price_record_update(
    record_id: str,
    sku: str,
    valid_from: date,
    valid_to: Optional[date],
    supplier_name: Optional[str],
) -> Optional[str]:
    """Before updating: verify no overlap with other records (excluding this one)."""
    return check_no_overlap_and_single_open_ended(sku, valid_from, valid_to, supplier_name, exclude_id=record_id)
