#!/bin/bash
SUPABASE_URL=$(grep SUPABASE_URL /var/www/ics/.env | head -1 | cut -d= -f2)
SERVICE_KEY=$(grep SUPABASE_SERVICE_ROLE_KEY /var/www/ics/.env | cut -d= -f2)

echo "=== Query users with email filter ==="
curl -s "${SUPABASE_URL}/rest/v1/users?select=id,email,role,password_hash&email=eq.admin@ics.com&limit=1" \
  -H "apikey: ${SERVICE_KEY}" \
  -H "Authorization: Bearer ${SERVICE_KEY}"
echo ""

echo ""
echo "=== Login test with response details ==="
curl -s -w "\nHTTP_CODE: %{http_code}\n" -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@ics.com","password":"admin123"}'
echo ""
