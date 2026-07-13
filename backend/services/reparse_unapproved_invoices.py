"""
Re-parse needs_review and incorrect invoices that have a PDF stored.

Fetches only invoices with status in ('needs_review', 'incorrect') and storage_path set.
Excludes approved and validated (and other statuses). Runs the PDF parser on each with
asyncio concurrency (single process, 10 at a time by default). Uses one event loop
to avoid thread-safety issues and segmentation faults.

Usage:
  From project root (/home/invoice_processor):
      python -m backend.services.reparse_unapproved_invoices
  From backend/ directory:
      python services/reparse_unapproved_invoices.py

  Optional:
      --limit N         Process at most N invoices (default: all)
      --concurrency N   Process N invoices at a time (default: 10)
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

# Ensure project root is on sys.path when run directly from backend/
_current_file = Path(__file__).resolve()
_project_root = _current_file.parents[2]
if str(_project_root) not in sys.path:
    sys.path.insert(0, str(_project_root))

from backend.core.logging import logger
from backend.db import db
from backend.services.pdf_parser import pdf_parser_service


STATUSES_TO_REPARSE = ("needs_review", "incorrect")
DEFAULT_CONCURRENCY = 10


def _fetch_invoices_to_reparse(limit: Optional[int] = None) -> List[dict]:
    """
    Fetch invoices with status in needs_review or incorrect that have a PDF.
    Excludes approved, validated, and other statuses.
    """
    invoices_table = db.get_table("invoices")
    result = (
        invoices_table.select("id, status, storage_path, storage_bucket, invoice_number, supplier_name")
        .in_("status", list(STATUSES_TO_REPARSE))
        .execute()
    )
    rows: List[dict] = result.data or []
    rows = [r for r in rows if r.get("storage_path")]
    if limit is not None and limit > 0:
        rows = rows[:limit]
    return rows


async def _reparse_one(
    inv: dict,
    semaphore: asyncio.Semaphore,
) -> Tuple[bool, str, Optional[str]]:
    """
    Process a single invoice (acquire semaphore, parse, release).
    Returns (success, invoice_id_str, error_message or None).
    """
    inv_id_str = inv.get("id")
    storage_path = inv.get("storage_path")
    storage_bucket = inv.get("storage_bucket") or "pdfs"
    status = inv.get("status") or ""
    inv_number = inv.get("invoice_number") or inv_id_str
    supplier = inv.get("supplier_name") or ""

    if not inv_id_str:
        return (False, "", "missing id")
    if not storage_path:
        return (False, inv_id_str, "no storage_path")

    invoice_id = UUID(inv_id_str)
    async with semaphore:
        logger.info(
            f"Re-parsing invoice {invoice_id} (status={status}, #{inv_number}, {supplier}) "
            f"from {storage_bucket}/{storage_path}"
        )
        try:
            await pdf_parser_service.parse_invoice(invoice_id)
            return (True, inv_id_str, None)
        except Exception as e:
            logger.error(f"Failed to re-parse invoice {invoice_id}: {e}")
            return (False, inv_id_str, str(e))


async def _reparse_all_async(
    limit: Optional[int] = None,
    concurrency: int = DEFAULT_CONCURRENCY,
) -> Dict[str, Any]:
    """
    Find invoices (needs_review / incorrect) with a PDF and re-run the parser on each,
    processing up to `concurrency` invoices at a time in a single event loop.
    """
    logger.info(
        f"Fetching invoices with status in {STATUSES_TO_REPARSE} (with PDF) for re-parse"
    )
    invoices = _fetch_invoices_to_reparse(limit=limit)

    total = len(invoices)
    if total == 0:
        logger.info(f"No invoices with status in {STATUSES_TO_REPARSE} and PDF found")
        return {
            "total": 0,
            "reparsed": 0,
            "skipped": 0,
            "failed": 0,
            "failed_ids": [],
        }

    logger.info(
        f"Found {total} invoice(s) (needs_review / incorrect) to re-parse (concurrency={concurrency})"
    )

    semaphore = asyncio.Semaphore(concurrency)
    tasks = [_reparse_one(inv, semaphore) for inv in invoices]
    results: List[Tuple[bool, str, Optional[str]]] = await asyncio.gather(*tasks, return_exceptions=False)

    reparsed = sum(1 for ok, _, _ in results if ok)
    skip_reasons = ("no storage_path", "missing id")
    skipped = sum(
        1 for ok, inv_id, err in results
        if not ok and (not inv_id or (err and err in skip_reasons))
    )
    failed_ids = [
        inv_id for ok, inv_id, err in results
        if not ok and inv_id and (err not in skip_reasons if err else True)
    ]

    summary: Dict[str, Any] = {
        "total": total,
        "reparsed": reparsed,
        "skipped": skipped,
        "failed": len(failed_ids),
        "failed_ids": failed_ids,
    }
    logger.info(
        "Re-parse summary: "
        f"total={summary['total']}, reparsed={summary['reparsed']}, "
        f"skipped={summary['skipped']}, failed={summary['failed']}"
    )
    if failed_ids:
        logger.info(f"Failed invoice IDs: {failed_ids}")
    return summary


def _main() -> None:
    parser = argparse.ArgumentParser(
        description="Re-parse needs_review and incorrect invoices that have a PDF."
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        metavar="N",
        help="Process at most N invoices (default: all)",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_CONCURRENCY,
        metavar="N",
        help=f"Number of invoices to process at a time (default: {DEFAULT_CONCURRENCY})",
    )
    args = parser.parse_args()
    if args.concurrency < 1:
        parser.error("--concurrency must be at least 1")
    try:
        summary = asyncio.run(_reparse_all_async(limit=args.limit, concurrency=args.concurrency))
        logger.info(f"Finished re-parsing invoices: {summary}")
    except Exception as e:
        logger.error(f"Script failed: {e}")
        raise


if __name__ == "__main__":
    _main()
