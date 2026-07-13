#!/bin/bash
# Test login
echo '{"email":"admin@ics.com","password":"admin123"}' > /tmp/login.json
echo "Request body:"
cat /tmp/login.json
echo ""
echo "Response:"
curl -sv -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d @/tmp/login.json 2>&1
echo ""
