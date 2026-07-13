"""
Unified audit logging for invoice processor.
Canonical schema: id, entity_type, entity_id, action, before_json, after_json, performed_by, performed_at, note.
All audit events should go through this service.
"""
from __future__ import annotations

from typing import Any, Dict, Optional
from uuid import UUID, uuid4
from datetime import datetime

from backend.core.logging import logger
from backend.db import db


def log(
    entity_type: str,
    entity_id: str | UUID,
    action: str,
    *,
    before_json: Optional[Dict[str, Any]] = None,
    after_json: Optional[Dict[str, Any]] = None,
    performed_by: Optional[str] = None,
    performed_at: Optional[datetime] = None,
    note: Optional[str] = None,
) -> None:
    """
    Write one audit log entry. Use canonical actions so reporting (e.g. approvals by Per) is clear.
    """
    entity_id_str = str(entity_id) if isinstance(entity_id, UUID) else entity_id
    ts = performed_at or datetime.utcnow()
    try:
        tbl = db.get_table("audit_log")
        row: Dict[str, Any] = {
            "id": str(uuid4()),
            "entity_type": entity_type,
            "entity_id": entity_id_str,
            "action": action,
            "performed_by": performed_by,
            "performed_at": ts.isoformat() if hasattr(ts, "isoformat") else ts,
            "note": note,
        }
        if before_json is not None:
            row["before_json"] = before_json
        if after_json is not None:
            row["after_json"] = after_json
        if after_json is not None and "details" not in row:
            row["details"] = after_json
        try:
            tbl.insert(row).execute()
        except Exception as insert_err:
            err_msg = str(insert_err)
            if "PGRST204" in err_msg or "schema cache" in err_msg:
                fallback_row = {k: v for k, v in row.items()
                                if k not in ("before_json", "after_json", "note")}
                db.get_table("audit_log").insert(fallback_row).execute()
                logger.warning(
                    "audit_log insert used fallback (missing columns). "
                    "Run the audit_log_unified_schema.sql migration and reload "
                    "PostgREST schema cache (NOTIFY pgrst, 'reload schema')."
                )
            else:
                raise
        logger.debug("Audit: %s %s %s", action, entity_type, entity_id_str)
    except Exception as e:
        logger.warning("Failed to write audit_log %s for %s %s: %s", action, entity_type, entity_id_str, e)


# Standard action names for reporting (e.g. filter approvals by Per)
ACTIONS = {
    "invoice_status_changed": "invoice.status_changed",
    "invoice_approved": "invoice.approved",
    "invoice_unapproved": "invoice.unapproved",
    "price_record_created": "price_record.created",
    "price_record_updated": "price_record.updated",
    "price_record_validity_changed": "price_record.validity_changed",
    "price_record_approved": "price_record.approved",
    "price_record_rejected": "price_record.rejected",
    "integration_push_attempt": "integration.push_attempt",
}
