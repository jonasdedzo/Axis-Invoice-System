with open("/var/www/ics/patches/start.sh", "r") as f:
    content = f.read()

# Use exact string from check_startsh.py output
old = "location /ics {\n            proxy_pass http://frontend;\n            proxy_http_version 1.1;\n            proxy_set_header Upgrade \\$http_upgrade;\n            proxy_set_header Connection 'upgrade';\n            proxy_set_header Host \\$host;\n            proxy_set_header X-Real-IP \\$remote_addr;\n            proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;\n            proxy_set_header X-Forwarded-Proto \\$scheme;\n            proxy_cache_bypass \\$http_upgrade;\n        }"

new = (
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
    "        location /ics {\n"
    "            proxy_pass http://frontend;\n"
    "            proxy_http_version 1.1;\n"
    "            proxy_set_header Upgrade \\$http_upgrade;\n"
    "            proxy_set_header Connection 'upgrade';\n"
    "            proxy_set_header Host \\$host;\n"
    "            proxy_set_header X-Real-IP \\$remote_addr;\n"
    "            proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;\n"
    "            proxy_set_header X-Forwarded-Proto \\$scheme;\n"
    "            proxy_cache_bypass \\$http_upgrade;\n\n"
    "            # Inject theme CSS + JS into every HTML response\n"
    "            sub_filter '</head>' '<link rel=\"stylesheet\" href=\"/ics/theme-override.css\"><script src=\"/ics/theme-sync.js\"></script></head>';\n"
    "            sub_filter_once on;\n"
    "            sub_filter_types text/html;\n"
    "            proxy_set_header Accept-Encoding \"\";\n"
    "        }"
)

if old in content:
    content = content.replace(old, new, 1)
    with open("/var/www/ics/patches/start.sh", "w") as f:
        f.write(content)
    print("SUCCESS")
else:
    print("FAIL - pattern not found")
    idx = content.find("location /ics {")
    print(repr(content[idx:idx+400]))
