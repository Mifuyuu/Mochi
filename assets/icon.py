"""Draws the icons of Windows, the shape of icon.svg, at each size of its own (needs Pillow).

Small sizes have a larger mochi and a wider fold, or they would be a smudge.
"""
from pathlib import Path

from PIL import Image, ImageDraw

FINE = 16  # Dots drawn for the side of each pixel.


def curve(points):
    """The points of cubic curves that follow each other."""
    for i in range(0, len(points) - 1, 3):
        a, b, c, d = points[i : i + 4]
        for step in range(65):
            t = step / 64
            u = 1 - t
            yield tuple(u**3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t**3 * d[k] for k in (0, 1))


BODY = list(curve([(32, 10), (48, 10), (60, 21), (60, 37), (60, 50), (52, 54), (32, 54),
                   (12, 54), (4, 50), (4, 37), (4, 21), (16, 10), (32, 10)]))
FOLD = [(2, 20), *curve([(26, 38), (30, 40.67), (34, 40.67), (38, 38)]), (62, 20)]


def icon(size):
    zoom, fold = (0.9, 6.5) if size <= 24 else (0.86, 5.5) if size <= 48 else (0.78, 4.5)
    side = size * FINE
    place = lambda p: tuple((32 + (v - 32) * zoom) * side / 64 for v in p)
    image = Image.new("L", (side, side), 0x17)
    draw = ImageDraw.Draw(image)
    draw.polygon([place(p) for p in BODY], fill=0xFA)
    half = fold * zoom * side / 128
    line = [place(p) for p in FOLD]
    draw.line(line, fill=0x17, width=round(half * 2))
    for x, y in line:  # Fills the gaps in the bend.
        draw.ellipse((x - half, y - half, x + half, y + half), fill=0x17)
    tile = Image.new("L", image.size)
    ImageDraw.Draw(tile).rounded_rectangle((0, 0, side - 1, side - 1), 14 * side / 64, fill=255)
    # The mean of the dots. Sharper filters leave a halo around the mochi.
    gray, alpha = (i.resize((size, size), Image.BOX) for i in (image, tile))
    return Image.merge("RGBA", (gray, gray, gray, alpha))


# What Windows asks for on screens from 100 % to 250 %.
largest, *others = [icon(size) for size in (256, 128, 64, 60, 48, 40, 36, 32, 30, 24, 20, 16)]
target = Path(__file__).parent.parent / "src-tauri/icons/icon.ico"
largest.save(target, sizes=[i.size for i in (largest, *others)], append_images=others)
# Near the clock.
for size in (16, 20, 24, 32):
    icon(size).save(target.parent / f"tray/{size}.png")
