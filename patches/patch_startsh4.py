with open("/var/www/ics/patches/start.sh", "r") as f:
    content = f.read()

# Find and fix the sub_filter line - replace single quotes in JS with \x27
# so nginx doesn't get confused by unbalanced quotes
old_line = "sub_filter '<head>' '<head>"
idx = content.find(old_line)
if idx == -1:
    print("FAIL: old sub_filter not found")
    exit(1)

# Find end of sub_filter directive (ends with ';')
end_idx = content.find(";\n", idx)
old_sub_filter = content[idx:end_idx+2]

# Build new sub_filter with JS single quotes replaced by \x27
inline_script = (
    "(function(){"
    "var t=localStorage.getItem(\\x27axis-theme\\x27)||\\x27dark\\x27;"
    "document.documentElement.setAttribute(\\x27data-theme\\x27,t);"
    "if(t===\\x27dark\\x27){document.documentElement.classList.add(\\x27dark\\x27);}"
    "else{document.documentElement.classList.remove(\\x27dark\\x27);}"
    "setInterval(function(){"
    "var c=localStorage.getItem(\\x27axis-theme\\x27)||\\x27dark\\x27;"
    "var e=document.documentElement.getAttribute(\\x27data-theme\\x27);"
    "if(c!==e){"
    "document.documentElement.setAttribute(\\x27data-theme\\x27,c);"
    "if(c===\\x27dark\\x27){document.documentElement.classList.add(\\x27dark\\x27);}"
    "else{document.documentElement.classList.remove(\\x27dark\\x27);}"
    "}"
    "},1500);"
    "window.addEventListener(\\x27storage\\x27,function(ev){"
    "if(ev.key===\\x27axis-theme\\x27&&ev.newValue){"
    "document.documentElement.setAttribute(\\x27data-theme\\x27,ev.newValue);"
    "if(ev.newValue===\\x27dark\\x27){document.documentElement.classList.add(\\x27dark\\x27);}"
    "else{document.documentElement.classList.remove(\\x27dark\\x27);}"
    "}"
    "});"
    "})();"
)

new_sub_filter = (
    "sub_filter '<head>' '<head>"
    "<link rel=\"stylesheet\" href=\"/ics/theme-override.css\">"
    "<script>" + inline_script + "</script>';\n"
)

content = content.replace(old_sub_filter, new_sub_filter, 1)
with open("/var/www/ics/patches/start.sh", "w") as f:
    f.write(content)
print("SUCCESS")
# verify
idx2 = content.find("sub_filter '<head>'")
print("Preview:", repr(content[idx2:idx2+200]))
