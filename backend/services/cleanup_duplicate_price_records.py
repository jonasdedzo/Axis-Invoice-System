"""
Cleanup script to enforce SKU uniqueness in buying_price_records.

Keeps the latest record per SKU (based on:
    1. valid_from
    2. updated_at
    3. created_at
and deletes all older duplicates).

Usage (from project root):
    python -m backend.services.cleanup_duplicate_price_records
or:
    python backend/services/cleanup_duplicate_price_records.py
"""

from __future__ import annotations

import sys
from pathlib import Path
from datetime import datetime, date
from typing import Any, Dict, List, Optional

# Ensure project root (/home/invoice_processor) is on sys.path when run directly from backend/
current_file = Path(__file__).resolve()
project_root = current_file.parents[2]
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from backend.core.logging import logger
from backend.db import db


def _parse_date(value: Any) -> Optional[datetime]:
  """Best-effort parse of a date/datetime field from Supabase."""
  if value is None:
    return None
  if isinstance(value, datetime):
    return value
  if isinstance(value, date):
    return datetime(value.year, value.month, value.day)
  if isinstance(value, str):
    try:
      # Handle potential trailing 'Z'
      value_norm = value.replace("Z", "+00:00")
      return datetime.fromisoformat(value_norm)
    except Exception:
      return None
  return None


def _pick_latest_record(records: List[Dict[str, Any]]) -> Dict[str, Any]:
  """
  Choose the latest record from a list based on:
    valid_from, then updated_at, then created_at.
  """
  assert records, "records list must be non-empty"

  def sort_key(rec: Dict[str, Any]) -> tuple:
    vf = _parse_date(rec.get("valid_from")) or datetime.min
    ua = _parse_date(rec.get("updated_at")) or datetime.min
    ca = _parse_date(rec.get("created_at")) or datetime.min
    return (vf, ua, ca)

  return sorted(records, key=sort_key, reverse=True)[0]


def _fetch_all_price_records() -> List[Dict[str, Any]]:
  """
  Fetch all rows from buying_price_records in pages.
  """
  table = db.get_table("buying_price_records")
  page_size = 1000
  offset = 0
  all_rows: List[Dict[str, Any]] = []

  while True:
    # Supabase Python client uses range(from, to) inclusive
    from_idx = offset
    to_idx = offset + page_size - 1
    logger.info(f"Fetching buying_price_records rows {from_idx}-{to_idx}")
    result = table.select("*").range(from_idx, to_idx).execute()
    rows = result.data or []
    if not rows:
      break
    all_rows.extend(rows)
    if len(rows) < page_size:
      break
    offset += page_size

  logger.info(f"Fetched {len(all_rows)} buying_price_records row(s) in total")
  return all_rows


def _delete_by_ids(ids: List[str]) -> None:
  """
  Delete rows from buying_price_records for the given IDs, batched.
  """
  if not ids:
    return

  table = db.get_table("buying_price_records")
  batch_size = 200
  for i in range(0, len(ids), batch_size):
    chunk = ids[i : i + batch_size]
    logger.info(f"Deleting {len(chunk)} duplicate buying_price_records row(s)")
    try:
      table.delete().in_("id", chunk).execute()
    except Exception as exc:
      logger.error(f"Error deleting duplicate batch: {exc}")
      raise


def cleanup_duplicate_price_records() -> Dict[str, Any]:
  """
  Main cleanup routine.

  - Groups rows by trimmed SKU (ignores rows with empty / null SKU).
  - For each SKU with more than one row:
      * Picks the latest record.
      * Marks all others for deletion.
  - Deletes duplicates in batches.

  Returns a summary dictionary.
  """
  records = _fetch_all_price_records()

  by_sku: Dict[str, List[Dict[str, Any]]] = {}
  for rec in records:
    sku_raw = rec.get("sku") or ""
    sku = sku_raw.strip()
    if not sku:
      continue  # skip rows without a usable SKU
    by_sku.setdefault(sku, []).append(rec)

  ids_to_delete: List[str] = []
  for sku, rows in by_sku.items():
    if len(rows) <= 1:
      continue

    latest = _pick_latest_record(rows)
    latest_id = latest.get("id")
    duplicates = [r for r in rows if r.get("id") != latest_id]
    if not duplicates:
      continue

    dup_ids = [str(r["id"]) for r in duplicates if r.get("id")]
    logger.info(
      "SKU '%s' has %d record(s); keeping id=%s, deleting %d duplicate(s).",
      sku,
      len(rows),
      latest_id,
      len(dup_ids),
    )
    ids_to_delete.extend(dup_ids)

  if not ids_to_delete:
    logger.info("No duplicate SKUs found in buying_price_records. Nothing to delete.")
    return {
      "total_records": len(records),
      "skus_with_duplicates": 0,
      "deleted": 0,
    }

  _delete_by_ids(ids_to_delete)
  logger.info("Done. Removed %d duplicate price record(s).", len(ids_to_delete))

  return {
    "total_records": len(records),
    "skus_with_duplicates": sum(1 for rows in by_sku.values() if len(rows) > 1),
    "deleted": len(ids_to_delete),
  }


def _main() -> None:
  """
  Entry point when executed as a script.
  """
  try:
    summary = cleanup_duplicate_price_records()
    logger.info("Cleanup summary: %s", summary)
  except Exception as exc:
    logger.error("Cleanup failed: %s", exc)
    raise


if __name__ == "__main__":
  _main()

