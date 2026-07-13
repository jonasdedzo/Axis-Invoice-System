-- Phase 2: Manual invoice approval
-- Add columns to invoices for approved state and audit.
-- Run this in your Supabase SQL editor if the columns do not exist.

-- approved_at: when the invoice was approved for payment
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- approved_by: optional user or system identifier who approved
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS approved_by TEXT;

-- Ensure status allows 'approved' (if you use an enum, add the value)
-- If status is a text column, no change needed.

COMMENT ON COLUMN invoices.approved_at IS 'Set when invoice is approved for payment (Phase 2)';
COMMENT ON COLUMN invoices.approved_by IS 'User or system that approved the invoice';
