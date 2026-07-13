"""
Price records API: full CRUD with server-side auth enforcement, audit logging,
non-overlapping validity, and revalidation triggers.
"""
import io
import csv as csv_module
from datetime import date, datetime
from typing import Any, List, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.core.auth import get_current_user, require_admin, CurrentUser
from backend.core.logging import logger
from backend.db import db
from backend.services.audit_service import log as audit_log
from backend.services.price_record_service import (
    prepare_price_record_insert,
    prepare_price_record_update,
    check_sku_exists,
)
from backend.services.revalidation_service import on_price_record_changed

router = APIRouter()


# ---------------------------------------------------------------------------
# Helpers – user identity
# ---------------------------------------------------------------------------

def _safe_user_id(user_id: str) -> Optional[str]:
    """
    Return user_id only if it is a valid UUID string (for UUID-typed DB columns).
    AXIS-generated tokens use 'axis-user-N' which is not a UUID → return None.
    ICS-native tokens use a real UUID → return as-is.
    """
    try:
        UUID(str(user_id))
        return str(user_id)
    except (ValueError, AttributeError):
        return None


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class PriceRecordCreate(BaseModel):
    supplier_name: str = Field(..., description="Supplier name")
    sku: str = Field(..., description="SKU / product reference")
    product_name: Optional[str] = None
    currency: str = Field("DKK", description="Currency code")
    list_unit_price: float = Field(..., ge=0, description="List (catalog) unit price")
    discount_percent: float = Field(0, ge=0, le=100, description="Discount percentage")
    valid_from_date: date = Field(..., description="Validity start (inclusive)")
    valid_to_date: Optional[date] = Field(None, description="Validity end (exclusive, null=open-ended)")
    note: Optional[str] = None


class PriceRecordUpdate(BaseModel):
    list_unit_price: Optional[float] = Field(None, ge=0)
    discount_percent: Optional[float] = Field(None, ge=0, le=100)
    valid_from_date: Optional[date] = None
    valid_to_date: Optional[date] = Field(None)
    product_name: Optional[str] = None
    note: Optional[str] = None


class PriceRecordResponse(BaseModel):
    id: str
    supplier_name: Optional[str] = None
    sku: Optional[str] = None
    product_name: Optional[str] = None
    currency: Optional[str] = None
    unit_price: Optional[float] = None
    list_unit_price: Optional[float] = None
    discount_percentage: Optional[float] = None
    effective_unit_price: Optional[float] = None
    status: Optional[str] = None
    valid_from: Optional[str] = None
    valid_to: Optional[str] = None
    source: Optional[str] = None
    note: Optional[str] = None
    approved_by: Optional[str] = None
    approved_at: Optional[str] = None
    created_by: Optional[str] = None
    updated_by: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    class Config:
        from_attributes = True


class PriceRecordApprovalRequest(BaseModel):
    note: Optional[str] = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _compute_effective(list_price: float, discount_pct: float) -> float:
    if discount_pct >= 100.0:
        return 0.0
    return round(list_price * (1.0 - discount_pct / 100.0), 4)


def _fetch_record_or_404(record_id: str) -> dict:
    tbl = db.get_table("buying_price_records")
    result = tbl.select("*").eq("id", record_id).limit(1).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail=f"Price record {record_id} not found")
    return result.data[0]


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/export/csv")
async def export_price_records_csv(
    current_user: CurrentUser = Depends(require_admin),
):
    """Export price records as CSV (including cost prices). Admin only."""
    tbl = db.get_table("buying_price_records")
    result = tbl.select("*").order("created_at", desc=True).limit(10000).execute()
    rows = result.data or []
    output = io.StringIO()
    if not rows:
        writer = csv_module.writer(output)
        writer.writerow(
            ["id", "supplier_name", "sku", "product_name", "currency", "list_unit_price", "discount_percentage",
             "effective_unit_price", "valid_from", "valid_to", "status", "approved_by", "approved_at"]
        )
    else:
        writer = csv_module.DictWriter(output, fieldnames=rows[0].keys(), extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=price-records-export.csv"},
    )


