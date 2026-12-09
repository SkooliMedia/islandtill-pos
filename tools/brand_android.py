"""Puts the IslandTill icon and splash screen into the generated Android project.
Run from the repo root after `npx cap add android`."""
import glob, os
from PIL import Image, ImageDraw

NAVY = (6, 22, 51, 255)
RES = 'android/app/src/main/res'
mark = Image.open('assets/mark.png').convert('RGBA')        # rounded app thumbnail
word = Image.open('assets/wordmark.png').convert('RGBA')    # palm + IslandTill POS


def fit(img, box_w, box_h):
    s = min(box_w / img.width, box_h / img.height)
    return img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.LANCZOS)


def on_navy(w, h, scale, shape=None):
    canvas = Image.new('RGBA', (w, h), (0, 0, 0, 0) if shape else NAVY)
    if shape == 'circle':
        m = Image.new('L', (w * 4, h * 4), 0); ImageDraw.Draw(m).ellipse((0, 0, w * 4 - 1, h * 4 - 1), fill=255)
        bg = Image.new('RGBA', (w, h), NAVY); bg.putalpha(m.resize((w, h), Image.LANCZOS)); canvas = bg
    logo = fit(word, w * scale, h * scale)
    canvas.alpha_composite(logo, ((w - logo.width) // 2, (h - logo.height) // 2))
    return canvas


for dens, s in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    d = f'{RES}/mipmap-{dens}'; os.makedirs(d, exist_ok=True)
    n = round(48 * s)
    mark.resize((n, n), Image.LANCZOS).save(f'{d}/ic_launcher.png')                 # older Android: the thumbnail as-is
    m = Image.new('L', (n * 4, n * 4), 0); ImageDraw.Draw(m).ellipse((0, 0, n * 4 - 1, n * 4 - 1), fill=255)
    rnd = Image.new('RGBA', (n, n), NAVY); tt = round(n * 0.84); th = mark.resize((tt, tt), Image.LANCZOS); rnd.alpha_composite(th, ((n - tt) // 2, (n - tt) // 2))
    rnd.putalpha(m.resize((n, n), Image.LANCZOS)); rnd.save(f'{d}/ic_launcher_round.png')                # round launchers: thumbnail in a circle
    f = round(108 * s)                                                                # adaptive icon: the thumbnail fills the visible area
    fg = Image.new('RGBA', (f, f), (0, 0, 0, 0)); t = round(f * 0.56)   # 84% of the visible 72dp, so round masks keep the whole name; thumb = mark.resize((t, t), Image.LANCZOS)
    fg.alpha_composite(thumb, ((f - t) // 2, (f - t) // 2)); fg.save(f'{d}/ic_launcher_foreground.png')

os.makedirs(f'{RES}/values', exist_ok=True)
with open(f'{RES}/values/ic_launcher_background.xml', 'w') as fh:
    fh.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#061633</color>\n</resources>\n')

splashes = glob.glob(f'{RES}/drawable*/splash.png')
for p in splashes:
    w, h = Image.open(p).size
    on_navy(w, h, 0.55).convert('RGB').save(p)
print(f'IslandTill icons written; {len(splashes)} splash images replaced')
