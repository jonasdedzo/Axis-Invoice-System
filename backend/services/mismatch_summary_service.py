"""Build structured mismatch summary for an invoice from its lines."""
from __future__ import annotations

from typing import Any, Dict, List

from backend.db import db

FREIGHT_KEYWORDS = (
    "fragt", "freight", "shipping", "forsendelse", "levering", "delivery",
    "transport", "porto", "postage", "fracht", "versand", "expedition",
)


def _is_freight_line(line: Dict[str, Any]) -> bool:
    product = (line.get("product_name") or "").strip()
    desc = (line.get("description") or "").strip()
    combined = f"{product} {desc}".lower()
    return any(kw in combined for kw in FREIGHT_KEYWORDS)


def get_mismatch_summary(invoice_id: str) -> Dict[str, Any]:
    """
    Return structured mismatch summary for invoice header.
    Counts by line status; adds freight_excluded_note if any line is freight-only; builds summary_line.
    """
    lines_tbl = db.get_table("invoice_lines")
    result = lines_tbl.select("id, status, product_name, description, quantity").eq("invoice_id", invoice_id).execute()
    lines = result.data or []
    price_mismatch = sum(1 for l in lines if (l.get("status") or "").strip() == "mismatch")
    discount_mismatch = sum(1 for l in lines if (l.get("status") or "").strip() == "discount_mismatch")
    quantity_mismatch = sum(1 for l in lines if (l.get("status") or "").strip() == "quantity_mismatch")
    no_match = sum(1 for l in lines if (l.get("status") or "").strip() in ("unknown", "no_match"))
    created_record = sum(1 for l in lines if (l.get("status") or "").strip() == "created_price_record")
    freight_count = sum(1 for l in lines if _is_freight_line(l))
    parts = []
    if price_mismatch:
        parts.append(f"{price_mismatch} price mismatch(es)")
    if discount_mismatch:
        parts.append(f"{discount_mismatch} missing discount / discount mismatch(es)")
    if quantity_mismatch:
        parts.append(f"{quantity_mismatch} quantity mismatch(es)")
    if no_match:
        parts.append(f"{no_match} no match(es)")
    if created_record:
        parts.append(f"{created_record} created price record(s)")
    if freight_count:
        parts.append(f"Freight line excluded from validation")
    summary_line = ", ".join(parts) if parts else "No mismatches"
    freight_note = "Freight line excluded from validation." if freight_count else None
    return {
        "price_mismatch_count": price_mismatch,
        "discount_mismatch_count": discount_mismatch,
        "quantity_mismatch_count": quantity_mismatch,
        "missing_discount_count": discount_mismatch,
        "no_match_count": no_match,
        "created_price_record_count": created_record,
        "freight_excluded_note": freight_note,
        "summary_line": summary_line,
    }

