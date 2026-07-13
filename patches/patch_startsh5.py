with open("/var/www/ics/patches/start.sh", "r") as f:
    content = f.read()

# 1. Remove the custom nginx alias blocks for theme files (Next.js public/ serves them correctly)
old_alias = (
    "# Serve theme files from mounted public folder\n"
    "        location = /ics/theme-override.css {\n"
    "            alias /app/frontend/public/theme-override.css;\n"
    "            add_header Content-Type text/css;\n"
    "            add_header Cache-Control \"no-cache\";\n"
    "        }\n"
    "        location = /ics/theme-sync.js {\n"
    "            alias /app/frontend/public/theme-sync.js;\n"
    "            add_header Content-Type application/javascript;\n"
    "            add_header Cache-Control \"no-cache\";\n"
    "        }\n\n"
)
if old_alias in content:
    content = content.replace(old_alias, "", 1)
    print("Removed alias blocks")
else:
    print("alias blocks not found - checking...")
    idx = content.find("alias /app/frontend")
    print(repr(content[max(0,idx-100):idx+200]))

# 2. Fix sub_filter: just inject <link> and <script src> - let Next.js serve the files
# Remove old broken sub_filter line
import re
# Find sub_filter line and replace
old_pattern = "sub_filter '<head>' '<head>"
idx = content.find(old_pattern)
if idx != -1:
    end = content.find(";\n", idx)
    old_sf = content[idx:end+2]
    new_sf = (
        "sub_filter '<head>' '<head>"
        "<link rel=\"stylesheet\" href=\"/ics/theme-override.css\">"
        "<script src=\"/ics/theme-sync.js\"></script>';\n"
    )
    content = content.replace(old_sf, new_sf, 1)
    print("Fixed sub_filter")
else:
    print("sub_filter not found")

with open("/var/www/ics/patches/start.sh", "w") as f:
    f.write(content)
print("Done")