MAX_PAGE_SIZE = 5000


@router.get("/", response_model=List[PriceRecordResponse])
async def list_price_records(
    sku: Optional[str] = None,
    supplier_name: Optional[str] = None,
    status: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(2000, ge=1, le=MAX_PAGE_SIZE),
    current_user: CurrentUser = Depends(get_current_user),
):
    """List price records with optional filters. Use skip/limit to paginate (max page size 5000)."""
    tbl = db.get_table("buying_price_records")
    q = tbl.select("*")
    if sku:
        q = q.eq("sku", sku)
    if supplier_name:
        q = q.eq("supplier_name", supplier_name)
    if status:
        q = q.eq("status", status)
    q = q.order("created_at", desc=True)
    result = q.range(skip, skip + limit - 1).execute()
    return [PriceRecordResponse(**r) for r in (result.data or [])]


@router.get("/history/{sku}", response_model=List[PriceRecordResponse])
async def get_price_history_for_sku(
    sku: str,
    supplier_name: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Full price history for a SKU: all records (active, need_review, inactive)
    sorted by valid_from descending. Shows validity, approval metadata, etc.
    """
    tbl = db.get_table("buying_price_records")
    q = tbl.select("*").eq("sku", sku)
    if supplier_name:
        q = q.eq("supplier_name", supplier_name)
    q = q.order("valid_from", desc=True)
    result = q.execute()
    return [PriceRecordResponse(**r) for r in (result.data or [])]


@router.get("/{record_id}", response_model=PriceRecordResponse)
async def get_price_record(
    record_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get a single price record by ID."""
    rec = _fetch_record_or_404(str(record_id))
    return PriceRecordResponse(**rec)


@router.post("/", response_model=PriceRecordResponse, status_code=201)
async def create_price_record(
    body: PriceRecordCreate,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Create a new price validity period. Automatically closes previous open-ended
    record for the same SKU/supplier. Rejects overlapping validity.
    Triggers revalidation of affected invoices.
    """
    effective = _compute_effective(body.list_unit_price, body.discount_percent)

    err = prepare_price_record_insert(
        body.sku, body.valid_from_date, body.valid_to_date, body.supplier_name
    )
    if err:
        raise HTTPException(status_code=400, detail=err)

    now = datetime.utcnow().isoformat() + "Z"
    record_id = str(uuid4())
    record = {
        "id": record_id,
        "supplier_name": body.supplier_name,
        "sku": body.sku,
        "product_name": body.product_name,
        "currency": body.currency,
        "unit_price": effective,
        "list_unit_price": round(body.list_unit_price, 4),
        "discount_percentage": round(body.discount_percent, 2),
        "effective_unit_price": effective,
        "status": "need_review",
        "valid_from": body.valid_from_date.isoformat(),
        "valid_to": body.valid_to_date.isoformat() if body.valid_to_date else None,
        "source": "admin_created",
        "note": body.note,
        "created_by": current_user.user_id,
        "updated_by": current_user.user_id,
        "created_at": now,
        "updated_at": now,
    }

    tbl = db.get_table("buying_price_records")
    result = tbl.insert(record).execute()

    audit_log(
        "price_record",
        record_id,
        "price_record.created",
        after_json=record,
        performed_by=current_user.user_id,
        note=body.note,
    )

    try:
        await on_price_record_changed(
            body.sku, body.valid_from_date, body.valid_to_date, body.supplier_name
        )
    except Exception as e:
        logger.warning("Revalidation after price record create failed: %s", e)

    return PriceRecordResponse(**result.data[0])


@router.patch("/{record_id}", response_model=PriceRecordResponse)
async def update_price_record(
    record_id: UUID,
    body: PriceRecordUpdate,
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Edit a price record (admin correction). Updates effective_unit_price,
    enforces non-overlapping validity, and triggers revalidation.
    """
    existing = _fetch_record_or_404(str(record_id))
    before_json = {k: v for k, v in existing.items()}

    updates: dict = {"updated_at": datetime.utcnow().isoformat() + "Z", "updated_by": current_user.user_id}

    list_price = body.list_unit_price if body.list_unit_price is not None else existing.get("list_unit_price")
    discount_pct = body.discount_percent if body.discount_percent is not None else existing.get("discount_percentage") or 0
    if body.list_unit_price is not None or body.discount_percent is not None:
        effective = _compute_effective(float(list_price or 0), float(discount_pct))
        updates["list_unit_price"] = round(float(list_price or 0), 4)
        updates["discount_percentage"] = round(float(discount_pct), 2)
        updates["effective_unit_price"] = effective
        updates["unit_price"] = effective

    valid_from = body.valid_from_date or (
        datetime.fromisoformat(existing["valid_from"].replace("Z", "+00:00")).date()
        if existing.get("valid_from") else date.today()
    )
    valid_to_raw = existing.get("valid_to")
    valid_to = body.valid_to_date if body.valid_to_date is not None else (
        datetime.fromisoformat(valid_to_raw.replace("Z", "+00:00")).date()
        if valid_to_raw else None
    )
    if body.valid_from_date is not None:
        updates["valid_from"] = body.valid_from_date.isoformat()
    if body.valid_to_date is not None:
        updates["valid_to"] = body.valid_to_date.isoformat()
    elif "valid_to_date" in (body.model_fields_set or set()):
        updates["valid_to"] = None

    sku = existing.get("sku") or ""
    supplier = existing.get("supplier_name") or ""
    if body.valid_from_date or body.valid_to_date is not None:
        err = prepare_price_record_update(str(record_id), sku, valid_from, valid_to, supplier)
        if err:
            raise HTTPException(status_code=400, detail=err)

    if body.product_name is not None:
        updates["product_name"] = body.product_name
    if body.note is not None:
        updates["note"] = body.note

    tbl = db.get_table("buying_price_records")
    tbl.update(updates).eq("id", str(record_id)).execute()
    result = db.get_table("buying_price_records").select("*").eq("id", str(record_id)).execute()

    audit_log(
        "price_record",
        str(record_id),
        "price_record.updated",
        before_json=before_json,
        after_json=updates,
        performed_by=current_user.user_id,
    )

    if sku:
        try:
            await on_price_record_changed(sku, valid_from, valid_to, supplier or None)
        except Exception as e:
            logger.warning("Revalidation after price record update failed: %s", e)

    return PriceRecordResponse(**result.data[0])


@router.post("/{record_id}/approve", response_model=PriceRecordResponse)
async def approve_price_record(
    record_id: UUID,
    body: PriceRecordApprovalRequest = PriceRecordApprovalRequest(),
    current_user: CurrentUser = Depends(require_admin),
):
    """
    Approve a price record: set status to active, record approved_by/approved_at.
    Closes previous open-ended records for the same SKU, triggers revalidation,
    and updates affected invoice lines.
    """
    existing = _fetch_record_or_404(str(record_id))
    if existing.get("status") == "active":
        return PriceRecordResponse(**existing)

    sku = (existing.get("sku") or "").strip()
    supplier = (existing.get("supplier_name") or "").strip()

    if not sku:
        raise HTTPException(status_code=400, detail="Cannot approve: SKU is missing")

    valid_from_raw = existing.get("valid_from")
    valid_from_d = date.today()
    if valid_from_raw:
        try:
            valid_from_d = datetime.fromisoformat(str(valid_from_raw).replace("Z", "+00:00")).date()
        except Exception:
            pass

    now = datetime.utcnow().isoformat() + "Z"

    # Load all other records for this SKU to determine timeline position
    all_others = db.get_table("buying_price_records").select("id, valid_from, valid_to, status").eq("sku", sku).neq("id", str(record_id)).execute()

    def _pd(v: Any) -> Optional[date]:
        if v is None:
            return None
        try:
            return datetime.fromisoformat(str(v).replace("Z", "+00:00")).date()
        except Exception:
            return None

    other_rows = all_others.data or []

    # Find the nearest future record (any status) to cap this record's valid_to
    future_rows = [r for r in other_rows if (_pd(r.get("valid_from")) or date.min) > valid_from_d]
    future_rows.sort(key=lambda r: _pd(r.get("valid_from")) or date.max)
    next_valid_from: Optional[date] = _pd(future_rows[0].get("valid_from")) if future_rows else None

    # Close older open-ended records of any status (valid_from <= this record's valid_from, valid_to is None).
    # This caps stale need_review open-ended records so they don't block future operations.
    for row in other_rows:
        row_vf = _pd(row.get("valid_from")) or date.min
        row_vt = _pd(row.get("valid_to"))
        if row_vt is None and row_vf <= valid_from_d:
            db.get_table("buying_price_records").update({
                "valid_to": valid_from_d.isoformat(),
                "updated_at": now,
            }).eq("id", row["id"]).execute()
            logger.info("Closed older open-ended price record %s (SKU=%s) with valid_to=%s", row["id"], sku, valid_from_d)

    safe_uid = _safe_user_id(current_user.user_id)
    update_payload = {
        "status": "active",
        "approved_at": now,
        "valid_from": valid_from_d.isoformat(),
        # Cap valid_to at the next record's valid_from so periods don't overlap
        "valid_to": next_valid_from.isoformat() if next_valid_from else None,
        "updated_at": now,
    }
    if safe_uid:
        update_payload["approved_by"] = safe_uid
        update_payload["updated_by"] = safe_uid
    db.get_table("buying_price_records").update(update_payload).eq("id", str(record_id)).execute()
    result = db.get_table("buying_price_records").select("*").eq("id", str(record_id)).execute()

    audit_log(
        "price_record",
        str(record_id),
        "price_record.approved",
        before_json={"status": existing.get("status")},
        after_json=update_payload,
        performed_by=current_user.user_id,  # stored as TEXT in audit_log
        note=body.note,
    )

    # Full revalidation: all invoices with this SKU, any date, any supplier.
    # This correctly recalculates line statuses (created_price_record → match where price matches)
    # and updates invoice overall status to 'validated' when all lines resolve.
    try:
        await on_price_record_changed(sku, date(2020, 1, 1), None, None)
    except Exception as e:
        logger.warning("Revalidation after price record approval failed: %s", e)

    return PriceRecordResponse(**result.data[0])


@router.post("/{record_id}/reject", response_model=PriceRecordResponse)
async def reject_price_record(
    record_id: UUID,
    body: PriceRecordApprovalRequest = PriceRecordApprovalRequest(),
    current_user: CurrentUser = Depends(require_admin),
):
    """Reject a price record: set status to inactive."""
    existing = _fetch_record_or_404(str(record_id))
    if existing.get("status") == "inactive":
        return PriceRecordResponse(**existing)

    now = datetime.utcnow().isoformat() + "Z"
    update_payload = {
        "status": "inactive",
        "updated_at": now,
        "updated_by": current_user.user_id,
    }
    db.get_table("buying_price_records").update(update_payload).eq("id", str(record_id)).execute()
    result = db.get_table("buying_price_records").select("*").eq("id", str(record_id)).execute()

    audit_log(
        "price_record",
        str(record_id),
        "price_record.rejected",
        before_json={"status": existing.get("status")},
        after_json=update_payload,
        performed_by=current_user.user_id,
        note=body.note,
    )

    sku = (existing.get("sku") or "").strip()
    if sku:
        vf_raw = existing.get("valid_from")
        vt_raw = existing.get("valid_to")
        vf = date.today()
        vt = None
        if vf_raw:
            try:
                vf = datetime.fromisoformat(str(vf_raw).replace("Z", "+00:00")).date()
            except Exception:
                pass
        if vt_raw:
            try:
                vt = datetime.fromisoformat(str(vt_raw).replace("Z", "+00:00")).date()
            except Exception:
                pass
        try:
            await on_price_record_changed(sku, vf, vt, (existing.get("supplier_name") or "").strip() or None)
        except Exception as e:
            logger.warning("Revalidation after price record rejection failed: %s", e)

    return PriceRecordResponse(**result.data[0])
