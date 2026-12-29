"""Packs the photos of everyone in the restaurant, and of the cars outside, into one picture.
export.py knows where each photo ends up. See make.sh.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

from cast import CARS, CELL, HEIGHT, PEOPLE, WIDTH, car_box, hair_box, photo_box


def recolor(photo: Image.Image, where, tint, darkest=0.0) -> Image.Image:
    """Dyes the pixels `where(hue, saturation, value, y)` picks, and keeps their folds."""
    rgb = np.asarray(photo.convert("RGB")).astype(float) / 255
    hue, sat, val = np.moveaxis(np.asarray(photo.convert("RGB").convert("HSV")).astype(float) / 255, 2, 0)
    y = np.linspace(0, 1, rgb.shape[0])[:, None] * np.ones(rgb.shape[1])
    mask = where(hue, sat, val, y)[..., None].astype(float)
    folds = rgb.mean(axis=2, keepdims=True)
    folds = folds / np.median(folds[mask[..., 0] > 0])
    dyed = np.clip(np.array(tint) / 255 * (darkest + (1 - darkest) * folds), 0, 1)
    return Image.fromarray(((rgb * (1 - mask) + dyed * mask) * 255).astype("uint8"))


def spread(photo: Image.Image) -> Image.Image:
    """Continues the photo into its empty corners, which would show as dark seams from further away."""
    rgba = np.asarray(photo.convert("RGBA")).copy()
    empty = rgba[..., 3] < 30 if rgba[..., 3].min() < 30 else rgba[..., :3].max(axis=2) < 3
    nearest = distance_transform_edt(empty, return_distances=False, return_indices=True)
    rgba[..., :3] = rgba[..., :3][tuple(nearest)]
    return Image.fromarray(rgba)


def uniform(name: str, photo: Image.Image) -> Image.Image:
    red, black = (158, 20, 18), (38, 38, 42)
    if name == "Female_Adult_17":
        photo = recolor(photo, lambda h, s, v, y: (h > 0.3) & (h < 0.5) & (s > 0.12), red)
        return recolor(photo, lambda h, s, v, y: (h > 0.5) & (h < 0.68) & (s > 0.05) & (y > 0.5), black)
    if name == "Male_Adult_08":
        return recolor(photo, lambda h, s, v, y: (h > 0.5) & (h < 0.72) & (v > 0.4), red)
    return photo


def main(downloads: Path, out: Path):
    sheet = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 255))

    def put(photo, box):
        x, y, w, h = box
        sheet.paste(spread(photo.convert("RGBA").resize((w, h), Image.LANCZOS)), (x, y))

    for i, (name, code, has_hair) in enumerate(PEOPLE):
        put(uniform(name, Image.open(downloads / f"{code}_body_color.tga")), photo_box(i, "body"))
        put(Image.open(downloads / f"{code}_head_color.tga"), photo_box(i, "head"))
        if has_hair:
            put(Image.open(downloads / f"{code}_opacity_color.tga"), hair_box(i))
    for i, (_, photo) in enumerate(CARS):
        put(Image.open(next(downloads.glob(f"cars/**/{photo}"))), car_box(i))
    sheet.save(out, quality=74, method=6, alpha_quality=80, exact=True)
    print(f"{out}: {WIDTH}x{HEIGHT}, {out.stat().st_size:,} bytes, photos of {CELL} px")


main(Path(sys.argv[1]), Path(sys.argv[2]))
