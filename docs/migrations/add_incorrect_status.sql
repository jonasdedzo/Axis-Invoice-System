-- Add 'incorrect' as a valid invoice status
-- This migration adds 'incorrect' to the invoice status enum type.

-- Step 1: Find the enum type name for the status column
-- Run this query to find the enum type name:
/*
SELECT 
    t.typname as enum_type_name
FROM pg_type t 
JOIN pg_enum e ON t.oid = e.enumtypid 
JOIN pg_attribute a ON a.atttypid = t.oid
JOIN pg_class c ON c.oid = a.attrelid
WHERE c.relname = 'invoices' AND a.attname = 'status'
GROUP BY t.typname;
*/

-- Step 2: Add 'incorrect' to the enum type
-- Replace 'invoice_status' below with the actual enum type name from Step 1
-- Common enum type names: invoice_status, status_enum, invoice_status_enum

-- Option A: If you know the enum type name is 'invoice_status' (most common):
DO $$
BEGIN
    -- Check if 'incorrect' value already exists
    IF NOT EXISTS (
        SELECT 1 FROM pg_enum 
        WHERE enumlabel = 'incorrect' 
        AND enumtypid = (SELECT oid FROM pg_type WHERE typname = 'invoice_status')
    ) THEN
        ALTER TYPE invoice_status ADD VALUE 'incorrect';
    END IF;
END $$;

-- Option B: If your enum type has a different name, replace 'invoice_status' above with your enum type name
-- For example, if it's 'status_enum':
-- DO $$
-- BEGIN
--     IF NOT EXISTS (
--         SELECT 1 FROM pg_enum 
--         WHERE enumlabel = 'incorrect' 
--         AND enumtypid = (SELECT oid FROM pg_type WHERE typname = 'status_enum')
--     ) THEN
--         ALTER TYPE status_enum ADD VALUE 'incorrect';
--     END IF;
-- END $$;

-- Update the column comment
COMMENT ON COLUMN invoices.status IS 'Invoice status: received, parsed, validated, needs_review, approved, closed, incorrect';
