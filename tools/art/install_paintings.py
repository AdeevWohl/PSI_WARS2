"""
Install the owner's paintings (December 2026 set) as card art, each at its own proportions.

    python tools/art/install_paintings.py "<folder with the paintings>"

tools/art/paintings.json maps card id -> file name. Masters go to art/masters/cards/<ID>.jpg, cards.json is
pointed at them, and installed.json marks them as full illustrations. Then run `npm run assets:build`.
"""
import json
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
SRC = sys.argv[1]
files = json.load(open(os.path.join(HERE, 'paintings.json'), encoding='utf8'))
cards_path = os.path.join(ROOT, 'data', 'cards.json')
data = json.load(open(cards_path, encoding='utf8'))
by_id = {c['id']: c for c in data['cards']}
inst_path = os.path.join(HERE, 'installed.json')
installed = json.load(open(inst_path, encoding='utf8')) if os.path.exists(inst_path) else {}
for cid, f in files.items():
    src = os.path.join(ROOT, f) if f.startswith('art/') else os.path.join(SRC, f)
    im = Image.open(src).convert('RGB')
    im.save(os.path.join(ROOT, 'art', 'masters', 'cards', f'{cid}.jpg'), quality=92)
    by_id[cid]['art'] = f'cards/{cid}'
    by_id[cid]['artSource'] = ('ai: ' if f.startswith('art/') else 'painting: ') + os.path.basename(f)
    installed[cid] = {'source': f, 'fullIllustration': True}
json.dump(data, open(cards_path, 'w', encoding='utf8'), indent=1, ensure_ascii=False)
json.dump(installed, open(inst_path, 'w', encoding='utf8'), indent=1)
print(len(files), 'installed; cards without art:', [c['name'] for c in data['cards'] if not c.get('art')])
