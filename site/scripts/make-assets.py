"""Static brand assets for the site: grain tile, flat 2-tone octagon favicon (gen.py geometry), logo mark."""
import math, pathlib, random
from PIL import Image
ROOT = pathlib.Path(__file__).resolve().parent.parent
IMG = ROOT / 'web' / 'img'
IMG.mkdir(parents=True, exist_ok=True)

random.seed(7)
g = Image.new('LA', (160, 160))
g.putdata([(v, 17) for v in (random.choice((0, 255)) if random.random() < .5 else 128 for _ in range(160 * 160))])
g.save(IMG / 'grain.png', optimize=True)

def ring_svg(size, lit='#FF5A1F', ink='#F4ECE3', bg=None):
    n, ro, ri, off = 8, 15.0, 8.4, math.pi / 8
    c, polys = 16, []
    def pt(r, a, dx=0, dy=0):
        return f'{c + r * math.cos(a) + dx:.2f},{c + r * math.sin(a) + dy:.2f}'
    for i in range(n):
        a0 = off + i * 2 * math.pi / n - math.pi / 2 + .035
        a1 = off + (i + 1) * 2 * math.pi / n - math.pi / 2 - .035
        am = (a0 + a1) / 2
        dx = dy = 0
        if i == 0:
            dx, dy = math.cos(am) * 1.3, math.sin(am) * 1.3
        r_o = ro - 1.3
        polys.append(f'<polygon points="{pt(r_o, a0, dx, dy)} {pt(r_o, a1, dx, dy)} {pt(ri - 1, a1, dx, dy)} {pt(ri - 1, a0, dx, dy)}" fill="{lit if i == 0 else ink}"/>')
    back = f'<rect width="32" height="32" rx="6" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="{size}" height="{size}">{back}{"".join(polys)}</svg>'

(IMG / 'favicon.svg').write_text(ring_svg(32, bg='#0F0A08'), encoding='utf-8')
(IMG / 'mark.svg').write_text(ring_svg(32), encoding='utf-8')
m = Image.open(ROOT / 'brand' / 'logo' / 'once-ring-1024.png').convert('RGB')
m.resize((180, 180), Image.LANCZOS).save(IMG / 'apple-touch-icon.png', optimize=True)
print('assets ok')
