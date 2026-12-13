#!/usr/bin/env python3
"""Crop and pixelate a source image into game-ready sprite PNGs.

Built so Claude can manipulate the actual files in raw_assets/ directly
(crop, downscale, snap to a palette) instead of re-drawing art from
scratch based on a description of what an image looks like.

Examples:

  # Crop one cell out of a sprite sheet and pixelate it down to a small,
  # game-sized sprite with a 16-color adaptive palette.
  python scripts/pixelate.py raw_assets/sheet.png --crop 0,0,69,192 \\
      --out-size 24x15 --colors 16 -o sprites/towers/crab/tier-0.png

  # Slice an evenly-spaced N-across sprite sheet into one file per cell in
  # one call (handles all 4-5 crabs in a pixellab sheet at once).
  python scripts/pixelate.py raw_assets/sheet.png --grid 5x1 --trim \\
      --colors 20 -o sprites/towers/crab/molt/tier

  # Pixelate a real photo down to a chunky texture swatch on a fixed
  # palette (snaps every pixel to the closest listed color).
  python scripts/pixelate.py raw_assets/sand.jpeg --pixel-size 12 \\
      --palette "#d8c389,#c9ab6e,#a9895a,#8a6b42" -o sprites/decor/sand.png

  # Same, but made to tile cleanly first (no repeat seam when drawn as a
  # ctx.createPattern background).
  python scripts/pixelate.py raw_assets/sand.jpeg --crop 0,0,512,512 \\
      --seamless --pixel-size 8 --colors 6 -o sprites/terrain/sand-castle-tile.png
"""

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def parse_box(text):
    parts = [int(p.strip()) for p in text.split(',')]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError('--crop needs 4 comma-separated values: x,y,w,h')
    return tuple(parts)


def parse_size(text):
    parts = [int(p.strip()) for p in text.lower().split('x')]
    if len(parts) != 2:
        raise argparse.ArgumentTypeError('expected WIDTHxHEIGHT, e.g. 64x64')
    return tuple(parts)


def parse_color(text):
    text = text.strip().lstrip('#')
    if len(text) != 6:
        raise argparse.ArgumentTypeError(f'bad hex color: {text!r} (want RRGGBB)')
    return tuple(int(text[i:i + 2], 16) for i in (0, 2, 4))


# Turns a flat (or near-flat) background color into real transparency, for
# a source photo that has no alpha channel of its own at all (e.g. a photo
# shot against a plain backdrop) -- auto-detects the color from the image's
# own corner pixels when none is given, since that's almost always backdrop
# rather than subject.
def chroma_key(image, bg_color=None, tolerance=30):
    image = image.convert('RGBA')
    arr = np.array(image)
    if bg_color is None:
        corners = np.array([arr[0, 0, :3], arr[0, -1, :3], arr[-1, 0, :3], arr[-1, -1, :3]])
        bg_color = tuple(np.median(corners, axis=0).astype(int))
    dist = np.sqrt(((arr[:, :, :3].astype(np.int32) - np.array(bg_color, dtype=np.int32)) ** 2).sum(axis=2))
    arr[:, :, 3] = np.where(dist <= tolerance, 0, 255)
    return Image.fromarray(arr, 'RGBA'), bg_color


def parse_palette(text):
    colors = []
    for token in text.split(','):
        token = token.strip().lstrip('#')
        if len(token) != 6:
            raise argparse.ArgumentTypeError(f'bad hex color: {token!r} (want RRGGBB)')
        colors.append(tuple(int(token[i:i + 2], 16) for i in (0, 2, 4)))
    return colors


# A tight bounding box around the non-transparent pixels, so a sprite cut
# out of an unevenly-padded grid cell still ends up centered on its own
# content -- drawCenteredSpriteNatural (js/sprites.js) centers every sprite
# on its own image bounding box, so stray padding on one side visibly
# throws a tower's silhouette off-center from its actual (x, y).
def trim_to_content(image):
    alpha = np.array(image.split()[-1])
    rows = np.any(alpha > 0, axis=1)
    cols = np.any(alpha > 0, axis=0)
    if not rows.any() or not cols.any():
        return image  # fully transparent -- nothing to trim to
    top, bottom = np.where(rows)[0][[0, -1]]
    left, right = np.where(cols)[0][[0, -1]]
    return image.crop((int(left), int(top), int(right) + 1, int(bottom) + 1))


def resize_rgba(image, size):
    # Color and alpha are resized separately with a box filter (a clean
    # area-average, the same thing a "pixelate" filter does), rather than
    # letting Pillow blend partially-transparent source pixels' color into
    # fully-opaque neighbors, which would muddy edge colors.
    rgb = image.convert('RGB').resize(size, Image.BOX)
    alpha = image.split()[-1].resize(size, Image.BOX)
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out


