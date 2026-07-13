#!/bin/bash
# Test db.py query from inside Docker container
docker exec invoice-processor python3 -c "
import sys
sys.path.insert(0, '/app')
from backend.db import db
result = db.get_table('users').select('id,email,role').eq('email', 'admin@ics.com').limit(1).execute()
print('Result data:', result.data)
print('Count:', result.count)
if result.data:
    print('First user:', result.data[0])
else:
    print('NO USER FOUND')
"
