-- Roles & Permissions: two roles only (admin, read_only).
-- user_id matches Supabase Auth user id (auth.users.id) when using JWT auth.
-- Insert admin users after creating them in Supabase Auth, e.g.:
--   INSERT INTO user_roles (user_id, role) VALUES ('uuid-from-supabase-auth', 'admin');

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'read_only')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role);

COMMENT ON TABLE user_roles IS 'Maps user id (e.g. Supabase Auth sub) to role for API permission checks';
