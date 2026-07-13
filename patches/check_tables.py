import urllib.request, json
r = urllib.request.urlopen("http://167.99.94.234:3001/")
d = json.loads(r.read())
tables = list(d.get("definitions", {}).keys())
print("All tables:", tables)
print("Price related:", [t for t in tables if "price" in t.lower()])
