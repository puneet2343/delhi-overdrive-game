"""Download Sketchfab models (glb preferred) with licence check. Usage: python -I tools/sketchfab_get.py name=uid ..."""
import json, sys, os, urllib.request
sys.stdout.reconfigure(encoding='utf-8')
TOKEN = open('.sketchfab-token').read().strip()
OK = {'CC Attribution', 'CC0 Public Domain', 'Public Domain', 'CC Attribution-ShareAlike'}
def req(u, auth=False):
    h = {'User-Agent': 'game-dev-client'}
    if auth: h['Authorization'] = 'Token ' + TOKEN
    return urllib.request.urlopen(urllib.request.Request(u, headers=h), timeout=120)
credits = json.load(open('data/sketchfab_raw/credits.json', encoding='utf-8')) if os.path.exists('data/sketchfab_raw/credits.json') else {}
for arg in sys.argv[1:]:
    name, uid = arg.split('=')
    info = json.load(req(f'https://api.sketchfab.com/v3/models/{uid}'))
    lic = (info.get('license') or {}).get('label', '?')
    if lic not in OK: print('SKIP licence', name, lic); continue
    dl = json.load(req(f'https://api.sketchfab.com/v3/models/{uid}/download', auth=True))
    kind = 'glb' if 'glb' in dl else 'gltf'
    url = dl[kind]['url']
    data = req(url).read()
    os.makedirs('data/sketchfab_raw', exist_ok=True)
    out = f'data/sketchfab_raw/{name}.' + ('glb' if kind == 'glb' else 'zip')
    open(out, 'wb').write(data)
    credits[name] = {'title': info['name'], 'author': info['user']['displayName'] or info['user']['username'], 'url': info['viewerUrl'], 'license': lic,
                     'faces': info.get('faceCount'), 'anims': info.get('animationCount')}
    print('OK', name, kind, round(len(data)/1e6, 1), 'MB', lic, info['user']['username'])
json.dump(credits, open('data/sketchfab_raw/credits.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
