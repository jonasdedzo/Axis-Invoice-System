"""
Invoice validation API endpoints
Handles invoice validation, price acceptance, and dispute resolution.
Write operations require Admin role.
"""
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from uuid import UUID
from backend.schemas.pydantic.validation import (
    ValidationResult,
    PriceAcceptanceRequest,
    DisputeRequest,
    DisputeResponse,
    RevalidateAffectedRequest,
)
from backend.services.validation_service import validation_service
from backend.services.mismatch_resolution import mismatch_resolution_service
from backend.core.auth import get_current_user, require_admin, CurrentUser
from backend.core.logging import logger

router = APIRouter()


@router.post("/invoice/{invoice_id}", response_model=ValidationResult)
async def validate_invoice(
    invoice_id: UUID,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Validate an invoice and all its lines
    
    Compares invoice line items against buying_price_records and supplier_sku_mappings.
    Flags any mismatches based on configured tolerance.
    
    Args:
        invoice_id: Invoice UUID to validate
    """
    try:
        result = await validation_service.validate_invoice(invoice_id, performed_by=current_user.user_id)
        result["validated_lines"] = result.get("match_count", 0)
        result["error_lines"] = (
            result.get("mismatch_count", 0)
            + result.get("discount_mismatch_count", 0)
            + result.get("created_price_record_count", 0)
            + result.get("no_match_count", 0)
        )
        result.setdefault("errors", [])
        return ValidationResult(**result)
        
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Error validating invoice: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/accept-price", response_model=dict)
async def accept_price(
    price_request: PriceAcceptanceRequest,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Accept a new price for an invoice line
    
    Creates a new buying_price_record and closes the old one.
    Revalidates the invoice after price acceptance.
    
    Args:
        price_request: Price acceptance request with invoice line ID, new price, and reason
    """
    try:
        result = await mismatch_resolution_service.accept_price(
            invoice_line_id=price_request.invoice_line_id,
            new_price=price_request.new_price,
            reason=price_request.reason,
            valid_from=price_request.valid_from,
            user_id=current_user.user_id,
        )
        return result
        
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Error accepting price: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/dispute", response_model=DisputeResponse)
async def dispute_invoice(
    dispute_request: DisputeRequest,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Dispute an invoice or specific invoice lines
    
    Marks the invoice as disputed and logs the dispute in audit_log.
    Can dispute the entire invoice or specific lines.
    
    Args:
        dispute_request: Dispute request with invoice ID, reason, and optional line IDs
    """
    try:
        result = await mismatch_resolution_service.dispute_invoice(
            invoice_id=dispute_request.invoice_id,
            reason=dispute_request.reason,
            line_ids=[UUID(lid) for lid in dispute_request.line_ids] if dispute_request.line_ids else None,
            user_id=current_user.user_id,
            credit_note_ref=dispute_request.credit_note_ref,
            corrected_invoice_ref=dispute_request.corrected_invoice_ref,
        )
        return DisputeResponse(**result)
        
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Error disputing invoice: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/invoice/{invoice_id}/validation-detail", response_model=dict)
async def get_validation_detail(
    invoice_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Get per-line validation context: invoice_date, and for each line
    matched_price_record (valid_from, valid_to, effective_unit_price), mismatch_reason.
    """
    try:
        result = await validation_service.get_validation_detail(invoice_id)
        return result
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error getting validation detail for %s: %s", invoice_id, e)
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/revalidate-affected", response_model=dict)
async def revalidate_affected_by_price_record(
    body: RevalidateAffectedRequest,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    After a price record is edited (admin correction), replaced, or backdated,
    call this to revalidate all affected invoices and revoke approval where validation now fails.
    """
    price_record_id = body.price_record_id
    try:
        from backend.db import db
        from backend.services.revalidation_service import on_price_record_changed
        from datetime import datetime as dt

        tbl = db.get_table("buying_price_records")
        row = tbl.select("id, sku, valid_from, valid_to, supplier_name").eq("id", str(price_record_id)).limit(1).execute()
        if not row.data:
            raise HTTPException(status_code=404, detail=f"Price record {price_record_id} not found")
        rec = row.data[0]
        sku = (rec.get("sku") or "").strip()
        if not sku:
            raise HTTPException(status_code=400, detail="Price record has no SKU; revalidation by SKU only")
        vf = rec.get("valid_from")
        vt = rec.get("valid_to")
        if isinstance(vf, str):
            try:
                vf = dt.fromisoformat(vf.replace("Z", "+00:00")).date()
            except Exception:
                vf = None
        if isinstance(vt, str):
            try:
                vt = dt.fromisoformat(vt.replace("Z", "+00:00")).date()
            except Exception:
                vt = None
        if vf is None:
            raise HTTPException(status_code=400, detail="Price record has no valid_from")
        supplier_name = (rec.get("supplier_name") or "").strip() or None
        result = await on_price_record_changed(sku, vf, vt, supplier_name)
        return result
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Error revalidating affected by price record %s: %s", price_record_id, e)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/invoice/{invoice_id}/status", response_model=dict)
async def get_validation_status(
    invoice_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Get validation status for an invoice
    
    Returns the current validation status and summary of validated/error lines.
    
    Args:
        invoice_id: Invoice UUID
    """
    try:
        from backend.db import db
        
        # Get invoice
        invoices_table = db.get_table("invoices")
        invoice_result = invoices_table.select("status").eq("id", str(invoice_id)).limit(1).execute()
        
        if not invoice_result.data:
            raise HTTPException(status_code=404, detail=f"Invoice {invoice_id} not found")
        
        # Get invoice lines with validation status
        invoice_lines_table = db.get_table("invoice_lines")
        lines_result = invoice_lines_table.select("status").eq("invoice_id", str(invoice_id)).execute()
        
        lines = lines_result.data
        match_count = sum(1 for line in lines if line.get("status") == "match")
        error_count = sum(
            1 for line in lines
            if line.get("status") in ["mismatch", "no_match", "created_price_record", "discount_mismatch", "unknown"]
        )
        
        return {
            "invoice_id": str(invoice_id),
            "status": invoice_result.data[0]["status"],
            "total_lines": len(lines),
            "match_count": match_count,
            "error_count": error_count
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting validation status: {e}")
        raise HTTPException(status_code=500, detail=str(e))

