-- Unified audit_log schema for invoice processor.
-- Canonical columns: id, entity_type, entity_id, action, before_json, after_json, performed_by, performed_at, note.
-- Run in Supabase SQL editor. Existing "details" column kept for backward compatibility; new code uses before_json/after_json.

-- Add new columns if missing
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS before_json JSONB;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS after_json JSONB;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS note TEXT;

-- Ensure primary columns exist (some setups may have different names)
-- If your table uses action_type/table_name/record_id/action_details/user_id/created_at, consider renaming or adding views.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_log' AND column_name = 'entity_type') THEN
    ALTER TABLE audit_log ADD COLUMN entity_type TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_log' AND column_name = 'entity_id') THEN
    ALTER TABLE audit_log ADD COLUMN entity_id TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_log' AND column_name = 'action') THEN
    ALTER TABLE audit_log ADD COLUMN action TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_log' AND column_name = 'performed_by') THEN
    ALTER TABLE audit_log ADD COLUMN performed_by TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_log' AND column_name = 'performed_at') THEN
    ALTER TABLE audit_log ADD COLUMN performed_at TIMESTAMPTZ DEFAULT NOW();
  END IF;
END $$;

COMMENT ON COLUMN audit_log.before_json IS 'State before action (for updates/deletes)';
COMMENT ON COLUMN audit_log.after_json IS 'State after action or payload (e.g. details)';
COMMENT ON COLUMN audit_log.note IS 'Optional human-readable note';
