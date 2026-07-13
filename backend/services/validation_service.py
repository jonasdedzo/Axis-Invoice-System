"""
Invoice Validation Service
Validates each parsed invoice line against buying_price_records using SKU-first matching strategy.
Updates invoice_lines.status and creates buying_price_records as needed.
"""
from typing import List, Dict, Any, Optional
from uuid import UUID, uuid4
from datetime import datetime, date
from decimal import Decimal
from backend.core.logging import logger
from backend.db import db
from backend.services.audit_service import log as audit_log
from backend.services.price_record_service import prepare_price_record_insert, find_capped_valid_to
from backend.services.revalidation_service import on_price_record_changed


class ValidationService:

    
    def __init__(self):
        self._revalidation_depth = 0
    
    async def validate_invoice(self, invoice_id: UUID, performed_by: Optional[str] = None) -> Dict[str, Any]:

        try:
            # Get invoice data
            invoices_table = db.get_table("invoices")
            invoice_result = invoices_table.select("*").eq("id", str(invoice_id)).limit(1).execute()
            
            if not invoice_result.data:
                raise ValueError(f"Invoice {invoice_id} not found")
            
            invoice = invoice_result.data[0]
            
            # Check status (accept both "parsed" for legacy and "needs_review" for new flow)
            if invoice["status"] not in ("parsed", "needs_review"):
                logger.warning(f"Invoice {invoice_id} status is {invoice['status']}, expected 'parsed' or 'needs_review'")
            
            # Get all invoice lines
            invoice_lines_table = db.get_table("invoice_lines")
            lines_result = invoice_lines_table.select("*").eq("invoice_id", str(invoice_id)).order("line_no").execute()
            
            invoice_lines = lines_result.data
            
            if not invoice_lines:
                logger.warning(f"No invoice lines found for invoice {invoice_id}")
                await self._update_invoice_status(invoice_id, "needs_review", None)
                await self._log_audit(
                    "invoice",
                    invoice_id,
                    "MARKED_NEED_REVIEW",
                    {"reason": "no invoice lines found"},
                    performed_by=performed_by,
                )
                return {
                    "invoice_id": invoice_id,
                    "status": "needs_review",
                    "total_lines": 0,
                    "match_count": 0,
                    "mismatch_count": 0,
                    "created_price_record_count": 0,
                    "no_match_count": 0
                }
            
            # Validate each line
            match_count = 0
            mismatch_count = 0
            discount_mismatch_count = 0
            created_price_record_count = 0
            no_match_count = 0
            
            supplier_name = invoice.get("supplier_name")
            invoice_date_str = invoice.get("invoice_date")
            invoice_date = None
            if invoice_date_str:
                try:
                    invoice_date = datetime.fromisoformat(invoice_date_str.replace("Z", "+00:00")).date()
                except:
                    pass
            invoice_currency = invoice.get("currency")
            
            for line in invoice_lines:
                validation_result = await self._validate_invoice_line(
                    line,
                    invoice_id,
                    supplier_name,
                    invoice_date,
                    invoice_currency
                )
                
                status = validation_result["status"]
                
                if status == "match":
                    match_count += 1
                elif status == "mismatch":
                    mismatch_count += 1
                elif status == "discount_mismatch":
                    discount_mismatch_count += 1
                elif status == "created_price_record":
                    created_price_record_count += 1
                elif status == "unknown":
                    no_match_count += 1
            
            # Determine overall invoice status (discount_mismatch triggers review)
            if mismatch_count > 0 or discount_mismatch_count > 0 or created_price_record_count > 0 or no_match_count > 0:
                overall_status = "needs_review"
            else:
                overall_status = "validated"
            
            # Update invoice status
            validated_at = datetime.now() if overall_status == "validated" else None
            await self._update_invoice_status(invoice_id, overall_status, validated_at)
            
            # Log validation summary
            await self._log_audit(
                "invoice",
                invoice_id,
                "INVOICE_VALIDATED",
                {
                    "status": overall_status,
                    "total_lines": len(invoice_lines),
                    "match_count": match_count,
                    "mismatch_count": mismatch_count,
                    "discount_mismatch_count": discount_mismatch_count,
                    "created_price_record_count": created_price_record_count,
                    "no_match_count": no_match_count
                },
                performed_by=performed_by,
            )
            
            return {
                "invoice_id": invoice_id,
                "status": overall_status,
                "total_lines": len(invoice_lines),
                "match_count": match_count,
                "mismatch_count": mismatch_count,
                "discount_mismatch_count": discount_mismatch_count,
                "created_price_record_count": created_price_record_count,
                "no_match_count": no_match_count,
                "validated_at": validated_at.isoformat() if validated_at else None
            }
            
        except Exception as e:
            logger.error(f"Failed to validate invoice {invoice_id}: {e}")
            raise
    
    def _is_freight_or_shipping_line(self, line: Dict[str, Any]) -> bool:
        """True if this line is freight/shipping only (no price record needed)."""
        product = (line.get("product_name") or "").strip()
        desc = (line.get("description") or "").strip()
        combined = f"{product} {desc}".lower()
        freight_keywords = (
            "fragt", "freight", "shipping", "forsendelse", "levering", "delivery",
            "transport", "porto", "postage", "fracht", "versand", "expedition"
        )
        return any(kw in combined for kw in freight_keywords)

    async def _validate_invoice_line(
        self,
        line: Dict[str, Any],
        invoice_id: UUID,
        supplier_name: Optional[str],
        invoice_date: Optional[date],
        invoice_currency: Optional[str]
    ) -> Dict[str, Any]:

        line_id = UUID(line["id"])
        sku = line.get("sku")
        product_name = line.get("product_name")
        unit_price = line.get("unit_price")
        line_currency = line.get("currency") or invoice_currency

        # Freight/shipping lines: accept as-is, no price record required
        if self._is_freight_or_shipping_line(line):
            await self._update_invoice_line_status(line_id, "match")
            return {"status": "match"}

        # Zero-price lines: no price record needed (e.g. buyer address extracted as line, free items)
        def _eff_price(ln: Dict[str, Any]) -> Optional[float]:
            for f in ("line_total", "net_amount", "computed_net_amount"):
                v = ln.get(f)
                if v is not None:
                    try:
                        return float(v)
                    except (TypeError, ValueError):
                        pass
            up = ln.get("unit_price")
            qty = ln.get("quantity") or 1
            if up is not None:
                try:
                    return float(up) * float(qty)
                except (TypeError, ValueError):
                    pass
            return None

        eff = _eff_price(line)
        if eff is not None and abs(eff) < 0.01:
            await self._update_invoice_line_status(line_id, "match")
            return {"status": "match"}

        # Determine matching key
        if sku:
            # Match on (supplier_name, sku)
            buying_price_record = await self._find_buying_price_by_sku(
                supplier_name, 
                sku, 
                invoice_date
            )
        elif product_name:
            # Match on (supplier_name, product_name) - case-insensitive
            buying_price_record = await self._find_buying_price_by_product_name(
                supplier_name,
                product_name,
                invoice_date
            )
        else:
            # No matching key available
            await self._update_invoice_line_status(line_id, "unknown")
            await self._log_audit(
                "invoice",
                invoice_id,
                "MARKED_NEED_REVIEW",
                {
                    "reason": "missing sku/product_name",
                    "invoice_line_id": str(line_id)
                }
            )
            return {"status": "unknown"}
        
        if not buying_price_record:
            # No match found - try to create price record (discount-aware)
            line_discount_pct = line.get("discount")
            if line_discount_pct is not None:
                try:
                    line_discount_pct = float(line_discount_pct)
                except (TypeError, ValueError):
                    line_discount_pct = None
            if supplier_name and (sku or product_name) and line_currency and unit_price:
                try:
                    new_price_record_id = await self._create_buying_price_record(
                        supplier_name,
                        sku,
                        product_name,
                        line_currency,
                        unit_price,
                        invoice_date,
                        discount_percentage=line_discount_pct
                    )
                except ValueError:
                    # SKU already exists globally — don't create a duplicate,
                    # leave the line as-is for manual review.
                    return {"status": "unknown"}
                
                await self._update_invoice_line_status(line_id, "created_price_record")
                
                await self._log_audit(
                    "price_record",
                    new_price_record_id,
                    "price_record.created",
                    {
                        "supplier_name": supplier_name,
                        "sku": sku,
                        "product_name": product_name,
                        "unit_price": unit_price,
                        "currency": line_currency
                    }
                )
                
                return {"status": "created_price_record", "buying_price_record_id": new_price_record_id}
            else:
                # Not enough data
                await self._update_invoice_line_status(line_id, "unknown")
                await self._log_audit(
                    "invoice",
                    invoice_id,
                    "MARKED_NEED_REVIEW",
                    {
                        "reason": "missing sku/product_name or unit_price",
                        "invoice_line_id": str(line_id)
                    }
                )
                return {"status": "unknown"}
        
        # Match found - compare using effective (post-discount) unit price.
        # The invoice line's `unit_price` is the LIST price as printed on the PDF;
        # invoice line's effective = unit_price * (1 - discount/100). Compare
        # against the record's effective_unit_price (also post-discount).
        expected_effective = buying_price_record.get("effective_unit_price")
        if expected_effective is None:
            expected_effective = buying_price_record.get("unit_price")
        expected_unit_price = float(expected_effective) if expected_effective is not None else None

        record_discount_pct = buying_price_record.get("discount_percentage")
        if record_discount_pct is not None:
            try:
                record_discount_pct = float(record_discount_pct)
            except (TypeError, ValueError):
                record_discount_pct = None
        line_discount = line.get("discount")
        if line_discount is not None:
            try:
                line_discount = float(line_discount)
            except (TypeError, ValueError):
                line_discount = None

        actual_list = float(unit_price) if unit_price else None
        if actual_list is None or expected_unit_price is None:
            await self._update_invoice_line_status(line_id, "unknown")
            return {"status": "unknown"}

        # Compute invoice effective from line list-price and line discount
        line_disc_for_calc = float(line_discount) if line_discount is not None else 0.0
        if line_disc_for_calc >= 100.0:
            actual_unit_price = 0.0
        elif line_disc_for_calc > 0:
            actual_unit_price = actual_list * (1.0 - line_disc_for_calc / 100.0)
        else:
            actual_unit_price = actual_list

        diff_price = actual_unit_price - expected_unit_price
        price_tolerance = 0.01
        
        if abs(diff_price) < price_tolerance:
            # Price matches - optionally flag if discount on invoice differs from record (still match but could warn)
            await self._update_invoice_line_status(line_id, "match")
            return {"status": "match"}
        
        # Price does not match.
        # If the record is open-ended (no valid_to) and valid_from < invoice_date, treat as price
        # change: create a new price record from this invoice and show approve (created_price_record).
        def _record_open_ended_and_before_invoice(rec: Dict[str, Any], inv_date: Optional[date]) -> bool:
            if inv_date is None or rec.get("valid_to") is not None:
                return False
            vf = rec.get("valid_from")
            if not vf:
                return False
            if isinstance(vf, date) and not isinstance(vf, datetime):
                vf_d = vf
            elif isinstance(vf, datetime):
                vf_d = vf.date()
            elif isinstance(vf, str):
                try:
                    vf_d = datetime.fromisoformat(vf.replace("Z", "+00:00")).date()
                except Exception:
                    return False
            else:
                return False
            return vf_d < inv_date

        if invoice_date and _record_open_ended_and_before_invoice(buying_price_record, invoice_date):
            if supplier_name and (sku or product_name) and line_currency and unit_price is not None:
                try:
                    line_discount_pct = line.get("discount")
                    if line_discount_pct is not None:
                        try:
                            line_discount_pct = float(line_discount_pct)
                        except (TypeError, ValueError):
                            line_discount_pct = None
                    new_price_record_id = await self._create_buying_price_record(
                        supplier_name,
                        sku,
                        product_name,
                        line_currency,
                        unit_price,
                        invoice_date,
                        discount_percentage=line_discount_pct,
                    )
                    await self._update_invoice_line_status(line_id, "created_price_record")
                    await self._log_audit(
                        "price_record",
                        new_price_record_id,
                        "price_record.created_from_mismatch",
                        {
                            "supplier_name": supplier_name,
                            "sku": sku,
                            "product_name": product_name,
                            "unit_price": unit_price,
                            "currency": line_currency,
                            "valid_from": invoice_date.isoformat(),
                        },
                    )
                    return {"status": "created_price_record", "buying_price_record_id": str(new_price_record_id)}
                except ValueError:
                    pass  # Overlap or other insert error: fall through to mismatch

        # If record has a discount and invoice line has no discount or different discount → discount_mismatch
        record_has_discount = record_discount_pct is not None and float(record_discount_pct) > 0
        line_missing_or_different_discount = (
            line_discount is None
            or abs(float(line_discount) - (record_discount_pct or 0)) > 0.01
        )
        if record_has_discount and line_missing_or_different_discount:
            await self._update_invoice_line_status(line_id, "discount_mismatch")
            await self._log_audit(
                "invoice_line",
                line_id,
                "DISCOUNT_MISMATCH",
                {
                    "expected_effective": expected_unit_price,
                    "expected_discount_pct": record_discount_pct,
                    "got_unit_price": actual_unit_price,
                    "got_discount_pct": line_discount,
                    "sku": sku,
                    "product_name": product_name,
                    "buying_price_record_id": str(buying_price_record["id"])
                }
            )
            return {"status": "discount_mismatch"}
        
        await self._update_invoice_line_status(line_id, "mismatch")
        await self._log_audit(
            "invoice_line",
            line_id,
            "PRICE_MISMATCH",
            {
                "expected": expected_unit_price,
                "got": actual_unit_price,
                "diff": diff_price,
                "sku": sku,
                "product_name": product_name,
                "buying_price_record_id": str(buying_price_record["id"])
            }
        )
        return {"status": "mismatch"}
    
    async def _find_buying_price_by_sku(
        self,
        supplier_name: Optional[str],
        sku: str,
        invoice_date: Optional[date]
    ) -> Optional[Dict[str, Any]]:
        if not sku:
            return None
        
        try:
            buying_price_table = db.get_table("buying_price_records")
            
            query = buying_price_table.select("*").eq("sku", sku).in_("status", ["active", "need_review"])
            
            result = query.execute()
            
            if not result.data:
                return None
            
            all_records = result.data

            def _parse_date_field(rec: Dict[str, Any], field: str) -> Optional[date]:
                value = rec.get(field)
                if not value:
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

            def _covers_date(rec: Dict[str, Any]) -> bool:
                if invoice_date is None:
                    return True
                vf = _parse_date_field(rec, "valid_from")
                vt = _parse_date_field(rec, "valid_to")
                return (vf is None or vf <= invoice_date) and (vt is None or invoice_date < vt)

            # Only use a record whose validity window contains the invoice date
            if invoice_date is not None:
                covering = [r for r in all_records if _covers_date(r)]
                if not covering:
                    return None
                all_records = covering

            # Pick best: active over need_review, most recent valid_from
            all_records.sort(
                key=lambda r: (
                    0 if r.get("status") == "active" else 1,
                    -(_parse_date_field(r, "valid_from") or date.min).toordinal(),
                    -(_parse_date_field(r, "updated_at") or date.min).toordinal(),
                ),
            )
            return all_records[0]
            
        except Exception as e:
            logger.error(f"Error finding buying price by SKU: {e}")
            return None
    
    async def _find_buying_price_by_product_name(
        self,
        supplier_name: Optional[str],
        product_name: str,
        invoice_date: Optional[date]
    ) -> Optional[Dict[str, Any]]:
        if not supplier_name or not product_name:
            return None
        
        try:
            buying_price_table = db.get_table("buying_price_records")
            
            query = buying_price_table.select("*").eq("supplier_name", supplier_name).in_("status", ["active", "need_review"])
            
            result = query.execute()
            
            if not result.data:
                return None
            
            candidates = [
                r for r in result.data 
                if r.get("product_name") and r["product_name"].lower() == product_name.lower()
            ]
            
            if not candidates:
                return None

            def _parse_dt(rec: Dict[str, Any], field: str) -> Optional[date]:
                v = rec.get(field)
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

            def _covers_date(rec: Dict[str, Any]) -> bool:
                if invoice_date is None:
                    return True
                vf = _parse_dt(rec, "valid_from")
                vt = _parse_dt(rec, "valid_to")
                return (vf is None or vf <= invoice_date) and (vt is None or invoice_date < vt)

            if invoice_date is not None:
                covering = [r for r in candidates if _covers_date(r)]
                if not covering:
                    return None
                candidates = covering

            candidates.sort(
                key=lambda r: (
                    0 if r.get("status") == "active" else 1,
                    -(_parse_dt(r, "valid_from") or date.min).toordinal(),
                ),
            )
            return candidates[0]
            
        except Exception as e:
            logger.error(f"Error finding buying price by product name: {e}")
            return None
    
    async def _create_buying_price_record(
        self,
        supplier_name: str,
        sku: Optional[str],
        product_name: Optional[str],
        currency: str,
        unit_price: float,
        valid_from: Optional[date],
        discount_percentage: Optional[float] = None
    ) -> UUID:
        """Create a discount-aware price record from an invoice line.

        The invoice line's `unit_price` is the LIST/CATALOG price as printed on
        the PDF; the discount column is what's deducted to reach the effective
        (post-discount) price. So:

            list_price      = unit_price            (gross, as on PDF)
            effective_price = list_price * (1 - discount/100)
        """
        try:
            buying_price_table = db.get_table("buying_price_records")
            discount_pct = discount_percentage if discount_percentage is not None else 0
            list_price = float(unit_price)
            if discount_pct and discount_pct > 0:
                if discount_pct >= 100.0:
                    effective = 0.0
                else:
                    effective = list_price * (1.0 - discount_pct / 100.0)
            else:
                effective = list_price
                discount_pct = 0

            # Non-overlapping validity: close previous open-ended and reject overlaps.
            # Cap valid_to at the earliest future record to avoid open-ended conflicts.
            valid_from_d = valid_from or date.today()
            if sku:
                valid_to_d = find_capped_valid_to(sku, valid_from_d, supplier_name or None)
                err = prepare_price_record_insert(sku, valid_from_d, valid_to_d, supplier_name or "")
                if err:
                    raise ValueError(err)
            else:
                valid_to_d = None

            record = {
                "id": str(uuid4()),
                "supplier_name": supplier_name,
                "sku": sku,
                "product_name": product_name,
                "currency": currency,
                "unit_price": effective,  # keep for backward compatibility
                "list_unit_price": round(list_price, 4),
                "discount_percentage": round(discount_pct, 2),
                "effective_unit_price": round(effective, 4),
                "status": "need_review",
                "valid_from": valid_from_d.isoformat(),
                "valid_to": valid_to_d.isoformat() if valid_to_d else None,
                "source": "learned_from_invoice",
                "note": None
            }
            result = buying_price_table.insert(record).execute()
            new_id = UUID(result.data[0]["id"])
            logger.info(f"Created buying_price_record {new_id} from invoice line (list={list_price}, discount={discount_pct}%, effective={effective})")
            if sku and self._revalidation_depth == 0:
                try:
                    await on_price_record_changed(sku, valid_from_d, None, supplier_name)
                except Exception as reval_err:
                    logger.warning("Revalidation after price record create failed: %s", reval_err)
            return new_id
        except ValueError:
            raise
        except Exception as e:
            logger.error(f"Failed to create buying_price_record: {e}")
            raise

    async def _update_invoice_line_status(
        self,
        invoice_line_id: UUID,
        status: str
    ):
        try:
            invoice_lines_table = db.get_table("invoice_lines")
            invoice_lines_table.update({
                "status": status
            }).eq("id", str(invoice_line_id)).execute()
            
            logger.debug(f"Updated invoice_line {invoice_line_id} status to {status}")
            
        except Exception as e:
            logger.error(f"Failed to update invoice_line status: {e}")
            raise
    
    async def _update_invoice_status(
        self,
        invoice_id: UUID,
        status: str,
        validated_at: Optional[datetime]
    ):
        try:
            invoices_table = db.get_table("invoices")
            
            update_data = {
                "status": status
            }
            
            if validated_at:
                update_data["validated_at"] = validated_at.isoformat()
            
            invoices_table.update(update_data).eq("id", str(invoice_id)).execute()
            
            logger.info(f"Updated invoice {invoice_id} status to {status}")
            
        except Exception as e:
            logger.error(f"Failed to update invoice status: {e}")
            raise
    
    async def _log_audit(
        self,
        entity_type: str,
        entity_id: UUID,
        action: str,
        details: Optional[Dict[str, Any]],
        performed_by: Optional[str] = None,
    ):
        try:
            audit_log(
                entity_type,
                entity_id,
                action,
                after_json=details,
                performed_by=performed_by,
            )
            logger.debug("Logged %s for %s %s", action, entity_type, entity_id)
        except Exception as e:
            logger.warning("Failed to log audit: %s", e)

    async def get_validation_detail(self, invoice_id: UUID) -> Dict[str, Any]:
        """
        Return per-line validation context for UI: invoice_date, and for each line
        matched_price_record (valid_from, valid_to, effective_unit_price), mismatch_reason.
        """
        invoices_table = db.get_table("invoices")
        inv_result = invoices_table.select("*").eq("id", str(invoice_id)).limit(1).execute()
        if not inv_result.data:
            raise ValueError(f"Invoice {invoice_id} not found")
        invoice = inv_result.data[0]
        invoice_date_str = invoice.get("invoice_date")
        invoice_date = None
        if invoice_date_str:
            try:
                invoice_date = datetime.fromisoformat(invoice_date_str.replace("Z", "+00:00")).date()
            except Exception:
                pass
        supplier_name = invoice.get("supplier_name")
        lines_tbl = db.get_table("invoice_lines")
        lines_result = lines_tbl.select("*").eq("invoice_id", str(invoice_id)).order("line_no").execute()
        lines = lines_result.data or []
        line_details = []
        for line in lines:
            sku = line.get("sku")
            product_name = line.get("product_name")
            status = (line.get("status") or "").strip()
            record = None
            if sku:
                record = await self._find_buying_price_by_sku(supplier_name, sku, invoice_date)
            elif product_name and supplier_name:
                record = await self._find_buying_price_by_product_name(supplier_name, product_name, invoice_date)
            mismatch_reason = None
            if status == "mismatch":
                mismatch_reason = "Unit price does not match price record"
            elif status == "discount_mismatch":
                mismatch_reason = "Discount missing or different from price record"
            elif status in ("unknown", "no_match"):
                mismatch_reason = "No price record found" if not record else "No match"
            elif status == "created_price_record":
                mismatch_reason = "New price record created from this line"
            matched = None
            if record:
                matched = {
                    "valid_from": record.get("valid_from"),
                    "valid_to": record.get("valid_to"),
                    "effective_unit_price": record.get("effective_unit_price") or record.get("unit_price"),
                }
            line_details.append({
                "line_id": line.get("id"),
                "sku": sku,
                "product_name": product_name,
                "status": status,
                "matched_price_record": matched,
                "mismatch_reason": mismatch_reason,
            })
        return {
            "invoice_id": str(invoice_id),
            "invoice_date": invoice_date.isoformat() if invoice_date else None,
            "lines": line_details,
        }


# Global service instance
validation_service = ValidationService()
