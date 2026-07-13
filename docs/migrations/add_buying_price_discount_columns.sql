-- Phase 2: Discount-aware price validation
-- Add list price, discount %, and effective (discounted) unit price to buying_price_records.
-- effective_unit_price is the single source for "price to compare" in validation.

-- Add columns if missing
ALTER TABLE buying_price_records
  ADD COLUMN IF NOT EXISTS list_unit_price NUMERIC;

ALTER TABLE buying_price_records
  ADD COLUMN IF NOT EXISTS discount_percentage NUMERIC;

ALTER TABLE buying_price_records
  ADD COLUMN IF NOT EXISTS effective_unit_price NUMERIC;

-- Backfill: for all rows where any new column is null, set from unit_price
UPDATE buying_price_records
SET
  list_unit_price = COALESCE(list_unit_price, unit_price),
  discount_percentage = COALESCE(discount_percentage, 0),
  effective_unit_price = COALESCE(effective_unit_price, unit_price)
WHERE list_unit_price IS NULL OR discount_percentage IS NULL OR effective_unit_price IS NULL;

COMMENT ON COLUMN buying_price_records.list_unit_price IS 'List (pre-discount) unit price';
COMMENT ON COLUMN buying_price_records.discount_percentage IS 'Discount percentage (0-100). Null treated as 0.';
COMMENT ON COLUMN buying_price_records.effective_unit_price IS 'Price used for validation: list * (1 - discount/100) or stored value';
