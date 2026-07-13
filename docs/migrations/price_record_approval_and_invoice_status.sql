-- Price record: approval metadata and created_by/updated_by
ALTER TABLE buying_price_records ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE buying_price_records ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE buying_price_records ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE buying_price_records ADD COLUMN IF NOT EXISTS updated_by TEXT;
COMMENT ON COLUMN buying_price_records.approved_by IS 'User who approved this price record';
COMMENT ON COLUMN buying_price_records.approved_at IS 'When the price record was approved';

-- Invoice: structured status workflow and vendor communication
-- Status values: draft, needs_review, pending_vendor_feedback, disputed, resolved, approved, archived
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS status_note TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pending_vendor_feedback_note TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pending_vendor_feedback_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pending_vendor_feedback_by TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS dispute_credit_note_ref TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS dispute_corrected_invoice_ref TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS resolution_type TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS resolution_note TEXT;
COMMENT ON COLUMN invoices.status_note IS 'Note when status was changed';
COMMENT ON COLUMN invoices.pending_vendor_feedback_note IS 'Mandatory note when status set to pending_vendor_feedback';
COMMENT ON COLUMN invoices.resolution_type IS 'credit_note_received | corrected_invoice_received | price_record_updated | admin_override';
