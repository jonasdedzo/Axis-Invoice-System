with open("/var/www/ics/docker-compose.yml", "r") as f:
    content = f.read()

# Add start.sh and public file mounts after the ThemeSync line
old = "      - ./patches/frontend/components/ThemeSync.tsx:/app/frontend/components/ThemeSync.tsx:ro"
add = (
    "\n      - ./patches/start.sh:/app/start.sh:ro"
    "\n      - ./patches/frontend/public/theme-sync.js:/app/frontend/public/theme-sync.js:ro"
    "\n      - ./patches/frontend/public/theme-override.css:/app/frontend/public/theme-override.css:ro"
)

if old in content:
    content = content.replace(old, old + add, 1)
    with open("/var/www/ics/docker-compose.yml", "w") as f:
        f.write(content)
    print("SUCCESS")
else:
    print("FAIL")
