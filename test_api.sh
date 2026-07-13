#!/bin/bash
# Test ICS API endpoints

# Login
echo '{"email":"admin@ics.com","password":"admin123"}' > /tmp/login.json
TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d @/tmp/login.json | python3 -c "import sys,json; print(json.load(sys.stdin).get('access_token','NO_TOKEN'))")

echo "TOKEN: ${TOKEN:0:20}..."

# Test /health
echo ""
echo "=== Health ==="
curl -s http://localhost:8080/health
echo ""

# Test /api/v1/invoices/stats
echo ""
echo "=== Invoice Stats ==="
curl -s http://localhost:8080/api/v1/invoices/stats \
  -H "Authorization: Bearer $TOKEN"
echo ""

# Test /api/v1/invoices (first 2)
echo ""
echo "=== Invoices (first 2) ==="
curl -s "http://localhost:8080/api/v1/invoices?limit=2" \
  -H "Authorization: Bearer $TOKEN" | python3 -c "
import sys,json
data = json.load(sys.stdin)
if isinstance(data, list):
    for inv in data[:2]:
        print(f\"  {inv.get('id','?')[:8]}... | {inv.get('supplier_name','?')} | {inv.get('status','?')}\")
    print(f'  Total: {len(data)} invoices')
else:
    print(data)
"

echo ""
echo "=== Done ==="