def threshold_alpha(image, cutoff):
    r, g, b, a = image.split()
    a = a.point(lambda v: 255 if v >= cutoff else 0)
    return Image.merge('RGBA', (r, g, b, a))


# Snaps every opaque pixel to the nearest color in an explicit palette
# (plain nearest-neighbor in RGB space -- these palettes are small, so
# there's no need for anything fancier). Transparent pixels are left
# alone so the palette never has to include "background".
def snap_to_palette(image, palette):
    arr = np.array(image).astype(np.int32)
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]
    flat = rgb.reshape(-1, 3)
    pal = np.array(palette, dtype=np.int32)
    dists = ((flat[:, None, :] - pal[None, :, :]) ** 2).sum(axis=2)
    nearest = pal[dists.argmin(axis=1)]
    snapped_rgb = nearest.reshape(rgb.shape)
    out = np.dstack([snapped_rgb, alpha]).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


# Makes an image tile seamlessly via the standard "offset + mirror blend"
# technique: roll the image by half its own width/height (wraparound) so
# the original edges -- which don't match each other at all -- land in
# the middle as a visible cross-shaped seam instead, then cross-fade each
# side of that seam with its own mirror image, strongest right at the
# seam and fading out over `blend_frac` of the image's size. This blends
# real texture detail into the seam band (not a flat gradient smear),
# so it still reads as the same photo, just without a hard edge where
# the tile repeats. Direct follow-up request: "fix the sand tile seam so
# it tiles cleanly."
def make_seamless(image, blend_frac=0.15):
    image = image.convert('RGBA')
    w, h = image.size
    arr = np.array(image).astype(np.float64)

    shifted = np.roll(arr, shift=w // 2, axis=1)
    shifted = np.roll(shifted, shift=h // 2, axis=0)
    cx, cy = w // 2, h // 2

    out = shifted.copy()
    band_w = max(1, int(w * blend_frac))
    for d in range(1, band_w + 1):
        weight = (band_w - d) / band_w  # 1 right at the seam, fading to 0 at the band's outer edge
        col_a = (cx - d) % w
        col_b = (cx + d) % w
        a = shifted[:, col_a].copy()
        b = shifted[:, col_b].copy()
        out[:, col_a] = a * (1 - weight / 2) + b * (weight / 2)
        out[:, col_b] = b * (1 - weight / 2) + a * (weight / 2)

    shifted = out
    out = shifted.copy()
    band_h = max(1, int(h * blend_frac))
    for d in range(1, band_h + 1):
        weight = (band_h - d) / band_h
        row_a = (cy - d) % h
        row_b = (cy + d) % h
        a = shifted[row_a, :].copy()
        b = shifted[row_b, :].copy()
        out[row_a, :] = a * (1 - weight / 2) + b * (weight / 2)
        out[row_b, :] = b * (1 - weight / 2) + a * (weight / 2)

    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGBA')


# Dynamic (not pre-defined) palette: lets Pillow's own median-cut quantizer
# pick N colors, but only looking at pixels that are actually opaque --
# otherwise a sprite sheet's transparent background (often the single most
# common "color" in the whole image) would eat several of the N slots for
# a color nothing in the final sprite even uses.
def quantize_dynamic(image, colors):
    arr = np.array(image)
    opaque = arr[arr[:, :, 3] > 0][:, :3]
    if len(opaque) == 0:
        return image
    sample_h = max(1, len(opaque) // 512 + 1)
    sample = Image.fromarray(opaque[::sample_h].reshape(1, -1, 3), 'RGB')
    paletted = sample.quantize(colors=colors, method=Image.MEDIANCUT)
    palette_rgb = paletted.convert('RGB')
    flat_palette = np.array(palette_rgb).reshape(-1, 3)
    unique_colors = np.unique(flat_palette, axis=0)
    return snap_to_palette(image, [tuple(c) for c in unique_colors])


def pixelate(image, *, crop=None, trim=False, pixel_size=None, out_size=None, palette=None, colors=None, alpha_threshold=128, soft_alpha=False, chroma_key_color=None, chroma_tolerance=30, seamless=False, seamless_blend=0.15):
    image = image.convert('RGBA')

    if crop:
        x, y, w, h = crop
        image = image.crop((x, y, x + w, y + h))

    if chroma_key_color is not None:
        image, _ = chroma_key(image, None if chroma_key_color == 'auto' else chroma_key_color, chroma_tolerance)

    # Runs on the full-detail crop, before trim/resize/palette -- blending
    # real texture at full resolution looks far better than blending
    # already-blocky pixelated output, and the seam band gets quantized
    # down naturally along with everything else afterward.
    if seamless:
        image = make_seamless(image, seamless_blend)

    if trim:
        image = trim_to_content(image)

    if out_size:
        target = out_size
    elif pixel_size:
        target = (max(1, image.width // pixel_size), max(1, image.height // pixel_size))
    else:
        target = image.size

    if target != image.size:
        image = resize_rgba(image, target)

    if not soft_alpha:
        image = threshold_alpha(image, alpha_threshold)

    if palette:
        image = snap_to_palette(image, palette)
    elif colors:
        image = quantize_dynamic(image, colors)

    return image


def grid_cells(image, cols, rows):
    cell_w = image.width // cols
    cell_h = image.height // rows
    for row in range(rows):
        for col in range(cols):
            box = (col * cell_w, row * cell_h, (col + 1) * cell_w, (row + 1) * cell_h)
            yield row, col, image.crop(box)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('input', type=Path, help='source image (raw_assets/...)')
    parser.add_argument('-o', '--output', type=Path, required=True,
                         help='output PNG path, or an output prefix when --grid is used (writes PREFIX-r{row}c{col}.png, or PREFIX-{col}.png for a single row)')
    parser.add_argument('--crop', type=parse_box, help='x,y,w,h box in source pixels, applied before everything else')
    parser.add_argument('--grid', type=parse_size, help='COLSxROWS: slice the (optionally cropped) image into equal cells and pixelate each one separately')
    parser.add_argument('--trim', action='store_true', help='crop each image down to its own non-transparent bounding box before resizing')
    parser.add_argument('--chroma-key', dest='chroma_key_color', nargs='?', const='auto', type=lambda s: s if s == 'auto' else parse_color(s),
                         help='turn a flat background color transparent -- give a hex color, or pass with no value to auto-detect it from the image\'s own corner pixels')
    parser.add_argument('--chroma-tolerance', type=int, default=30, help='how close (RGB distance) a pixel must be to the key color to become transparent (default 30)')
    parser.add_argument('--pixel-size', type=int, help='how many source pixels become one output pixel (mutually exclusive with --out-size)')
    parser.add_argument('--out-size', type=parse_size, help='exact target size, e.g. 24x15 (mutually exclusive with --pixel-size)')
    parser.add_argument('--colors', type=int, help='reduce to N colors with an adaptive palette computed from this image\'s own opaque pixels')
    parser.add_argument('--palette', type=parse_palette, help='comma-separated hex colors (e.g. "#d8c389,#8a6b42") -- every opaque pixel snaps to its nearest match')
    parser.add_argument('--alpha-threshold', type=int, default=128, help='alpha values below this become fully transparent, at/above become fully opaque (default 128)')
    parser.add_argument('--soft-alpha', action='store_true', help='keep smooth/partial edge transparency instead of snapping alpha to fully on/off')
    parser.add_argument('--seamless', action='store_true', help='make the (cropped) image tile cleanly via an offset+mirror-blend seam fix, before resizing/palette-snapping')
    parser.add_argument('--seamless-blend', type=float, default=0.15, help='how much of the image width/height the seam blend band covers, 0-0.5 (default 0.15)')
    args = parser.parse_args()

    if args.pixel_size and args.out_size:
        parser.error('--pixel-size and --out-size are mutually exclusive')
    if args.colors and args.palette:
        parser.error('--colors and --palette are mutually exclusive')

    source = Image.open(args.input)

    if args.crop:
        x, y, w, h = args.crop
        source = source.crop((x, y, x + w, y + h))

    kwargs = dict(
        trim=args.trim,
        pixel_size=args.pixel_size,
        out_size=args.out_size,
        palette=args.palette,
        colors=args.colors,
        alpha_threshold=args.alpha_threshold,
        soft_alpha=args.soft_alpha,
        chroma_key_color=args.chroma_key_color,
        chroma_tolerance=args.chroma_tolerance,
        seamless=args.seamless,
        seamless_blend=args.seamless_blend,
    )

    if args.grid:
        cols, rows = args.grid
        args.output.parent.mkdir(parents=True, exist_ok=True)
        for row, col, cell in grid_cells(source, cols, rows):
            result = pixelate(cell, **kwargs)
            suffix = f'-{col}' if rows == 1 else f'-r{row}c{col}'
            out_path = args.output.with_name(args.output.name + suffix + '.png')
            result.save(out_path)
            print(f'{out_path} ({result.width}x{result.height})')
    else:
        result = pixelate(source, **kwargs)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        result.save(args.output)
        print(f'{args.output} ({result.width}x{result.height})')


if __name__ == '__main__':
    sys.exit(main())
