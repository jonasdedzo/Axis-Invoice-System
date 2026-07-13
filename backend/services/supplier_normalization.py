"""
Supplier normalization: map raw extracted names to a single canonical name per supplier.
Uses suppliers + supplier_aliases tables; unknown names return None (caller uses "Unknown supplier").
"""
from typing import Optional
from backend.core.logging import logger
from backend.db import db

# Sentinel for "no match" so UI can show explicitly
UNKNOWN_SUPPLIER_DISPLAY = "Unknown supplier"


def normalize_supplier_name(raw: Optional[str]) -> Optional[str]:
    """
    Match raw (case-insensitive, trimmed) against normalized_name and aliases.
    Returns normalized_name or None. None means use UNKNOWN_SUPPLIER_DISPLAY.
    """
    if not raw or not str(raw).strip():
        return None
    raw_clean = str(raw).strip()
    if not raw_clean:
        return None
    try:
        # supplier_aliases has (supplier_id, alias); suppliers has (id, normalized_name)
        aliases_table = db.get_table("supplier_aliases")
        suppliers_table = db.get_table("suppliers")
        raw_lower = raw_clean.lower()

        # 1. Check aliases first
        alias_result = aliases_table.select("supplier_id, alias").execute()
        for row in (alias_result.data or []):
            if row.get("alias") and row["alias"].strip().lower() == raw_lower:
                sid = row.get("supplier_id")
                if not sid:
                    continue
                sup_result = suppliers_table.select("normalized_name").eq("id", sid).limit(1).execute()
                if sup_result.data:
                    return sup_result.data[0].get("normalized_name")

        # 2. Fall back: check suppliers.normalized_name directly (exact, case-insensitive)
        sup_result = suppliers_table.select("normalized_name").execute()
        for row in (sup_result.data or []):
            name = row.get("normalized_name")
            if name and name.strip().lower() == raw_lower:
                return name

        return None
    except Exception as e:
        logger.warning(f"Supplier normalization failed for '{raw_clean}': {e}")
        return None
