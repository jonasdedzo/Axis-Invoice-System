with open("/var/www/ics/docker-compose.yml", "r") as f:
    content = f.read()

old = "      - ./patches/api/v1/endpoints/invoice.py:/app/backend/api/v1/endpoints/invoice.py:ro"
add = (
    "\n      - ./patches/frontend/app/globals.css:/app/frontend/app/globals.css:ro"
    "\n      - ./patches/frontend/app/layout.tsx:/app/frontend/app/layout.tsx:ro"
    "\n      - ./patches/frontend/components/ThemeSync.tsx:/app/frontend/components/ThemeSync.tsx:ro"
)

if old in content:
    content = content.replace(old, old + add, 1)
    with open("/var/www/ics/docker-compose.yml", "w") as f:
        f.write(content)
    print("Updated successfully")
else:
    print("Pattern not found")
    print(repr(content[900:1300]))
