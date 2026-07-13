"""
Revalidation engine: when a price record is edited, replaced, or backdated,
revalidate all affected invoice lines (SKU + invoice_date in affected interval)
and revoke approval if the invoice now fails validation.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Dict, List, Optional, Set
from uuid import UUID

from backend.core.logging import logger
from backend.db import db
from backend.services.audit_service import log as audit_log


def _parse_invoice_date(inv: Dict[str, Any]) -> Optional[date]:
    v = inv.get("invoice_date")
    if not v:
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


def get_affected_invoice_ids(
    sku: str,
    interval_start: date,
    interval_end: Optional[date],
    supplier_name: Optional[str] = None,
) -> List[UUID]:
    """
    Find invoice IDs that have at least one line with this SKU and invoice_date in [interval_start, interval_end).
    interval_end None means open-ended (any invoice_date >= interval_start).
    """
    # Get all invoice lines with this SKU
    lines_tbl = db.get_table("invoice_lines")
    lines_result = lines_tbl.select("id, invoice_id").eq("sku", sku).execute()
    lines = lines_result.data or []
    if not lines:
        return []
    invoice_ids = list({str(l["invoice_id"]) for l in lines})
    # Load invoices to filter by invoice_date
    inv_tbl = db.get_table("invoices")
    inv_result = inv_tbl.select("id, invoice_date, supplier_name").in_("id", invoice_ids).execute()
    invoices = {str(r["id"]): r for r in (inv_result.data or [])}
    if supplier_name:
        invoices = {iid: inv for iid, inv in invoices.items() if (inv.get("supplier_name") or "").strip() == (supplier_name or "").strip()}
    affected: List[UUID] = []
    for iid, inv in invoices.items():
        inv_date = _parse_invoice_date(inv)
        if inv_date is None:
            continue
        if interval_end is None:
            if inv_date < interval_start:
                continue
        else:
            if inv_date < interval_start or inv_date >= interval_end:
                continue
        affected.append(UUID(iid))
    return affected


async def revalidate_affected_invoices(
    sku: str,
    interval_start: date,
    interval_end: Optional[date],
    supplier_name: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Revalidate every affected invoice. If an invoice was Approved and now fails (needs_review),
    revoke approval and log. Returns summary counts.
    """
    # Local import to avoid circular dependency at module load time:
    # validation_service imports on_price_record_changed from this module.
    from backend.services.validation_service import validation_service

    affected = get_affected_invoice_ids(sku, interval_start, interval_end, supplier_name)
    revoked = 0
    validated_ok = 0
    now_needs_review = 0
    for invoice_id in affected:
        inv_tbl = db.get_table("invoices")
        inv_row = inv_tbl.select("status, approved_at, approved_by").eq("id", str(invoice_id)).limit(1).execute()
        if not inv_row.data:
            continue
        inv = inv_row.data[0]
        was_approved = (inv.get("status") or "").strip() == "approved"
        validation_service._revalidation_depth += 1
        try:
            result = await validation_service.validate_invoice(invoice_id)
        finally:
            validation_service._revalidation_depth -= 1
        new_status = result.get("status") or "needs_review"
        if new_status == "validated":
            validated_ok += 1
        else:
            now_needs_review += 1
        if was_approved and new_status != "validated":
            # Revoke approval
            inv_tbl.update({
                "status": "needs_review",
                "approved_at": None,
                "approved_by": None,
                "updated_at": datetime.utcnow().isoformat(),
            }).eq("id", str(invoice_id)).execute()
            revoked += 1
            audit_log(
                "invoice",
                invoice_id,
                "invoice.unapproved",
                after_json={
                    "reason": "price_revalidation_mismatch",
                    "sku": sku,
                    "interval_start": interval_start.isoformat(),
                    "interval_end": interval_end.isoformat() if interval_end else None,
                },
                note="Approval revoked after price record change; validation now fails.",
            )
            logger.info("Revoked approval for invoice %s after revalidation (SKU %s)", invoice_id, sku)
    return {
        "affected_invoice_count": len(affected),
        "revoked_approval_count": revoked,
        "validated_ok_count": validated_ok,
        "now_needs_review_count": now_needs_review,
    }


async def on_price_record_changed(
    sku: str,
    valid_from: date,
    valid_to: Optional[date],
    supplier_name: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Call after a price record is created, updated, or its validity changed.
    Runs revalidation for all affected invoices and revokes approval where needed.
    """
    return await revalidate_affected_invoices(sku, valid_from, valid_to, supplier_name)
