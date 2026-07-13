-- Phase 2 Task 6: VAT display normalization
-- Make VAT semantics explicit: total (excl. VAT), total (incl. VAT), and whether main total is incl. VAT.

-- Invoice-level VAT totals
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS total_excl_vat NUMERIC;
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS total_incl_vat NUMERIC;
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS totals_are_incl_vat BOOLEAN;

COMMENT ON COLUMN invoices.total_excl_vat IS 'Total amount excluding VAT when shown on PDF; null if not present.';
COMMENT ON COLUMN invoices.total_incl_vat IS 'Total amount including VAT when shown on PDF; null if not present.';
COMMENT ON COLUMN invoices.totals_are_incl_vat IS 'True if the main total_amount on the PDF is including VAT; false if excluding; null if unknown.';

-- Line-level: amount including VAT when explicitly on PDF (optional)
ALTER TABLE invoice_lines
  ADD COLUMN IF NOT EXISTS line_total_incl_vat NUMERIC;

COMMENT ON COLUMN invoice_lines.line_total_incl_vat IS 'Line total including VAT when explicitly shown on PDF; null otherwise.';
