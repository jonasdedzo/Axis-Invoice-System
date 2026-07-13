"""
Script to automatically approve matched invoices and mark unmatched invoices as incorrect.

This script:
1. Finds all invoices that can be approved (all non-zero lines have status 'match')
2. Approves them programmatically
3. Finds all invoices that cannot be approved (have unmatched lines)
4. Marks them as incorrect by setting status to 'incorrect' (moves to incorrect invoices list)
"""
import sys
from pathlib import Path
from uuid import UUID

# Add parent directory to path if running from backend directory
backend_dir = Path(__file__).parent
parent_dir = backend_dir.parent
if str(parent_dir) not in sys.path:
    sys.path.insert(0, str(parent_dir))

from backend.core.logging import logger
from backend.db import db
from backend.services.invoice_approval_service import can_approve_invoice, approve_invoice


def get_invoices_to_process():
    """
    Get all invoices that should be processed (validated or needs_review).
    Excludes already approved invoices and incorrect invoices (status='incorrect').
    """
    invoices_table = db.get_table("invoices")
    
    # Get invoices that are validated or needs_review (exclude incorrect and approved)
    result = invoices_table.select("*").in_("status", ["validated", "needs_review"]).execute()
    
    return result.data or []


def approve_matched_invoices():
    """
    Approve all invoices that can be approved (matched invoices).
    Returns count of approved invoices.
    """
    invoices = get_invoices_to_process()
    approved_count = 0
    failed_count = 0
    
    logger.info(f"Processing {len(invoices)} invoices for approval...")
    
    for invoice in invoices:
        invoice_id = UUID(invoice["id"])
        invoice_number = invoice.get("invoice_number") or invoice["id"]
        
        try:
            # Check if invoice can be approved
            can_approve, blocking_reasons, details = can_approve_invoice(invoice_id)
            
            if can_approve:
                # Approve the invoice
                approve_invoice(invoice_id, approved_by="system_script")
                approved_count += 1
                logger.info(f"✓ Approved invoice {invoice_number} (ID: {invoice_id})")
            else:
                logger.debug(f"  Invoice {invoice_number} cannot be approved: {', '.join(blocking_reasons)}")
                
        except Exception as e:
            failed_count += 1
            logger.error(f"✗ Failed to process invoice {invoice_number} (ID: {invoice_id}): {e}")
    
    logger.info(f"Approval complete: {approved_count} approved, {failed_count} failed")
    return approved_count, failed_count


def mark_unmatched_invoices_as_incorrect():
    """
    Mark all invoices that cannot be approved as incorrect (unmatched invoices).
    This sets status to 'incorrect', which moves them to the incorrect invoices list.
    Returns count of marked invoices.
    """
    invoices = get_invoices_to_process()
    marked_count = 0
    failed_count = 0
    
    logger.info(f"Processing {len(invoices)} invoices to mark as incorrect...")
    
    invoices_table = db.get_table("invoices")
    
    for invoice in invoices:
        invoice_id = UUID(invoice["id"])
        invoice_number = invoice.get("invoice_number") or invoice["id"]
        
        try:
            # Check if invoice can be approved
            can_approve, blocking_reasons, details = can_approve_invoice(invoice_id)
            
            if not can_approve:
                # Mark as incorrect by setting status to 'incorrect'
                update_result = invoices_table.update({
                    "status": "incorrect"
                }).eq("id", str(invoice_id)).execute()
                
                if update_result.data:
                    marked_count += 1
                    logger.info(f"✓ Marked invoice {invoice_number} (ID: {invoice_id}) as incorrect. Reasons: {', '.join(blocking_reasons)}")
                else:
                    failed_count += 1
                    logger.error(f"✗ Failed to mark invoice {invoice_number} (ID: {invoice_id}) as incorrect")
            else:
                logger.debug(f"  Invoice {invoice_number} can be approved, skipping incorrect marking")
                
        except Exception as e:
            failed_count += 1
            logger.error(f"✗ Failed to process invoice {invoice_number} (ID: {invoice_id}): {e}")
    
    logger.info(f"Incorrect marking complete: {marked_count} marked, {failed_count} failed")
    return marked_count, failed_count


def main():
    """
    Main function to process all invoices:
    1. Approve matched invoices
    2. Mark unmatched invoices as incorrect
    """
    logger.info("=" * 80)
    logger.info("Starting invoice status change script")
    logger.info("=" * 80)
    
    # Step 1: Approve matched invoices
    logger.info("\n[STEP 1] Approving matched invoices...")
    approved_count, approved_failed = approve_matched_invoices()
    
    # Step 2: Mark unmatched invoices as incorrect
    logger.info("\n[STEP 2] Marking unmatched invoices as incorrect...")
    marked_count, marked_failed = mark_unmatched_invoices_as_incorrect()
    
    # Summary
    logger.info("\n" + "=" * 80)
    logger.info("Script execution summary:")
    logger.info("=" * 80)
    logger.info(f"Approved invoices: {approved_count} (failed: {approved_failed})")
    logger.info(f"Marked as incorrect: {marked_count} (failed: {marked_failed})")
    logger.info(f"Total processed: {approved_count + marked_count}")
    logger.info("=" * 80)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        logger.info("\nScript interrupted by user")
        sys.exit(1)
    except Exception as e:
        logger.error(f"Script failed with error: {e}")
        sys.exit(1)
