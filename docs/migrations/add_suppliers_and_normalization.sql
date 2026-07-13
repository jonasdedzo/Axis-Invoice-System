-- Phase 2: Supplier normalization
-- One normalized name per supplier; aliases map to that name.

-- Suppliers reference table
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_name TEXT NOT NULL UNIQUE,
  display_name TEXT
);

-- Aliases: each row maps an alias (or the canonical name) to the supplier's normalized_name.
-- Match is case-insensitive; store as given for display.
CREATE TABLE IF NOT EXISTS supplier_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  alias TEXT NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_supplier_aliases_lower ON supplier_aliases (LOWER(TRIM(alias)));

-- Seed known suppliers and aliases (normalized_name = canonical; alias can be variant)
INSERT INTO suppliers (id, normalized_name, display_name) VALUES
  (gen_random_uuid(), 'Alpine', NULL),
  (gen_random_uuid(), 'MG development', NULL),
  (gen_random_uuid(), 'Sonova', NULL),
  (gen_random_uuid(), 'Ascon', NULL),
  (gen_random_uuid(), 'Ewanto', NULL),
  (gen_random_uuid(), 'MyScondEar', NULL),
  (gen_random_uuid(), 'CoolSafety', NULL),
  (gen_random_uuid(), 'Audinell', NULL),
  (gen_random_uuid(), 'Bernafon', NULL),
  (gen_random_uuid(), 'Duraxx', NULL),
  (gen_random_uuid(), 'GN Hearing', NULL),
  (gen_random_uuid(), 'Oticon', NULL),
  (gen_random_uuid(), 'Phonak', NULL),
  (gen_random_uuid(), 'Sivantos', NULL),
  (gen_random_uuid(), 'Starkey', NULL),
  (gen_random_uuid(), 'Widex', NULL),
  (gen_random_uuid(), 'unitron', NULL),
  (gen_random_uuid(), 'Private Uafhængige', NULL)
ON CONFLICT (normalized_name) DO NOTHING;

-- Insert aliases: canonical name + known variants per supplier
INSERT INTO supplier_aliases (supplier_id, alias)
SELECT id, normalized_name FROM suppliers
ON CONFLICT (alias) DO NOTHING;

INSERT INTO supplier_aliases (supplier_id, alias)
SELECT id, 'Sivantos A/S' FROM suppliers WHERE normalized_name = 'Sivantos'
ON CONFLICT (alias) DO NOTHING;

INSERT INTO supplier_aliases (supplier_id, alias)
SELECT id, 'Ib Trading ApS' FROM suppliers WHERE normalized_name = 'Private Uafhængige'
ON CONFLICT (alias) DO NOTHING;

-- Optional: store raw extracted supplier on invoice for audit
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS supplier_raw_extracted TEXT;

COMMENT ON COLUMN invoices.supplier_raw_extracted IS 'Supplier name as extracted from PDF before normalization; for audit.';
