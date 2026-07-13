#!/bin/bash
# Debug PostgREST access
SUPABASE_URL=$(grep SUPABASE_URL /var/www/ics/.env | head -1 | cut -d= -f2)
SERVICE_KEY=$(grep SUPABASE_SERVICE_ROLE_KEY /var/www/ics/.env | cut -d= -f2)

echo "Testing PostgREST with verbose output..."
curl -sv "${SUPABASE_URL}/rest/v1/users?select=id,email,role&limit=3" \
  -H "apikey: ${SERVICE_KEY}" \
  -H "Authorization: Bearer ${SERVICE_KEY}" 2>&1
