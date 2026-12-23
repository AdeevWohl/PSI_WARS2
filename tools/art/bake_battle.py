"""
Bake textures for the 3D battle demo into packages/client/public/battle/:
  depth-<ID>.webp   hand-placed depth (white = near) for the living cards, snapped to painted edges
  board-*.webp      stone table: colour, normal, roughness (slow; only with "board" on the command line)
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, map_coordinates, uniform_filter
from scipy.spatial import cKDTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'packages', 'client', 'public', 'battle')
os.makedirs(OUT, exist_ok=True)

from depth_shapes import DEPTH  # noqa: E402


def guided(guide, src, r, eps):
    f = lambda a: uniform_filter(a, 2 * r + 1)
    mi, mp = f(guide), f(src)
    a = (f(guide * src) - mi * mp) / (f(guide * guide) - mi * mi + eps)
    return f(a) * guide + f(mp - a * mi)


for cid, ((top, bottom), shapes) in DEPTH.items():
    im = Image.open(os.path.join(ROOT, 'art', 'masters', 'cards', f'{cid}.jpg')).convert('L')
    w = 384
    h = round(w * im.height / im.width)
    lum = np.asarray(im.resize((w, h), Image.LANCZOS), np.float32) / 255
    base = np.linspace(top, bottom, h)[:, None].repeat(w, 1)
    d = Image.fromarray((base * 255).astype(np.uint8))
    g = ImageDraw.Draw(d)
    for s in shapes:
        v = int(s[1] * 255)
        if s[0] == 'p':
            g.polygon([(x * w, y * h) for x, y in s[2]], fill=v)
        else:
            _, _, cx, cy, rx, ry = s
            g.ellipse([(cx - rx) * w, (cy - ry) * h, (cx + rx) * w, (cy + ry) * h], fill=v)
    a = gaussian_filter(np.asarray(d, np.float32) / 255, 7)
    a = np.clip(guided(lum, a, 9, .004), 0, 1)
    Image.fromarray((gaussian_filter(a, 1.6) * 255).astype(np.uint8)).save(os.path.join(OUT, f'depth-{cid}.webp'), quality=90)

if os.environ.get('SHEET'):  # optional preview, for checking the maps by eye
    S = Image.new('RGB', (12 * 150, -(-len(DEPTH) // 12) * 402))
    for i, c in enumerate(DEPTH):
        at = (i % 12 * 150, i // 12 * 402)
        S.paste(Image.open(os.path.join(ROOT, 'art', 'masters', 'cards', f'{c}.jpg')).convert('RGB').resize((148, 198)), at)
        S.paste(Image.open(os.path.join(OUT, f'depth-{c}.webp')).convert('RGB').resize((148, 198)), (at[0], at[1] + 200))
    S.save(os.environ['SHEET'])
if 'board' not in sys.argv:
    sys.exit()

# ---- board: worn basalt slabs, engraved ring and centre line, windblown sand in the joints
N = 2048
rng = np.random.default_rng(7)


def fbm(scale, octaves=5, seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros((N, N), np.float32)
    amp = 1.0
    tot = 0
    for o in range(octaves):
        n = scale * 2 ** o + 2
        grid = r.random((n, n)).astype(np.float32)
        c = np.linspace(0, n - 2, N)
        yy, xx = np.meshgrid(c, c, indexing='ij')
        out += amp * map_coordinates(grid, [yy, xx], order=1 if o > 0 else 3, mode='nearest')
        tot += amp
        amp *= .5
    return out / tot


yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / N
wx = xx + (fbm(5, 3, 1) - .5) * .05 + (fbm(60, 4, 11) - .5) * .006
wy = yy + (fbm(5, 3, 2) - .5) * .05 + (fbm(60, 4, 12) - .5) * .006
# Paving laid in offset courses, so it reads as built stone rather than cracked mud
pts = np.array([((i + .5 + (.5 if j % 2 else 0) + rng.uniform(-.17, .17)) / 8, (j + .5 + rng.uniform(-.1, .1)) / 11) for i in range(-2, 11) for j in range(-1, 12)])
dist, idx = cKDTree(pts).query(np.stack([wx.ravel(), wy.ravel()], 1), k=2)
joint = (dist[:, 1] - dist[:, 0]).reshape(N, N)
slab = idx[:, 0].reshape(N, N)
tone = rng.uniform(-1, 1, len(pts))[slab]
lift = rng.uniform(0, 1, len(pts))[slab]
fine, big, grit = fbm(22, 6, 3), fbm(3, 5, 4), rng.random((N, N)).astype(np.float32)
pits = np.clip((fbm(150, 3, 5) - .70) * 7, 0, 1)
j = np.clip(joint / .0075, 0, 1) ** .8
r = np.hypot(xx - .5, yy - .5)
line = lambda d, w: np.clip(1.4 - 1.4 * np.abs(d) / w, 0, 1)
engrave = np.maximum.reduce([line(r - .372, .0026), line(r - .362, .0013), line(yy - .5, .0019) * (r < .362), line(r - .055, .0018)])
engrave *= np.clip((fbm(16, 3, 9) - .30) * 8, 0, 1)
height = j * .30 + lift * .12 + fine * .34 + big * .1 - engrave * .22 - pits * .07
sand = np.clip((big * .7 + (1 - j) * .30 + engrave * .1 + (r - .32) * .9 - .50) * 3.2, 0, 1) * np.clip(fine * 1.7 - .25, 0, 1)
stone = np.stack([.165 + .034 * tone, .172 + .032 * tone, .192 + .030 * tone], -1) * (.42 + 1.15 * fine[..., None])
stone *= (.22 + .78 * j[..., None]) * (1 - .25 * pits[..., None])
sandc = np.array([.34, .265, .19]) * (.6 + .55 * fine[..., None] + .16 * (grit[..., None] - .5))
col = stone * (1 - sand[..., None] * .75) + sandc * sand[..., None] * .75
col *= (1 - .55 * engrave[..., None])
hs = gaussian_filter(height * (1 - sand * .5) + sand * .2, .6)
gy, gx = np.gradient(hs)
nrm = np.stack([-gx * 26, gy * 26, np.ones_like(gx)], -1)
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
rough = np.clip(.60 + .35 * fine - .2 * (1 - sand) * lift + .2 * sand, 0, 1)
save = lambda a, n: Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, n), quality=88)
save(col ** (1 / 1.35), 'board-color.webp')
save(nrm * .5 + .5, 'board-normal.webp')
save(rough, 'board-rough.webp')
print({f: os.path.getsize(os.path.join(OUT, f)) // 1024 for f in os.listdir(OUT)})
