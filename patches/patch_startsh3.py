with open("/var/www/ics/patches/start.sh", "r") as f:
    content = f.read()

# Replace sub_filter to inject INLINE script at <head> opening instead of </head>
# Inline script runs synchronously before anything else - no flash, no race condition
old = (
    "            sub_filter '</head>' '<link rel=\"stylesheet\" href=\"/ics/theme-override.css\">"
    "<script src=\"/ics/theme-sync.js\"></script></head>';\n"
    "            sub_filter_once on;\n"
    "            sub_filter_types text/html;"
)

inline_script = (
    "(function(){"
    "var t=localStorage.getItem('axis-theme')||'dark';"
    "document.documentElement.setAttribute('data-theme',t);"
    "if(t==='dark'){document.documentElement.classList.add('dark');}"
    "else{document.documentElement.classList.remove('dark');}"
    "setInterval(function(){"
    "var c=localStorage.getItem('axis-theme')||'dark';"
    "var e=document.documentElement.getAttribute('data-theme');"
    "if(c!==e){"
    "document.documentElement.setAttribute('data-theme',c);"
    "if(c==='dark'){document.documentElement.classList.add('dark');}"
    "else{document.documentElement.classList.remove('dark');}"
    "}"
    "},1500);"
    "window.addEventListener('storage',function(ev){"
    "if(ev.key==='axis-theme'&&ev.newValue){"
    "document.documentElement.setAttribute('data-theme',ev.newValue);"
    "if(ev.newValue==='dark'){document.documentElement.classList.add('dark');}"
    "else{document.documentElement.classList.remove('dark');}"
    "}"
    "});"
    "})();"
)

new = (
    "            sub_filter '<head>' '<head>"
    "<link rel=\"stylesheet\" href=\"/ics/theme-override.css\">"
    "<script>" + inline_script + "</script>';\n"
    "            sub_filter_once on;\n"
    "            sub_filter_types text/html;"
)

if old in content:
    content = content.replace(old, new, 1)
    with open("/var/www/ics/patches/start.sh", "w") as f:
        f.write(content)
    print("SUCCESS")
else:
    print("FAIL - pattern not found")
    idx = content.find("sub_filter '")
    print(repr(content[idx:idx+300]))
