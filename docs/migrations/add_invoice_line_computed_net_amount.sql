-- Phase 2: Net amount correctness
-- computed_net_amount = quantity × unit_price × (1 - discount/100) for comparison/display only.
-- Always labeled as "Calculated" in UI; never shown as authoritative "net amount" without label.

ALTER TABLE invoice_lines
  ADD COLUMN IF NOT EXISTS computed_net_amount NUMERIC;

COMMENT ON COLUMN invoice_lines.computed_net_amount IS 'Calculated: quantity * unit_price * (1 - discount/100). For display only, labeled as Calculated.';
