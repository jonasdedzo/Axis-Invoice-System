"""
Utility to re-parse all invoices currently marked as 'incorrect'.

This is useful after improving the PDF extraction/validation logic, so that
previously incorrect invoices can be reprocessed automatically.

Typical usage:
    python -m backend.services.reparse_incorrect_invoices
or
    python backend/services/reparse_incorrect_invoices.py
"""

import asyncio
from typing import Optional, Dict, Any, List
from uuid import UUID

from backend.core.logging import logger
from backend.db import db
from backend.services.pdf_parser import pdf_parser_service


async def reparse_all_incorrect_invoices(limit: Optional[int] = None) -> Dict[str, Any]:
    """
    Find all invoices with status='incorrect' and re-run the parser on each.

    Args:
        limit: Optional maximum number of invoices to process. If None,
               all incorrect invoices will be processed.

    Returns:
        Summary dict with counts and a list of invoice IDs that failed.
    """
    invoices_table = db.get_table("invoices")

    logger.info("Fetching invoices with status='incorrect' for re-parse")
    query = (
        invoices_table.select("id, status, storage_path, storage_bucket")
        .eq("status", "incorrect")
    )
    result = query.execute()
    invoices: List[dict] = result.data or []

    if limit is not None and limit > 0:
        invoices = invoices[:limit]

    total = len(invoices)
    if total == 0:
        logger.info("No invoices with status='incorrect' found")
        return {"total": 0, "reparsed": 0, "failed": 0, "failed_ids": []}

    logger.info(f"Found {total} invoice(s) with status='incorrect' to re-parse")

    reparsed = 0
    failed = 0
    failed_ids: List[str] = []

    for inv in invoices:
        inv_id_str = inv.get("id")
        storage_path = inv.get("storage_path")
        storage_bucket = inv.get("storage_bucket") or "pdfs"

        if not inv_id_str:
            continue

        if not storage_path:
            logger.warning(
                f"Skipping invoice {inv_id_str}: no storage_path set (cannot re-parse PDF)"
            )
            failed += 1
            failed_ids.append(inv_id_str)
            continue

        invoice_id = UUID(inv_id_str)
        logger.info(
            f"Re-parsing incorrect invoice {invoice_id} "
            f"from {storage_bucket}/{storage_path}"
        )

        try:
            # pdf_parser_service.parse_invoice will:
            # - download the PDF from storage
            # - extract header + lines
            # - replace invoice_lines
            # - update status to 'needs_review'
            await pdf_parser_service.parse_invoice(invoice_id)
            reparsed += 1
        except Exception as e:
            logger.error(f"Failed to re-parse invoice {invoice_id}: {e}")
            failed += 1
            failed_ids.append(str(invoice_id))

    summary = {
        "total": total,
        "reparsed": reparsed,
        "failed": failed,
        "failed_ids": failed_ids,
    }
    logger.info(
        "Re-parse summary: "
        f"total={summary['total']}, "
        f"reparsed={summary['reparsed']}, "
        f"failed={summary['failed']}"
    )
    return summary


async def _main() -> None:
    """
    Async entrypoint when running this module as a script.
    """
    summary = await reparse_all_incorrect_invoices()
    logger.info(f"Finished re-parsing incorrect invoices: {summary}")


if __name__ == "__main__":
    asyncio.run(_main())

