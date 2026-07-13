"""
Mismatch Resolution Service
Handles price acceptance (new buying_price_record, non-overlap, revalidation)
and disputes using invoice status transitions and audit logging.
"""
from __future__ import annotations

from typing import Dict, Any, Optional, List, Union
from uuid import UUID, uuid4
from datetime import datetime, date

from backend.core.logging import logger
from backend.db import db
from backend.services.audit_service import log as audit_log
from backend.services.price_record_service import prepare_price_record_insert, find_capped_valid_to
from backend.services.revalidation_service import on_price_record_changed
from backend.services.invoice_status_service import transition as status_transition


class MismatchResolutionService:
    """Service for resolving invoice mismatches and price updates using buying_price_records."""

    async def accept_price(
        self,
        invoice_line_id: UUID,
        new_price: float,
        reason: str,
        valid_from: datetime,
        user_id: Optional[Union[UUID, str]] = None,
    ) -> Dict[str, Any]:
        """
        Accept new price for an invoice line: create buying_price_record (SKU + supplier from invoice),
        close previous open-ended record, revalidate invoice. Uses effective_unit_price for validation.
        """
        invoice_lines_table = db.get_table("invoice_lines")
        line_result = (
            invoice_lines_table.select("*, invoices(*)")
            .eq("id", str(invoice_line_id))
            .limit(1)
            .execute()
        )
        if not line_result.data:
            raise ValueError(f"Invoice line {invoice_line_id} not found")
        line_data = line_result.data[0]
        invoice_data = line_data.get("invoices") or {}
        if isinstance(invoice_data, list):
            invoice_data = invoice_data[0] if invoice_data else {}
        sku = line_data.get("sku")
        supplier_name = (invoice_data.get("supplier_name") or invoice_data.get("supplier") or "").strip()
        product_name = line_data.get("product_name")
        currency = (line_data.get("currency") or invoice_data.get("currency") or "USD").strip()
        if not sku:
            raise ValueError("Invoice line has no SKU; price acceptance requires SKU")
        valid_from_d = valid_from.date() if isinstance(valid_from, datetime) else valid_from
        # Cap valid_to at the earliest future record to avoid open-ended conflicts.
        valid_to_d = find_capped_valid_to(sku, valid_from_d, supplier_name or None)
        err = prepare_price_record_insert(sku, valid_from_d, valid_to_d, supplier_name or "Unknown")
        if err:
            raise ValueError(err)
        price_records_table = db.get_table("buying_price_records")
        new_record = {
            "id": str(uuid4()),
            "supplier_name": supplier_name or "Unknown",
            "sku": sku,
            "product_name": product_name,
            "currency": currency,
            "unit_price": round(float(new_price), 4),
            "list_unit_price": round(float(new_price), 4),
            "discount_percentage": 0,
            "effective_unit_price": round(float(new_price), 4),
            "status": "active",
            "valid_from": valid_from_d.isoformat(),
            "valid_to": valid_to_d.isoformat() if valid_to_d else None,
            "source": "accept_price",
            "note": reason,
        }
        price_records_table.insert(new_record).execute()
        record_id = new_record["id"]
        audit_log(
            "price_record",
            record_id,
            "price_record.created",
            after_json={
                "invoice_line_id": str(invoice_line_id),
                "new_price": new_price,
                "reason": reason,
                "valid_from": valid_from_d.isoformat(),
            },
            performed_by=str(user_id) if user_id else None,
            note=f"Accepted new price {new_price} for line {invoice_line_id}. {reason}",
        )
        invoice_id = UUID(line_data["invoice_id"])
        from backend.services.validation_service import validation_service
        await validation_service.validate_invoice(invoice_id)
        try:
            await on_price_record_changed(sku, valid_from_d, None, supplier_name or None)
        except Exception as e:
            logger.warning("Revalidation after accept_price failed: %s", e)
        logger.info("Accepted new price %s for SKU %s (record %s)", new_price, sku, record_id)
        return {
            "status": "accepted",
            "new_price": new_price,
            "buying_price_record_id": record_id,
            "valid_from": valid_from_d.isoformat(),
        }

    async def dispute_invoice(
        self,
        invoice_id: UUID,
        reason: str,
        line_ids: Optional[List[UUID]] = None,
        user_id: Optional[Union[UUID, str]] = None,
        credit_note_ref: Optional[str] = None,
        corrected_invoice_ref: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Set invoice status to disputed via status transition; update lines to no_match; log audit."""
        performed_by = str(user_id) if user_id else None
        result = status_transition(
            invoice_id,
            "disputed",
            performed_by=performed_by,
            note=reason,
            dispute_credit_note_ref=credit_note_ref,
            dispute_corrected_invoice_ref=corrected_invoice_ref,
        )
        if line_ids:
            for lid in line_ids:
                db.get_table("invoice_lines").update({"status": "no_match", "updated_at": datetime.utcnow().isoformat()}).eq(
                    "id", str(lid)
                ).execute()
        summary = await self._generate_dispute_summary(invoice_id, line_ids)
        audit_log(
            "invoice",
            invoice_id,
            "invoice.status_changed",
            after_json={"reason": reason, "dispute_summary": summary},
            performed_by=performed_by,
            note=reason,
        )
        return {
            "invoice_id": str(invoice_id),
            "status": "disputed",
            "dispute_summary": summary,
            "disputed_at": datetime.utcnow().isoformat(),
        }

    async def _generate_dispute_summary(
        self, invoice_id: UUID, line_ids: Optional[List[UUID]] = None
    ) -> str:
        invoice_lines_table = db.get_table("invoice_lines")
        q = invoice_lines_table.select("*").eq("invoice_id", str(invoice_id))
        if line_ids:
            q = q.in_("id", [str(lid) for lid in line_ids])
        result = q.execute()
        lines = result.data or []
        parts = [f"Dispute for invoice {invoice_id}", f"Affected lines: {len(lines)}"]
        for line in lines:
            parts.append(
                f"Line {line.get('sku')}: Unit Price={line.get('unit_price')}, "
                f"Quantity={line.get('quantity')}, Total={line.get('line_total')}"
            )
        return "\n".join(parts)


mismatch_resolution_service = MismatchResolutionService()
