# Roles & Permissions

Two roles only: **Admin** and **Read-only**. All permission checks are enforced **server-side**.

## Backend configuration

### Option 1: API keys (simple)

Set in backend `.env`:

- `AUTH_ADMIN_API_KEY` – secret value; when the client sends `Authorization: Bearer <this value>`, the user is treated as **admin**.
- `AUTH_READONLY_API_KEY` – secret value; when the client sends this as Bearer token, the user is **read_only**.

Set in frontend `.env`:

- `NEXT_PUBLIC_API_AUTH_TOKEN` – the token the frontend sends on every API request (use the same value as either admin or readonly key).

### Option 2: Supabase Auth + JWT

1. Set `SUPABASE_JWT_SECRET` in backend (from Supabase: Project Settings → API → JWT Secret).
2. Run migration `docs/migrations/user_roles.sql` to create `user_roles` table.
3. For each Supabase Auth user, insert a row:  
   `INSERT INTO user_roles (user_id, role) VALUES ('<auth.users.id>', 'admin');`  
   or `'read_only'`.
4. Frontend: sign in with Supabase Auth; the app will use `session.access_token` as the Bearer token. No need for `NEXT_PUBLIC_API_AUTH_TOKEN` when signed in.

## Permissions

| Action | Admin | Read-only |
|--------|--------|-----------|
| View invoices, mismatches, disputes, price history, supplier details | ✓ | ✓ |
| Approve/reject price records, create/edit price records | ✓ | ✗ |
| Resolve invoice mismatches, change invoice status, approve invoices | ✓ | ✗ |
| Configure suppliers, integration, export CSV, retry CPM sync | ✓ | ✗ |

## Endpoints

- **GET /api/v1/auth/me** – returns `{ user_id, role }` for the current token (used by frontend to show/hide Admin UI).
- All **GET** invoice/validation endpoints require a valid token (either role).
- **POST/PATCH/DELETE** and export/privileged endpoints require **Admin** (403 for read_only).
