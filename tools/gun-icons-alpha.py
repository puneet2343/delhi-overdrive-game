"""Black + white renders -> transparent PNG (alpha = 1 - (white - black)), trimmed, 360x150 max, public/assets/icons/."""
import glob, os
from PIL import Image, ImageChops
src, dst = 'data/icon_raw', 'public/assets/icons'
os.makedirs(dst, exist_ok=True)
for f in sorted(glob.glob(f'{src}/*_black.png')):
    gid = os.path.basename(f)[:-10]
    b = Image.open(f).convert('RGB'); w = Image.open(f'{src}/{gid}_white.png').convert('RGB')
    px_b, px_w = b.load(), w.load()
    out = Image.new('RGBA', b.size)
    po = out.load()
    for y in range(b.size[1]):
        for x in range(b.size[0]):
            rb, gb, bb = px_b[x, y]; rw, gw, bw = px_w[x, y]
            a = 255 - max(0, min(255, ((rw - rb) + (gw - gb) + (bw - bb)) // 3))
            if a <= 3: po[x, y] = (0, 0, 0, 0); continue
            k = 255 / a
            po[x, y] = (min(255, int(rb * k)), min(255, int(gb * k)), min(255, int(bb * k)), a)
    box = out.getbbox()
    if box: out = out.crop((max(0, box[0] - 4), max(0, box[1] - 4), min(out.size[0], box[2] + 4), min(out.size[1], box[3] + 4)))
    out.thumbnail((360, 150), Image.LANCZOS)
    out.save(f'{dst}/{gid}.png', optimize=True)
    print(gid, out.size, os.path.getsize(f'{dst}/{gid}.png'))
