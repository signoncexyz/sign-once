import sys, pathlib
from PIL import Image, ImageDraw, ImageFilter
src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
im = Image.open(src).convert('RGB')
w, h = im.size
mask = Image.new('L', (w, h), 0)
ImageDraw.Draw(mask).ellipse([w * .05, h * .05, w * .95, h * .95], fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(w * .055))
bg = Image.new('RGB', (w, h), (15, 10, 8))
res = Image.composite(im, bg, mask)
res.save(out / 'ring-still.webp', quality=84, method=6)
res.resize((720, 720), Image.LANCZOS).save(out / 'ring-still-720.webp', quality=82, method=6)
print('still', (out / 'ring-still.webp').stat().st_size, (out / 'ring-still-720.webp').stat().st_size)
