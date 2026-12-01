# 我家用的现成模型和材质（Poly Haven，CC0）：下到 art/home/polyhaven/<id>/（glTF + 贴图，1k；材质是 jpg）。
# python3 scripts/home/fetch-polyhaven.py model:<id> ... tex:<id> ...   已经有的跳过。
import json, os, sys, urllib.request
OUT = 'art/home/polyhaven'
UA = {'User-Agent': 'asset-fetch'}
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()
def save(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0: return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for k in range(4):
        try:
            open(path, 'wb').write(get(url)); return
        except Exception as e:
            if k == 3: raise
for a in sys.argv[1:]:
    kind, id = a.split(':')
    res = '1k' if ':' not in id else id
    files = json.loads(get(f'https://api.polyhaven.com/files/{id}'))
    d = f'{OUT}/{id}'
    if kind == 'model':
        if 'gltf' not in files: print(id, 'has no glTF, skipped', list(files)); continue
        g = files['gltf']['1k']['gltf']
        save(g['url'], f'{d}/{id}.gltf')
        for rel, f in g.get('include', {}).items(): save(f['url'], f'{d}/{rel}')
    else:
        if 'Diffuse' not in files and 'col_1' in files: files['Diffuse'] = files['col_1']   # 有几种颜色的布料：取第一种
        for m, key in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('Rough', 'rough'), ('arm', 'arm')):
            if m in files and '2k' in files[m] and 'jpg' in files[m]['2k']: save(files[m]['2k']['jpg']['url'], f'{d}/{id}_{key}.jpg')
    print(id, sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(d) for f in fs) // 1024, 'KB', flush=True)
