"""
Pydantic schemas for invoice-related requests and responses
Validates invoice data structures for API endpoints
"""
from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime
from uuid import UUID


class InvoiceBase(BaseModel):
    """Base schema for invoice data"""
    supplier: Optional[str] = Field(None, description="Supplier name (legacy)")
    supplier_name: Optional[str] = Field(None, description="Normalized supplier name")
    supplier_raw_extracted: Optional[str] = Field(None, description="Raw supplier name from PDF")
    invoice_number: Optional[str] = Field(None, description="Invoice number")
    invoice_date: Optional[datetime] = Field(None, description="Invoice date")
    status: Optional[str] = Field(default="pending", description="Invoice status")


class InvoiceCreate(BaseModel):
    """Schema for creating a new invoice"""
    supplier: str = Field(..., description="Supplier name")
    invoice_number: str = Field(..., description="Invoice number")
    invoice_date: datetime = Field(..., description="Invoice date")
    status: Optional[str] = Field(default="pending", description="Invoice status")
    currency: Optional[str] = Field(default="USD", description="Invoice currency")
    email_reference: Optional[str] = Field(None, description="Email message ID reference")


class InvoiceUpdate(BaseModel):
    """Schema for updating invoice fields (freight amount, custom note)"""
    frieght_amount: Optional[float] = Field(None, description="Freight amount as invoiced")
    custom_note: Optional[str] = Field(None, description="Custom note for this invoice")


class InvoiceResponse(BaseModel):
    """Schema for invoice response – includes all columns used by the UI"""
    id: UUID
    supplier: Optional[str] = None
    supplier_name: Optional[str] = None
    supplier_raw_extracted: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[datetime] = None
    currency: Optional[str] = None
    status: Optional[str] = None
    total_amount: Optional[float] = None
    subtotal_amount: Optional[float] = None
    tax_amount: Optional[float] = None
    frieght_amount: Optional[float] = None
    total_excl_vat: Optional[float] = None
    total_incl_vat: Optional[float] = None
    totals_are_incl_vat: Optional[bool] = None
    storage_path: Optional[str] = None
    email_reference: Optional[str] = None
    custom_note: Optional[str] = None
    approved_at: Optional[datetime] = None
    approved_by: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class InvoiceLineBase(BaseModel):
    """Base schema for invoice line data"""
    sku: Optional[str] = Field(None, description="Product SKU")
    product_name: Optional[str] = Field(None, description="Product name")
    description: Optional[str] = Field(None, description="Line description")
    quantity: Optional[float] = Field(None, description="Quantity")
    unit: Optional[str] = Field(None, description="Unit of measure")
    unit_price: Optional[float] = Field(None, description="Unit price")
    line_total: Optional[float] = Field(None, description="Line total excl. VAT")


class InvoiceLineCreate(InvoiceLineBase):
    """Schema for creating a new invoice line"""
    invoice_id: UUID = Field(..., description="Parent invoice ID")
    status: Optional[str] = Field(default=None, description="Validation status")


class InvoiceLineResponse(BaseModel):
    """
    Schema for invoice line response.

    Harmonized fields: quantity, unit_price, discount, net_amount
    are always present regardless of vendor layout.
    """
    id: UUID
    invoice_id: UUID
    line_no: Optional[int] = None
    sku: Optional[str] = None
    product_name: Optional[str] = None
    description: Optional[str] = None
    quantity: Optional[float] = None
    unit: Optional[str] = None
    unit_price: Optional[float] = None
    discount: Optional[float] = Field(None, description="Discount percentage (0-100)")
    discount_total: Optional[float] = Field(None, description="Absolute discount amount from PDF")
    net_amount: Optional[float] = Field(None, description="Net amount from PDF (if explicit)")
    computed_net_amount: Optional[float] = Field(None, description="Calculated: qty * unit_price * (1 - discount/100)")
    vat_percentage: Optional[float] = Field(None, description="VAT percentage")
    line_total: Optional[float] = Field(None, description="Line total excl. VAT")
    line_total_incl_vat: Optional[float] = Field(None, description="Line total incl. VAT")
    currency: Optional[str] = None
    status: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class InvoiceWithLines(InvoiceResponse):
    """Schema for invoice with its lines"""
    lines: List[InvoiceLineResponse] = Field(default_factory=list)


