"""
Headwear and footwear: the museum item itself (exact pixels of the cutout) is placed by pose,
then only the seam is redrawn by the diffusion refiner (refiner.py, "harmonize").

Why not generate them with FASHN: its category is a learned embedding with 3 classes
(tops / bottoms / one-pieces). A new class needs real paired photos; see train_lora.py.

Keypoints: DWPose (OpenPose-18 body + 6 foot + 68 face points), pixel coordinates, -1 = not visible.
  body: 0 nose, 1 neck, 2 r-shoulder, 5 l-shoulder, 8 r-hip, 11 l-hip, 10 r-ankle, 13 l-ankle,
        14 r-eye, 15 l-eye, 16 r-ear, 17 l-ear
  foot: 18 l-big-toe, 19 l-small-toe, 20 l-heel, 21 r-big-toe, 22 r-small-toe, 23 r-heel
  face: 24 + i, i = 68-point landmarks (0-16 jaw, 17-26 brows, 36-47 eyes)
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image

# Parser label ids (fashn-human-parser): see pipeline.LABELS
FACE, HAIR = 1, 2


@dataclass
class Placement:
    layer: Image.Image      # RGBA, same size as the (padded) photo, the item drawn at its place
    mask: Image.Image       # L, opaque part of the item
    pad_top: int            # rows added on top of the photo (headwear headroom)
    style: str


def _pt(kp: np.ndarray, i: int):
    x, y = kp[i, 0], kp[i, 1]
    return None if x < 0 or y < 0 else np.array([x, y], dtype=np.float64)


def _mid(*pts):
    pts = [p for p in pts if p is not None]
    return None if not pts else np.mean(pts, axis=0)


def _trim(img: Image.Image) -> Image.Image:
    img = img.convert("RGBA")
    box = img.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
    return img.crop(box) if box else img


def _paste_rotated(size, item: Image.Image, ref_xy, target_xy, width: float, angle_rad: float):
    """Scale `item` to `width`, rotate around its reference point, put that point on target."""
    W, H = size
    scale = width / item.width
    it = item.resize((max(1, round(item.width * scale)), max(1, round(item.height * scale))), Image.LANCZOS)
    rx, ry = ref_xy[0] * it.width, ref_xy[1] * it.height
    # rotate around the reference point: pad so the point is the centre
    cx, cy = it.width, it.height
    canvas = Image.new("RGBA", (2 * cx, 2 * cy), (0, 0, 0, 0))
    canvas.paste(it, (int(round(cx - rx)), int(round(cy - ry))))
    canvas = canvas.rotate(-math.degrees(angle_rad), resample=Image.BICUBIC, center=(cx, cy))
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ox, oy = int(round(target_xy[0] - cx)), int(round(target_xy[1] - cy))
    layer.paste(canvas, (ox, oy), canvas)
    return layer


def brim_row(item: Image.Image) -> float:
    """Lower edge of a hat as a fraction of its height: the last row that is still at least 45% as
    wide as the widest row (a mannequin stand or a hanging tassel below it is ignored)."""
    a = np.asarray(item.getchannel("A")) > 60
    widths = np.array([np.ptp(np.nonzero(r)[0]) + 1 if r.any() else 0 for r in a])
    rows = np.nonzero(widths >= 0.45 * widths.max())[0]
    return float(rows.max() + 1) / a.shape[0] if len(rows) else 0.96


def head_geometry(kp: np.ndarray, seg: np.ndarray):
    """Head width, tilt, eye centre, forehead (brim line) and top of the head in photo pixels."""
    le, re_ = _pt(kp, 15), _pt(kp, 14)
    lear, rear = _pt(kp, 17), _pt(kp, 16)
    nose = _pt(kp, 0)
    eyes = _mid(le, re_)
    if eyes is None or nose is None:
        raise ValueError("face not found: take a frontal photo with the head visible")
    a, b = (lear, rear) if lear is not None and rear is not None else (le, re_)
    angle = math.atan2(a[1] - b[1], a[0] - b[0]) if a[0] > b[0] else math.atan2(b[1] - a[1], b[0] - a[0])
    # width of face+hair at eye level from the parser is more reliable than the ears
    ys, xs = np.nonzero(np.isin(seg, [FACE, HAIR]))
    row = int(round(eyes[1]))
    band = (ys > row - 6) & (ys < row + 6)
    width = float(xs[band].max() - xs[band].min()) if band.any() else 2.2 * np.linalg.norm(le - re_)
    top = float(ys.min()) if len(ys) else eyes[1] - 1.2 * width
    brows = [_pt(kp, 24 + i) for i in range(17, 27)]
    brow = _mid(*brows)
    brow_y = brow[1] if brow is not None else eyes[1] - 0.18 * width
    up = np.array([math.sin(angle), -math.cos(angle)])
    return {"width": width, "angle": angle, "eyes": eyes, "nose": nose, "brow_y": brow_y, "top": top, "up": up}


def place_headwear(photo: Image.Image, kp: np.ndarray, seg: np.ndarray, item: Image.Image, style: str = "crown") -> Placement:
    item = _trim(item)
    g = head_geometry(kp, seg)
    W, H = photo.size
    eyes, up = g["eyes"], g["up"]
    # forehead height: from the top of the hair to the eyebrows (measured on the parser + DWPose)
    # clamped to the head width: a tall quiff or loose long hair must not lift the hat off the head
    fh = float(np.clip(g["brow_y"] - g["top"], 0.25 * g["width"], 0.55 * g["width"]))
    brow = np.array([eyes[0], g["brow_y"]])
    # centre of the skull (hair + face above the eyebrows): for a turned or tilted head it is not
    # above the eyes, and a hat centred on the eyes would leave half of the head bare
    head = np.isin(seg, [FACE, HAIR])
    rows = slice(int(max(0, g["top"])), int(max(g["top"] + 1, g["brow_y"])))
    cols = np.nonzero(head[rows].any(axis=0))[0]
    if len(cols):
        brow[0] = (cols.min() + cols.max()) / 2
    if style == "hood":    # кимешек, жаулық: frames the face, falls on the shoulders
        width, ref = g["width"] * 2.4, (0.5, 0.04)
        target = brow + up * (1.15 * fh)
    elif style == "band":  # маңдайлық: across the forehead
        width, ref = g["width"] * 1.1, (0.5, 0.5)
        target = brow + up * (0.4 * fh)
    else:                  # crown: тақия, бөрік, сәукеле ... the lower edge just above the eyebrows
        width, ref = g["width"] * 1.3, (0.5, brim_row(item))   # a hat is wider than the head (hair, ears)
        target = brow + up * (0.1 * fh)
    height = width * item.height / item.width
    # Auto-padding: a tall сәукеле must not be cut at the top of the photo
    top_needed = target[1] - ref[1] * height
    pad = int(math.ceil(max(0.0, -top_needed + 0.04 * H)))
    size = (W, H + pad)
    target = target + np.array([0, pad])
    # cloth (кимешек, жаулық) hangs down: it follows only half of a head tilt
    angle = g["angle"] * (0.5 if style == "hood" else 1.0)
    layer = _paste_rotated(size, item, ref, target, width, angle)
    mask = layer.getchannel("A").point(lambda a: 255 if a > 127 else 0)
    return Placement(layer, mask, pad, style)


def as_pair(item: Image.Image, force: bool = False) -> Image.Image:
    """A museum photo of ONE boot becomes a pair: the boot and its mirror image (narrow tall photos
    automatically, others when categories.json marks them "single")."""
    if not force and item.width / item.height >= 0.6:
        return item
    gap = int(0.08 * item.width)
    pair = Image.new("RGBA", (2 * item.width + gap, item.height), (0, 0, 0, 0))
    pair.paste(item.transpose(Image.FLIP_LEFT_RIGHT), (0, 0))
    pair.paste(item, (item.width + gap, 0))
    return pair


def place_footwear(photo: Image.Image, kp: np.ndarray, item: Image.Image, seg: np.ndarray | None = None) -> Placement:
    item = as_pair(_trim(item))
    lt, ls, lh = _pt(kp, 18), _pt(kp, 19), _pt(kp, 20)
    rt, rs, rh = _pt(kp, 21), _pt(kp, 22), _pt(kp, 23)
    la, ra = _pt(kp, 13), _pt(kp, 10)
    pts = [p for p in (lt, ls, lh, rt, rs, rh, la, ra) if p is not None]
    if len(pts) < 3 or (la is None and ra is None):
        raise ValueError("feet not found: take a full-length photo with the feet visible")
    pts = np.array(pts)
    lk, rk = _pt(kp, 12), _pt(kp, 9)
    knees = _mid(lk, rk)
    ankles = _mid(la, ra)
    # the parser's "feet" area is more reliable than single keypoints (toes reach lower in a frontal view)
    if seg is not None and (seg == 15).sum() > 200:
        fy, fx = np.nonzero(seg == 15)
        pts = np.vstack([pts, [[fx.min(), fy.max()], [fx.max(), fy.max()]]])
    span = float(pts[:, 0].max() - pts[:, 0].min())
    width = max(span * 1.25, 0.5 * (np.linalg.norm(lk - rk) if lk is not None and rk is not None else span))
    ground = float(pts[:, 1].max())
    # a boot covers the shin: the top of the item is between ankle and knee
    shin = (ground - knees[1]) if knees is not None else 1.2 * width
    height = max(width * item.height / item.width, 0.2 * shin)
    width = height * item.width / item.height
    target = np.array([float(pts[:, 0].mean()), ground + 0.02 * height])
    layer = _paste_rotated(photo.size, item, (0.5, 1.0), target, width, 0.0)
    mask = layer.getchannel("A").point(lambda a: 255 if a > 127 else 0)
    return Placement(layer, mask, 0, "feet")


def drape_mask(kp: np.ndarray, seg: np.ndarray, pad: int = 0) -> np.ndarray:
    """Where a shawl lies when it is draped: over the head and hair, down the sides of the face and over
    the shoulders (the face itself is cut out later). Coordinates of the padded photo."""
    h, w = seg.shape
    m = np.zeros((h, w), np.uint8)
    head = np.isin(seg, [FACE, HAIR])
    ys, xs = np.nonzero(head)
    sl, sr = _pt(kp, 5), _pt(kp, 2)
    if not len(ys) or sl is None or sr is None:
        return head
    hx0, hx1, hy0 = xs.min(), xs.max(), ys.min()
    hw = hx1 - hx0
    sy = (sl[1] + sr[1]) / 2 + pad
    sx0, sx1 = min(sl[0], sr[0]), max(sl[0], sr[0])
    # a flat shawl worn over the shoulders: from the base of the neck over both shoulders, ending in a
    # point on the chest (the head stays free: a flat photo cannot be wrapped round a head convincingly)
    neck_y = sy - 0.35 * hw
    cx = (sx0 + sx1) / 2
    poly = np.array([
        [cx - 0.45 * hw, neck_y], [cx + 0.45 * hw, neck_y],
        [sx1 + 0.3 * hw, sy + 0.1 * hw], [sx1 + 0.2 * hw, sy + 0.6 * hw],
        [cx, sy + 1.6 * hw],
        [sx0 - 0.2 * hw, sy + 0.6 * hw], [sx0 - 0.3 * hw, sy + 0.1 * hw],
    ], np.int32)
    cv2.fillPoly(m, [poly], 1)
    return (m > 0) & ~head


def pad_top(img: Image.Image, pad: int, free_rows: int = 0) -> Image.Image:
    """Extend the photo upwards. If there is a strip of wall above the person (`free_rows` rows),
    it is repeated (mirrored every other time, so the seams match) — the real wallpaper pattern
    continues. Otherwise the colours of the top edge are stretched. The refiner then blends it."""
    if pad <= 0:
        return img
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    band = int(min(free_rows, a.shape[0] // 3))
    if band >= 24:
        tile = a[:band]
        reps, flip, rows = [], True, 0
        while rows < pad:
            reps.append(tile[::-1] if flip else tile)
            flip, rows = not flip, rows + band
        strip = np.vstack(reps[::-1])[-pad:]  # the copy nearest to the photo is the mirrored one
        return Image.fromarray(np.vstack([strip, a]).astype(np.uint8))
    edge = cv2.GaussianBlur(a[:8].mean(axis=0, keepdims=True), (0, 0), sigmaX=12)   # 1 x W x 3
    strip = np.repeat(edge, pad, axis=0)
    # a faint copy of the wall texture of the top rows (high-pass), so the strip is not flat
    tex_rows = a[:16]  # only the very top rows: they are wall, never the head
    tex = tex_rows - cv2.GaussianBlur(tex_rows, (0, 0), 6)
    tex = cv2.resize(tex, (a.shape[1], pad)) * 0.6
    out = np.clip(strip + tex, 0, 255).astype(np.uint8)
    return Image.fromarray(np.vstack([out, a.astype(np.uint8)]))
