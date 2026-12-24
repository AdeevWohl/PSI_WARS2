"""
Light the 3D battlefield's stone for the flat match screen: packages/client/public/battle/table.webp (1920x1080).
The carved ring is centred on the battlefield (960, 463), so cutting to a 3D battle keeps the same table.
"""
import os

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

B = os.path.join(os.path.dirname(__file__), '..', '..', 'packages', 'client', 'public', 'battle')
W, H, CX, CY, SIZE = 1920, 1080, 960, 463, 2360


def layer(name):
    im = Image.open(os.path.join(B, name)).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)
    x, y = SIZE // 2 - CX, SIZE // 2 - CY
    return np.asarray(im.crop((x, y, x + W, y + H)), np.float32) / 255


col, nor, rough = layer('board-color.webp'), layer('board-normal.webp') * 2 - 1, layer('board-rough.webp')[..., 0]
nor[..., :2] *= 1.5
nor /= np.linalg.norm(nor, axis=2, keepdims=True)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
out = np.zeros_like(col)
albedo = col ** 2.2
# Warm key lamp over the centre, cool fill from the top left
for (lx, ly, lz), c, reach in [((1010, 340, 620), (2.3, 1.95, 1.6), 760), ((60, -200, 700), (0.75, 0.95, 1.3), 1500), ((1750, 1200, 500), (0.55, 0.5, 0.62), 1100)]:
    d = np.stack([lx - xx, -(ly - yy), np.full_like(xx, lz)], 2)
    r = np.linalg.norm(d, axis=2, keepdims=True)
    d /= r
    lam = np.clip((nor * d).sum(2, keepdims=True), 0, 1)
    h = d + np.array([0, 0, 1.0])
    h /= np.linalg.norm(h, axis=2, keepdims=True)
    spec = np.clip((nor * h).sum(2, keepdims=True), 0, 1) ** 26 * (1 - rough[..., None]) * 0.10
    out += (albedo * lam + spec) * np.array(c) / (1 + (r / reach) ** 2.4)
out += albedo * 0.10
vig = 1 - 0.55 * np.clip(np.hypot((xx - CX) / 1250, (yy - CY) / 760) - 0.35, 0, 1)[..., None]
out = np.clip(out * vig, 0, 1) ** (1 / 2.2)
# A quiet table: the cards carry the detail, so the stone keeps its shapes but gives up most of its contrast
soft = np.stack([gaussian_filter(out[..., c], 150) for c in range(3)], 2)
out = np.clip(soft + (out - soft) * 0.42, 0, 1)
Image.fromarray((out * 255).astype(np.uint8)).save(os.path.join(B, 'table.webp'), quality=84, method=6)
print(os.path.getsize(os.path.join(B, 'table.webp')) // 1024, 'KB')
