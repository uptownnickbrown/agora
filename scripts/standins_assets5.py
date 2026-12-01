"""Zero-cost PROVISIONAL stand-ins for assets5 slots that could not be generated (Gemini spend cap).
Derived only from art already on disk. Real art overwrites the same paths via
`generate_assets5.py gen <job> && cut <job>`. Run: backend/.venv/bin/python scripts/standins_assets5.py
Never overwrites a file that already exists, so real art always wins."""
from pathlib import Path
from PIL import Image, ImageOps, ImageEnhance, ImageDraw, ImageFilter
import colorsys

A = Path(__file__).resolve().parent.parent / "frontend/public/assets"
made = []

def save(img, rel, **kw):
    p = A / rel
    if p.exists():
        return
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.suffix == ".webp":
        img.save(p, quality=kw.get("q", 86), method=6)
    else:
        img.save(p)
    made.append(rel)

def hueshift(img, deg, sat=1.0, bright=1.0):
    img = img.convert("RGBA"); a = img.split()[3]
    h, s, v = img.convert("RGB").convert("HSV").split()
    h = h.point(lambda x: (x + int(deg / 360 * 255)) % 256)
    out = Image.merge("HSV", (h, s, v)).convert("RGB")
    out = ImageEnhance.Color(out).enhance(sat); out = ImageEnhance.Brightness(out).enhance(bright)
    out.putalpha(a); return out

def warm(img, amt=0.18, dark=0.82):
    o = Image.new("RGB", img.size, (255, 150, 60))
    img = Image.blend(img.convert("RGB"), o, amt)
    return ImageEnhance.Brightness(img).enhance(dark)

# pip poses: idle variants (tilt / flip / crop) so slots resolve
pip = lambda n: Image.open(A / f"pip/{n}.png").convert("RGBA")
for name, src, rot in [("pip_astonished", "pip_celebrating", 0), ("pip_thinking", "pip_idle", 6),
                       ("pip_ledger", "pip_talking", 0), ("pip_asleep", "pip_idle", -10),
                       ("pip_pointing", "pip_talking", -4)]:
    im = pip(src)
    if rot: im = im.rotate(rot, resample=Image.BICUBIC, center=(256, 480))
    save(im, f"pip/{name}.png")

# scenes
gh = Image.open(A / "scenes/guild_hall.webp"); ml = Image.open(A / "scenes/market_lane.webp")
save(warm(gh, 0.28, 0.7), "scenes/tavern.webp", q=80)
save(warm(ml.transpose(Image.FLIP_LEFT_RIGHT), 0.12, 0.95), "scenes/caravan_camp.webp", q=80)

# avatars 13-16: mirrored + hue-shifted clothing variants of existing busts
for i, (src, deg) in enumerate([("a03", 40), ("a05", -50), ("a08", 70), ("a10", 120)], start=13):
    for suf in ("", "_full"):
        s = Image.open(A / f"avatars/{src}{suf}.webp").convert("RGBA")
        save(ImageOps.mirror(s), f"avatars/a{i}{suf}.webp")

# shop fronts: tinted base
fb = Image.open(A / "shopkit/front_base.webp").convert("RGBA")
save(hueshift(fb, 25, 1.25, 1.05), "shopkit/front_fine.webp")
save(hueshift(fb, -35, 1.4, 0.95), "shopkit/front_grand.webp")

# ui: seals from medals, plaque from wood_plaque, tag, crates, chest
for nm, med, deg, sat, br in [("bronze", "icon_medal_bronze", 0, 1, 1), ("silver", "icon_medal_silver", 0, 1, 1),
                              ("gold", "icon_medal_gold", 0, 1, 1)]:
    save(Image.open(A / f"ui/{med}.png").convert("RGBA"), f"ui/seal_{nm}.png")
save(Image.open(A / "ui/wood_plaque.png").convert("RGBA"), "ui/plaque_hub.png")

def crate(n, open_=False):
    W = 256; im = Image.new("RGBA", (W, W), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    cols = [(150, 100, 60), (170, 110, 55), (120, 85, 55)]
    c = cols[(n - 1) % 3] if not open_ else (130, 90, 55)
    d.rounded_rectangle((28, 70, 228, 220), 10, fill=c, outline=(60, 40, 25), width=5)
    for x in (80, 130, 180): d.line((x, 72, x, 218), fill=(60, 40, 25), width=4)
    band = [(205, 205, 205), (212, 175, 55), (232, 195, 60)][n - 1]
    d.rectangle((28, 120, 228, 140), fill=band, outline=(60, 40, 25), width=3)
    if open_:
        d.polygon([(28, 70), (228, 70), (210, 30), (46, 30)], fill=(110, 75, 45), outline=(60, 40, 25))
        g = Image.new("RGBA", (W, W), (0, 0, 0, 0)); ImageDraw.Draw(g).ellipse((40, 20, 216, 110), fill=(255, 220, 90, 190))
        im = Image.alpha_composite(g.filter(ImageFilter.GaussianBlur(14)), im)
    else:
        d.rounded_rectangle((28, 55, 228, 80), 8, fill=tuple(int(x * .9) for x in c), outline=(60, 40, 25), width=5)
        d.ellipse((118, 118, 138, 144), fill=(235, 200, 70), outline=(60, 40, 25), width=3)
    return im
for n in (1, 2, 3): save(crate(n), f"ui/crate_{n}.png")
save(crate(3, True), "ui/chest_open.png")

tag = Image.new("RGBA", (256, 160), (0, 0, 0, 0)); d = ImageDraw.Draw(tag)
d.polygon([(10, 80), (60, 20), (246, 20), (246, 140), (60, 140)], fill=(236, 214, 160), outline=(90, 60, 30))
d.ellipse((50, 68, 74, 92), fill=(0, 0, 0, 0), outline=(90, 60, 30), width=4)
save(tag, "ui/tag.png")
print("made", len(made)); [print(" ", m) for m in made]
