import json, collections

with open('/tmp/inv.json') as f:
    d = json.load(f)

c = collections.Counter(r.get('status','?') for r in d)
n_null_supplier = sum(1 for r in d if not r.get('supplier_name'))
n_null_inv = sum(1 for r in d if not r.get('invoice_number'))
n_null_date = sum(1 for r in d if not r.get('invoice_date'))
n_null_total = sum(1 for r in d if r.get('total_amount') is None)
received_with_path = sum(1 for r in d if r.get('status')=='received' and r.get('storage_path'))
received_no_path = sum(1 for r in d if r.get('status')=='received' and not r.get('storage_path'))

print(f"Total: {len(d)}")
print(f"Status counts: {dict(c)}")
print(f"Null supplier_name: {n_null_supplier}")
print(f"Null invoice_number: {n_null_inv}")
print(f"Null invoice_date: {n_null_date}")
print(f"Null total_amount: {n_null_total}")
print(f"Received WITH storage_path: {received_with_path}")
print(f"Received WITHOUT storage_path: {received_no_path}")

# Show a few received rows
received = [r for r in d if r.get('status')=='received'][:3]
for r in received:
    print(f"  id={r.get('id','')[:8]}... storage_path={r.get('storage_path')}, supplier={r.get('supplier_name')}, created={r.get('created_at','')[:10]}")
