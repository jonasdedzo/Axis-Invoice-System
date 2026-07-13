-- ============================================================
-- Migration: Fix missing audit_log columns + column type fix
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard
-- Project: xcnwbfmoxqacpdscgaef
-- ============================================================

-- 1. audit_log: add missing columns
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS before_json JSONB;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS after_json  JSONB;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS note        TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS entity_type TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS entity_id   TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS action      TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS performed_by TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS performed_at TIMESTAMPTZ DEFAULT NOW();

-- 2. buying_price_records: if approved_by / created_by / updated_by exist as UUID, cast to TEXT
DO $$
DECLARE
  col_type TEXT;
BEGIN
  -- approved_by
  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'buying_price_records' AND column_name = 'approved_by';
  IF col_type = 'uuid' THEN
    ALTER TABLE buying_price_records ALTER COLUMN approved_by TYPE TEXT USING approved_by::TEXT;
  ELSIF col_type IS NULL THEN
    ALTER TABLE buying_price_records ADD COLUMN approved_by TEXT;
  END IF;

  -- approved_at
  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'buying_price_records' AND column_name = 'approved_at';
  IF col_type IS NULL THEN
    ALTER TABLE buying_price_records ADD COLUMN approved_at TIMESTAMPTZ;
  END IF;

  -- created_by
  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'buying_price_records' AND column_name = 'created_by';
  IF col_type = 'uuid' THEN
    ALTER TABLE buying_price_records ALTER COLUMN created_by TYPE TEXT USING created_by::TEXT;
  ELSIF col_type IS NULL THEN
    ALTER TABLE buying_price_records ADD COLUMN created_by TEXT;
  END IF;

  -- updated_by
  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'buying_price_records' AND column_name = 'updated_by';
  IF col_type = 'uuid' THEN
    ALTER TABLE buying_price_records ALTER COLUMN updated_by TYPE TEXT USING updated_by::TEXT;
  ELSIF col_type IS NULL THEN
    ALTER TABLE buying_price_records ADD COLUMN updated_by TEXT;
  END IF;
END $$;

-- 3. invoices: if approved_by exists as UUID, cast to TEXT
DO $$
DECLARE col_type TEXT;
BEGIN
  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'approved_by';
  IF col_type = 'uuid' THEN
    ALTER TABLE invoices ALTER COLUMN approved_by TYPE TEXT USING approved_by::TEXT;
  ELSIF col_type IS NULL THEN
    ALTER TABLE invoices ADD COLUMN approved_by TEXT;
  END IF;

  SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'approved_at';
  IF col_type IS NULL THEN
    ALTER TABLE invoices ADD COLUMN approved_at TIMESTAMPTZ;
  END IF;
END $$;

-- 4. Notify PostgREST to reload schema cache
NOTIFY pgrst, 'reload schema';

SELECT 'Migration complete ✅' AS result;
