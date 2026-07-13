-- Freight amount (invoiced) and custom note per invoice.
-- freight/frieght: amount invoiced for freight; can be set from PDF or edited on review.
-- custom_note: free-form note for the invoice.

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS frieght_amount NUMERIC;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS custom_note TEXT;

COMMENT ON COLUMN invoices.frieght_amount IS 'Freight amount as shown on invoice (or entered on review).';
COMMENT ON COLUMN invoices.custom_note IS 'Custom note for this invoice (reviewer comments, etc.).';
