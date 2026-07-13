"""
Invoice status model and transition rules.
Statuses: draft, needs_review, pending_vendor_feedback, disputed, resolved, approved, archived.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional
from uuid import UUID
from datetime import datetime

from backend.core.logging import logger
from backend.db import db
from backend.services.audit_service import log as audit_log

ALL_STATUSES = frozenset({
    "draft",
    "needs_review",
    "pending_vendor_feedback",
    "disputed",
    "resolved",
    "approved",
    "archived",
})

# Allowed transitions: from_status -> set(of to_status)
TRANSITIONS: Dict[str, frozenset] = {
    "draft": frozenset({"needs_review"}),
    "needs_review": frozenset({"pending_vendor_feedback", "approved"}),
    "pending_vendor_feedback": frozenset({"disputed"}),
    "disputed": frozenset({"resolved"}),
    "resolved": frozenset({"approved"}),
    "approved": frozenset({"needs_review"}),  # e.g. price revalidation revoke
    "archived": frozenset(),
}

# When changing to these statuses, require a note
REQUIRED_NOTE_FOR_STATUS = {
    "pending_vendor_feedback",  # mandatory note: what was sent to vendor
    "resolved",                 # resolution_type + optional note
}


def can_transition(from_status: str, to_status: str) -> bool:
    if from_status not in TRANSITIONS:
        return False
    return to_status in TRANSITIONS.get(from_status, frozenset())


def transition(
    invoice_id: UUID,
    new_status: str,
    *,
    performed_by: Optional[str] = None,
    note: Optional[str] = None,
    pending_vendor_feedback_note: Optional[str] = None,
    dispute_credit_note_ref: Optional[str] = None,
    dispute_corrected_invoice_ref: Optional[str] = None,
    resolution_type: Optional[str] = None,
    resolution_note: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Change invoice status with validation. Logs audit and stores vendor/dispute/resolution fields.
    resolution_type must be one of: credit_note_received, corrected_invoice_received, price_record_updated, admin_override.
    """
    row = db.get_table("invoices").select("status, approved_at, approved_by").eq("id", str(invoice_id)).limit(1).execute()
    if not row.data:
        raise ValueError(f"Invoice {invoice_id} not found")
    current = row.data[0]
    from_status = (current.get("status") or "").strip() or "draft"
    if from_status not in ALL_STATUSES:
        from_status = "needs_review"  # legacy: treat unknown as needs_review
    if not can_transition(from_status, new_status):
        raise ValueError(f"Invalid transition from '{from_status}' to '{new_status}'")

    if new_status == "pending_vendor_feedback" and not (pending_vendor_feedback_note or note):
        raise ValueError("Mandatory note required when changing to Pending Vendor Feedback (describe what was sent)")
    if new_status == "resolved":
        allowed = {"credit_note_received", "corrected_invoice_received", "price_record_updated", "admin_override"}
        if not resolution_type or resolution_type not in allowed:
            raise ValueError("resolution_type required when resolving: one of " + ", ".join(allowed))

    now = datetime.utcnow().isoformat() + "Z"
    update_payload: Dict[str, Any] = {
        "status": new_status,
        "updated_at": now,
        # note: "status_note" column does not exist in DB — stored in audit log only
    }
    if new_status == "pending_vendor_feedback":
        update_payload["pending_vendor_feedback_note"] = pending_vendor_feedback_note or note
        # note: "pending_vendor_feedback_at" / "pending_vendor_feedback_by" columns do not exist in DB
    if new_status == "disputed":
        if dispute_credit_note_ref is not None:
            update_payload["dispute_credit_note_ref"] = dispute_credit_note_ref
        if dispute_corrected_invoice_ref is not None:
            update_payload["dispute_corrected_invoice_ref"] = dispute_corrected_invoice_ref
    if new_status == "resolved":
        update_payload["resolution_type"] = resolution_type
        update_payload["resolution_note"] = resolution_note
    if new_status == "needs_review" and from_status == "approved":
        update_payload["approved_at"] = None
        update_payload["approved_by"] = None

    db.get_table("invoices").update(update_payload).eq("id", str(invoice_id)).execute()
    audit_log(
        "invoice",
        invoice_id,
        "invoice.status_changed",
        before_json={"status": from_status},
        after_json={"status": new_status, **{k: v for k, v in update_payload.items() if k not in ("updated_at",)}},
        performed_by=performed_by,
        note=note,
    )
    logger.info("Invoice %s status %s -> %s", invoice_id, from_status, new_status)
    return {"invoice_id": str(invoice_id), "status": new_status, "previous_status": from_status}
