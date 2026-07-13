-- Phase 2: Invoice total cross-check (optional persistence)
-- Store result of total check for display and audit.

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS calculated_total NUMERIC;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS total_check_status TEXT;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS total_check_at TIMESTAMPTZ;

COMMENT ON COLUMN invoices.calculated_total IS 'Sum of invoice_lines.line_total for this invoice';
COMMENT ON COLUMN invoices.total_check_status IS 'ok or mismatch';
COMMENT ON COLUMN invoices.total_check_at IS 'When the total check was last run';
