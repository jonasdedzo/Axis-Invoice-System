with open("/var/www/ics/patches/start.sh", "r") as f:
    content = f.read()

old = """        # Frontend under /ics path (Next.js basePath = /ics)
        location /ics {
            proxy_pass http://frontend;
            proxy_http_version 1.1;
            proxy_set_header Upgrade \\$http_upgrade;
            proxy_set_header Connection 'upgrade';
            proxy_set_header Host \\$host;
            proxy_set_header X-Real-IP \\$remote_addr;
            proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;     
            proxy_set_header X-Forwarded-Proto \\$scheme;
            proxy_cache_bypass \\$http_upgrade;
        }"""

new = """        # Serve theme override CSS and JS from mounted public folder
        location = /ics/theme-override.css {
            alias /app/frontend/public/theme-override.css;
            add_header Content-Type text/css;
            add_header Cache-Control "no-cache";
        }
        location = /ics/theme-sync.js {
            alias /app/frontend/public/theme-sync.js;
            add_header Content-Type application/javascript;
            add_header Cache-Control "no-cache";
        }

        # Frontend under /ics path (Next.js basePath = /ics)
        location /ics {
            proxy_pass http://frontend;
            proxy_http_version 1.1;
            proxy_set_header Upgrade \\$http_upgrade;
            proxy_set_header Connection 'upgrade';
            proxy_set_header Host \\$host;
            proxy_set_header X-Real-IP \\$remote_addr;
            proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto \\$scheme;
            proxy_cache_bypass \\$http_upgrade;

            # Inject theme sync script and CSS override into HTML responses
            sub_filter '</head>' '<link rel="stylesheet" href="/ics/theme-override.css"><script src="/ics/theme-sync.js"></script></head>';
            sub_filter_once on;
            sub_filter_types text/html;
            proxy_set_header Accept-Encoding "";
        }"""

if old in content:
    content = content.replace(old, new, 1)
    with open("/var/www/ics/patches/start.sh", "w") as f:
        f.write(content)
    print("Updated start.sh successfully")
else:
    # try without trailing spaces
    print("Pattern not found, trying fuzzy match...")
    idx = content.find("location /ics {")
    print(repr(content[idx-100:idx+300]))
