#!/bin/bash
# Test PostgREST access to users table
SUPABASE_URL=$(grep SUPABASE_URL /var/www/ics/.env | head -1 | cut -d= -f2)
SERVICE_KEY=$(grep SUPABASE_SERVICE_ROLE_KEY /var/www/ics/.env | cut -d= -f2)

echo "URL: $SUPABASE_URL"
echo "KEY: ${SERVICE_KEY:0:15}..."

echo ""
echo "=== Users table ==="
curl -s "${SUPABASE_URL}/rest/v1/users?select=id,email,role&limit=5" \
  -H "apikey: ${SERVICE_KEY}" \
  -H "Authorization: Bearer ${SERVICE_KEY}"
echo ""

echo ""
echo "=== Invoices count ==="
curl -s "${SUPABASE_URL}/rest/v1/invoices?select=id&limit=3" \
  -H "apikey: ${SERVICE_KEY}" \
  -H "Authorization: Bearer ${SERVICE_KEY}" \
  | python3 -c "import sys,json; data=json.load(sys.stdin); print(f'Got {len(data)} invoices')"
echo ""
