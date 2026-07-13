-- Users table for simple JWT authentication
-- Run this in the Supabase Dashboard SQL Editor:
-- https://supabase.com/dashboard/project/xcnwbfmoxqacpdscgaef/sql/new

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'read_only' CHECK (role IN ('admin', 'read_only')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access" ON public.users
  FOR ALL USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);

-- Seed admin user: admin@ics.com / admin123
-- bcrypt hash of 'admin123'
INSERT INTO public.users (email, password_hash, role)
VALUES (
  'admin@ics.com',
  '$2b$12$4SLpZKJvKPjecFvzAUEtt.BBAwRIbncddcNw3Urg8iOKnbjeLvgWi',
  'admin'
) ON CONFLICT (email) DO NOTHING;
