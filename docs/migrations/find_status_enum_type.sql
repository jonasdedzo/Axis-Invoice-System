-- Helper query to find the enum type name for the invoices.status column
-- Run this first to determine what enum type is used, then update add_incorrect_status.sql accordingly

SELECT 
    t.typname as enum_type_name,
    string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) as existing_values
FROM pg_type t 
JOIN pg_enum e ON t.oid = e.enumtypid 
JOIN pg_attribute a ON a.atttypid = t.oid
JOIN pg_class c ON c.oid = a.attrelid
WHERE c.relname = 'invoices' AND a.attname = 'status'
GROUP BY t.typname;

-- This will show you:
-- 1. The enum type name (e.g., 'invoice_status')
-- 2. All existing enum values (e.g., 'received, parsed, validated, needs_review, approved, closed')
