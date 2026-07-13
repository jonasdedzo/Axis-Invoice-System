#!/bin/bash
echo '{"email":"admin@ics.com","password":"admin123"}' > /tmp/login.json
RESP=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d @/tmp/login.json)
echo "Login response: $RESP"
