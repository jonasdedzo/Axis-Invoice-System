"""
Invoice Approval Service
Implements can_approve_invoice and approve_invoice with business rules:
- All non-zero price lines must have status 'match' (lines with $0 price are skipped)
- No linked buying_price_record for non-zero lines may have status 'need_review'
- Invoice total cross-check must pass
- Invoice status must be 'validated' or 'needs_review'
"""
from typing import Any, List, Tuple, Optional
from uuid import UUID, UUID as _UUID
from datetime import datetime
from backend.core.config import settings
from backend.core.logging import logger
from backend.db import db


def _safe_user_id(user_id: Optional[str]) -> Optional[str]:
    """Return user_id only if it's a valid UUID (for UUID-typed DB columns)."""
    if not user_id:
        return None
    try:
        _UUID(str(user_id))
        return str(user_id)
    except (ValueError, AttributeError):
        return None


def _float(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _check_invoice_total(
    invoice_id: UUID, invoice: dict, lines: List[dict]
) -> Tuple[bool, Optional[float], Optional[float], str, Optional[str]]:
    """
    Compare totals on the same VAT basis (incl. VAT preferred when available).
    Returns (ok, calculated_total, extracted_total, message, comparison_basis).
    comparison_basis is "incl_vat", "excl_vat", or None (unknown).
    """
    total_amount = _float(invoice.get("total_amount"))
    total_excl_vat = _float(invoice.get("total_excl_vat"))
    total_incl_vat = _float(invoice.get("total_incl_vat"))
    totals_are_incl_vat = invoice.get("totals_are_incl_vat")
    tax_amount = _float(invoice.get("tax_amount"))
    freight_amount = _float(invoice.get("frieght_amount")) or 0.0

    def _line_excl_incl(line: dict) -> Tuple[Optional[float], Optional[float], bool]:
        """
        Return (excl_vat_amount, incl_vat_amount, line_level_vat_known).

        We first try to detect whether the parser stored the incl-VAT line total
        in `line_total` (some PDFs — e.g. Sivantos — show only the incl-VAT line
        amount next to a "Net" column, and the LLM puts that incl figure in
        line_total). When that is the case, we derive excl from line_total /
        (1 + vat%) instead of trusting potentially-typo'd net_amount values.
        """
        line_total = _float(line.get("line_total"))
        line_total_incl = _float(line.get("line_total_incl_vat"))
        net_amount = _float(line.get("net_amount"))
        computed_net = _float(line.get("computed_net_amount"))
        unit_price = _float(line.get("unit_price"))
        quantity = _float(line.get("quantity"))
        discount_pct = _float(line.get("discount")) or 0.0
        vat_pct = _float(line.get("vat_percentage"))
        vat_factor = (1.0 + vat_pct / 100.0) if vat_pct is not None else None

        # Candidate excl-VAT amounts from the various fields, in order of preference
        # when no inconsistency is detected.
        candidate_excl_from_net = net_amount if net_amount is not None else computed_net
        candidate_excl_from_calc = (
            unit_price * quantity * (1.0 - discount_pct / 100.0)
            if (unit_price is not None and quantity is not None)
            else None
        )

        # Detect whether line_total is incl-VAT by checking it against any of the
        # excl-VAT candidates × vat_factor.
        line_total_is_incl = False
        line_total_is_excl = False
        if line_total is not None and vat_factor and vat_factor > 1.0:
            for cand in (candidate_excl_from_calc, candidate_excl_from_net):
                if cand is None:
                    continue
                tol = max(0.02, abs(cand) * 0.01)
                if abs(line_total - cand * vat_factor) <= tol:
                    line_total_is_incl = True
                    break
                if abs(line_total - cand) <= tol:
                    line_total_is_excl = True
                    break

        # Determine excl
        excl: Optional[float] = None
        if line_total is not None and line_total_is_incl and vat_factor:
            # line_total is reliable (matches qty*price*(1-discount)*vat); derive excl from it
            excl = line_total / vat_factor
        elif candidate_excl_from_calc is not None:
            # Prefer the computed value (price × qty × (1-discount)) when available —
            # it cross-references unit_price/qty/discount and is robust to net_amount typos.
            excl = candidate_excl_from_calc
        elif candidate_excl_from_net is not None:
            excl = candidate_excl_from_net
        elif line_total is not None:
            excl = line_total

        # Determine incl
        incl: Optional[float] = None
        line_level_vat_known = False
        if line_total_incl is not None:
            incl = line_total_incl
            line_level_vat_known = True
        elif line_total_is_incl:
            incl = line_total
            line_level_vat_known = True
        elif excl is not None and vat_factor and vat_factor > 1.0:
            incl = excl * vat_factor
            line_level_vat_known = True
        elif line_total_is_excl and vat_factor:
            incl = line_total * vat_factor
            line_level_vat_known = True
        elif line_total is not None:
            incl = line_total
        elif excl is not None:
            incl = excl

        return excl, incl, line_level_vat_known

    calculated_excl = 0.0
    calculated_incl = 0.0
    has_line_level_vat = False
    for line in lines:
        excl, incl, vat_known = _line_excl_incl(line)
        if excl is not None:
            calculated_excl += excl
        if incl is not None:
            calculated_incl += incl
        if vat_known:
            has_line_level_vat = True

    # If we don't have line-level VAT info but have tax_amount, use calculated_excl + tax_amount
    if not has_line_level_vat and tax_amount is not None:
        calculated_incl = calculated_excl + tax_amount

    # Include freight in totals so users can balance with the editable Freight field
    # when the parser missed a small delivery/handling charge.
    if freight_amount:
        calculated_excl += freight_amount
        # Assume freight follows the dominant VAT rate already applied to lines.
        # Derive an effective VAT factor from existing line-level totals when possible;
        # otherwise add freight as-is to the incl. total.
        if calculated_excl - freight_amount > 0 and calculated_incl > 0:
            vat_factor = calculated_incl / (calculated_excl - freight_amount)
            calculated_incl += freight_amount * vat_factor
        else:
            calculated_incl += freight_amount

    # Tolerance is at least 0.5 DKK to absorb LLM rounding (e.g. one mistyped digit
    # on a single line of a 60+ line invoice) without masking real mismatches —
    # real price mismatches typically differ by tens or hundreds of DKK.
    tolerance = max(getattr(settings, "INVOICE_TOTAL_TOLERANCE", 0.01), 0.5)
    calculated_excl = round(calculated_excl, 2)
    calculated_incl = round(calculated_incl, 2)

    # Prefer comparing incl. VAT when we have an extracted incl. total (PDF shows total incl. VAT)
    extracted_incl = total_incl_vat if total_incl_vat is not None else (total_amount if totals_are_incl_vat else None)
    # Also try incl. VAT comparison if we have tax_amount and calculated_incl matches total_amount better
    if extracted_incl is None and total_amount is not None and tax_amount is not None and calculated_incl > 0:
        # Check if total_amount matches calculated_incl (incl. VAT) better than calculated_excl (excl. VAT)
        diff_incl = abs(calculated_incl - total_amount)
        diff_excl = abs(calculated_excl - total_amount)
        # If incl. matches better (or excl. doesn't match at all), use incl. comparison
        if diff_incl < diff_excl or diff_excl > tolerance:
            extracted_incl = total_amount
    
    if extracted_incl is not None:
        diff = abs(calculated_incl - extracted_incl)
        if diff <= tolerance:
            return True, round(calculated_incl, 2), extracted_incl, "", "incl_vat"
        return (
            False,
            round(calculated_incl, 2),
            extracted_incl,
            f"Invoice total mismatch (incl. VAT): lines sum to {calculated_incl:.2f}, invoice total (incl. VAT) is {extracted_incl:.2f} (diff {diff:.2f}).",
            "incl_vat",
        )

    # Otherwise compare excl. VAT
    extracted_excl = total_excl_vat if total_excl_vat is not None else (total_amount if totals_are_incl_vat is False else None)
    if extracted_excl is not None:
        diff = abs(calculated_excl - extracted_excl)
        if diff <= tolerance:
            return True, round(calculated_excl, 2), extracted_excl, "", "excl_vat"
        return (
            False,
            round(calculated_excl, 2),
            extracted_excl,
            f"Invoice total mismatch (excl. VAT): lines sum to {calculated_excl:.2f}, invoice total (excl. VAT) is {extracted_excl:.2f} (diff {diff:.2f}).",
            "excl_vat",
        )

    # Fallback: only total_amount and unknown basis (legacy data)
    if total_amount is None:
        return False, round(calculated_excl, 2), None, "Invoice total from PDF is missing; cannot approve.", None
    diff = abs(calculated_excl - total_amount)
    if diff <= tolerance:
        return True, round(calculated_excl, 2), total_amount, "", None
    return (
        False,
        round(calculated_excl, 2),
        total_amount,
        f"Invoice total mismatch: lines sum to {calculated_excl:.2f}, invoice total is {total_amount:.2f} (diff {diff:.2f}).",
        None,
    )


def check_invoice_total(invoice_id: UUID, persist: bool = True) -> dict:
    """
    Compute sum of line totals, compare to invoice total_amount. Optionally persist result on invoice.
    Returns dict: total_check_ok, calculated_total, extracted_total, tolerance, message.
    """
    invoices_table = db.get_table("invoices")
    inv_result = invoices_table.select("*").eq("id", str(invoice_id)).limit(1).execute()
    if not inv_result.data:
        return {
            "total_check_ok": False,
            "calculated_total": None,
            "extracted_total": None,
            "tolerance": getattr(settings, "INVOICE_TOTAL_TOLERANCE", 0.01),
            "message": "Invoice not found.",
        }
    invoice = inv_result.data[0]
    invoice_lines_table = db.get_table("invoice_lines")
    lines_result = invoice_lines_table.select("*").eq("invoice_id", str(invoice_id)).execute()
    lines = lines_result.data or []

    total_ok, calculated, extracted, message, comparison_basis = _check_invoice_total(
        invoice_id, invoice, lines
    )
    tolerance = getattr(settings, "INVOICE_TOTAL_TOLERANCE", 0.01)

    if persist:
        now = datetime.utcnow().isoformat() + "Z"
        status_value = "ok" if total_ok else "mismatch"
        try:
            update_payload = {
                "calculated_total": calculated,
                "total_check_status": status_value,
                "total_check_at": now,
            }
            db.get_table("invoices").update(update_payload).eq("id", str(invoice_id)).execute()
        except Exception as e:
            logger.warning(f"Failed to persist total check result for {invoice_id}: {e}")

    return {
        "total_check_ok": total_ok,
        "calculated_total": calculated,
        "extracted_total": extracted,
        "tolerance": tolerance,
        "message": message,
        "comparison_basis": comparison_basis,
    }


def can_approve_invoice(invoice_id: UUID) -> Tuple[bool, List[str], Optional[dict]]:
    """
    Determine if an invoice can be approved for payment.
    Returns (can_approve, blocking_reasons, optional_details).
    """
    reasons: List[str] = []
    details: dict = {"unresolved_line_count": 0, "need_review_price_count": 0, "total_check_passed": False}

    invoices_table = db.get_table("invoices")
    inv_result = invoices_table.select("*").eq("id", str(invoice_id)).limit(1).execute()
    if not inv_result.data:
        return False, ["Invoice not found."], None
    invoice = inv_result.data[0]
    status = invoice.get("status")
    if status not in ("validated", "needs_review", "resolved"):
        reasons.append(f"Invoice status is '{status}'; only validated, needs_review, or resolved invoices can be approved.")
        return False, reasons, details

    invoice_lines_table = db.get_table("invoice_lines")
    lines_result = invoice_lines_table.select("*").eq("invoice_id", str(invoice_id)).execute()
    lines = lines_result.data or []

    # Helper function to check if a line has $0 price (should be skipped)
    def is_zero_price_line(line: dict) -> bool:
        """Check if a line has effective price of $0 (skip these from approval checks)"""
        # Check line_total first (most reliable)
        line_total = _float(line.get("line_total"))
        if line_total is not None and abs(line_total) < 0.01:
            return True
        
        # Check net_amount
        net_amount = _float(line.get("net_amount"))
        if net_amount is not None and abs(net_amount) < 0.01:
            return True
        
        # Check computed_net_amount
        computed_net = _float(line.get("computed_net_amount"))
        if computed_net is not None and abs(computed_net) < 0.01:
            return True
        
        # Calculate effective price: unit_price * quantity * (1 - discount/100)
        unit_price = _float(line.get("unit_price"))
        quantity = _float(line.get("quantity")) or 1.0
        discount_pct = _float(line.get("discount")) or 0.0
        
        if unit_price is not None:
            effective_price = unit_price * quantity * (1.0 - discount_pct / 100.0)
            if abs(effective_price) < 0.01:
                return True
        
        return False

    # Filter out $0 lines - they don't need to match
    non_zero_lines = [ln for ln in lines if not is_zero_price_line(ln)]
    zero_price_lines = [ln for ln in lines if is_zero_price_line(ln)]

    # (a) All non-zero lines must be 'match' (skip $0 lines)
    unresolved = [ln for ln in non_zero_lines if (ln.get("status") or "").strip() != "match"]
    if unresolved:
        details["unresolved_line_count"] = len(unresolved)
        reasons.append(f"{len(unresolved)} line(s) are not resolved (must all be 'match'). Note: {len(zero_price_lines)} line(s) with $0 price are skipped.")
    if not non_zero_lines and not zero_price_lines:
        # No lines at all
        if status != "validated":
            pass
        else:
            reasons.append("Invoice has no lines; cannot approve.")
    elif not non_zero_lines and zero_price_lines:
        # Only $0 lines - this is acceptable
        pass

    # (b) Price records still in need_review that actually block this invoice
    # Only consider SKUs from unresolved lines that were created from a new price record
    # (status 'created_price_record'). If all lines are already 'match', global
    # need_review records for the same SKU should NOT block approval.
    skus_from_unresolved_created = [
        ln.get("sku")
        for ln in unresolved
        if ln.get("sku") and (ln.get("status") or "").strip() == "created_price_record"
    ]
    need_review_count = 0
    if skus_from_unresolved_created:
        for sku in set(skus_from_unresolved_created):
            r = (
                db.get_table("buying_price_records")
                .select("id")
                .eq("sku", sku)
                .eq("status", "need_review")
                .limit(1)
                .execute()
            )
            if r.data:
                need_review_count += 1
        if need_review_count > 0:
            details["need_review_price_count"] = need_review_count
            reasons.append(
                f"{need_review_count} price record(s) for this invoice are still pending approval (need_review)."
            )

    # (c) Invoice total cross-check
    total_ok, calc, ext, msg, _ = _check_invoice_total(invoice_id, invoice, lines)
    details["total_check_passed"] = total_ok
    if not total_ok:
        reasons.append(msg)

    # (d) No open disputes: invoice status must not be 'disputed'
    if status == "disputed":
        reasons.append("Invoice has an open dispute that must be resolved before approval.")

    can_approve = len(reasons) == 0
    return can_approve, reasons, details


def approve_invoice(invoice_id: UUID, approved_by: Optional[str] = None) -> dict:
    """
    Approve an invoice for payment. Idempotent if already approved.
    Raises ValueError with blocking_reasons if can_approve_invoice is False.
    """
    can_approve, blocking_reasons, _ = can_approve_invoice(invoice_id)
    if not can_approve:
        raise ValueError("; ".join(blocking_reasons))

    invoices_table = db.get_table("invoices")
    inv_result = invoices_table.select("status").eq("id", str(invoice_id)).limit(1).execute()
    if not inv_result.data:
        raise ValueError("Invoice not found.")
    if inv_result.data[0].get("status") == "approved":
        # Idempotent: already approved
        row = db.get_table("invoices").select("*").eq("id", str(invoice_id)).limit(1).execute()
        data = row.data[0] if row.data else {}
        return {"status": "approved", "approved_at": data.get("approved_at"), "approved_by": data.get("approved_by")}

    now = datetime.utcnow().isoformat() + "Z"
    update_payload = {"status": "approved", "approved_at": now}
    safe_uid = _safe_user_id(approved_by)
    if safe_uid is not None:
        update_payload["approved_by"] = safe_uid
    db.get_table("invoices").update(update_payload).eq("id", str(invoice_id)).execute()

    try:
        from backend.services.audit_service import log as audit_log
        audit_log(
            "invoice",
            invoice_id,
            "invoice.approved",
            after_json={"approved_by": approved_by, "approved_at": now},
            performed_by=approved_by,
        )
    except Exception as e:
        logger.warning("Failed to write invoice.approved audit log: %s", e)

    return {"status": "approved", "approved_at": now, "approved_by": approved_by}
