import sys, time
sys.path.insert(0, '.')
from app.services.place_naming import _fetch_overpass_data, _save_cache, _cache_key

# Retry Thakurli up to 3 times
for attempt in range(1, 4):
    sys.stderr.write(f"\n=== Thakurli attempt {attempt} ===\n"); sys.stderr.flush()
    data = _fetch_overpass_data(19.2227, 73.1104, 3.0, "en")
    sys.stderr.write(f"success={data.get('success')} url={data.get('url','?')} elapsed={data.get('elapsed_ms')}ms\n")
    if data.get('success'):
        sys.stderr.write(f"places={len(data.get('places',[]))} boundaries={len(data.get('boundaries',[]))} landmarks={len(data.get('landmarks',[]))} roads={len(data.get('roads',[]))}\n")
        sys.stderr.write(f"Sample: {[p['name'] for p in data.get('places',[])[:5]]}\n")
        _save_cache(_cache_key(19.2227, 73.1104, 3.0, 'en'), data)
        break
    sys.stderr.write(f"Failed: {data.get('error')}\n"); sys.stderr.flush()
    time.sleep(5)

# Also run Dharavi warm cache check
sys.stderr.write("\n=== Dharavi (should be cached) ===\n"); sys.stderr.flush()
from app.services.place_naming import _load_cache
c = _load_cache(_cache_key(19.0423, 72.8569, 3.0, 'en'))
if c:
    sys.stderr.write(f"Cache HIT: {c.get('count')} items\n")
else:
    sys.stderr.write("Cache MISS\n")
sys.stderr.flush()