class ManualUploadRequest(BaseModel):
    """Schema for manual invoice upload"""
    supplier: str = Field(..., description="Supplier name")
    invoice_number: str = Field(..., description="Invoice number")
    invoice_date: datetime = Field(..., description="Invoice date")
    currency: Optional[str] = Field(default="USD", description="Invoice currency")


class ApprovalEligibilityResponse(BaseModel):
    """Response for GET /invoices/{id}/approval-eligibility"""
    can_approve: bool = Field(..., description="Whether the invoice can be approved for payment")
    blocking_reasons: List[str] = Field(default_factory=list, description="Reasons approval is blocked")
    unresolved_line_count: Optional[int] = Field(None, description="Number of lines not in match status")
    need_review_price_count: Optional[int] = Field(None, description="Number of linked price records in need_review")


class ApproveInvoiceResponse(BaseModel):
    """Response for POST /invoices/{id}/approve"""
    status: str = Field(..., description="Invoice status after approval")
    approved_at: Optional[str] = Field(None, description="ISO timestamp when approved")
    approved_by: Optional[str] = Field(None, description="User or system that approved")


class TotalCheckResponse(BaseModel):
    """Response for GET /invoices/{id}/total-check"""
    total_check_ok: bool = Field(..., description="Whether sum of line totals matches invoice total")
    calculated_total: Optional[float] = Field(None, description="Sum from lines (incl. or excl. VAT per comparison_basis)")
    extracted_total: Optional[float] = Field(None, description="Invoice total from PDF (same VAT basis as calculated)")
    tolerance: float = Field(..., description="Allowed absolute difference (currency units)")
    message: str = Field(default="", description="Error or info message when not ok")
    comparison_basis: Optional[str] = Field(None, description="incl_vat, excl_vat, or null when unknown")


class MismatchSummaryResponse(BaseModel):
    """Structured mismatch summary for invoice header (auto-generated)."""
    price_mismatch_count: int = Field(0, description="Lines with unit price mismatch")
    discount_mismatch_count: int = Field(0, description="Lines with discount mismatch")
    quantity_mismatch_count: int = Field(0, description="Lines with quantity mismatch (if tracked)")
    missing_discount_count: int = Field(0, description="Lines missing expected discount")
    no_match_count: int = Field(0, description="Lines with no price record")
    created_price_record_count: int = Field(0, description="Lines that created a new price record")
    freight_excluded_note: Optional[str] = Field(None, description="e.g. Freight line excluded from validation")
    summary_line: str = Field("", description="Human-readable one-liner e.g. '3 price mismatches, 1 missing discount'")


class CreatePriceRecordFromLineResponse(BaseModel):
    """Response after creating a new price record from an invoice line."""
    line: InvoiceLineResponse = Field(..., description="Updated invoice line after reconciliation")
    price_record_id: str = Field(..., description="ID of the new price record (valid_from = invoice date)")


class InvoiceStatusTransitionRequest(BaseModel):
    """Request to change invoice status (with optional vendor/dispute/resolution fields)."""
    new_status: str = Field(..., description="Target status")
    note: Optional[str] = Field(None, description="Note for the transition")
    performed_by: Optional[str] = Field(None, description="User performing the action")
    pending_vendor_feedback_note: Optional[str] = Field(None, description="Required when new_status=pending_vendor_feedback")
    dispute_credit_note_ref: Optional[str] = Field(None, description="When new_status=disputed")
    dispute_corrected_invoice_ref: Optional[str] = Field(None, description="When new_status=disputed")
    resolution_type: Optional[str] = Field(None, description="credit_note_received | corrected_invoice_received | price_record_updated | admin_override")
    resolution_note: Optional[str] = Field(None, description="When new_status=resolved")
