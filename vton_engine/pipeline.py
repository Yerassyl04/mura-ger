"""
MURA vton_engine — high-resolution try-on pipeline for an 8 GB GPU (RTX 4060).

Clothing (tops / bottoms / one-pieces), FASHN VTON 1.5:
  1. prepare   photo -> RGB, EXIF, long side 1728..2400 px (small photos are upscaled with
               Real-ESRGAN first); human parsing; crop to the person (2:3, margin) so FASHN's
               576x864 canvas is spent on the body, not the room
  2. generate  FASHN VTON 1.5 (bf16, 45 steps, guidance 2.5) -> model weights parked on CPU
  3. upscale   Real-ESRGAN x4 (tiles 256) back to the crop's real size, pasted into the photo;
     refine    SD 1.5 + ControlNet Tile, strength 0.22, only inside the new garment (thread,
               velvet, fur) -> parked on CPU
  4. protect   face, hair, glasses, hands and background are copied back from the ORIGINAL
               photo with a feathered mask: they stay exactly as in the user's photo
Headwear / footwear: accessories.py places the museum item by pose (exact pixels, auto-padding
on top for a tall сәукеле), the refiner only redraws a thin seam (shadow, hair, light), the item
is pasted back on top, then step 4.

VRAM: models are never on the GPU together; between steps the big ones go to CPU RAM and
torch.cuda.empty_cache() is called (peak ~3.5 GB on top of what the desktop uses).
"""
from __future__ import annotations

import gc
import logging
import os
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
WEIGHTS = HERE / "weights"
os.environ.setdefault("HF_HOME", str(WEIGHTS / "hf"))

import accessories  # noqa: E402

CATEGORIES = {"tops", "bottoms", "one-pieces", "headwear", "footwear"}
FASHN_CATEGORIES = {"tops", "bottoms", "one-pieces"}

STEPS = int(os.getenv("VTON_STEPS", "45"))
GUIDANCE = float(os.getenv("VTON_GUIDANCE", "2.5"))  # 2.5 keeps print and texture closer than 1.5
MIN_SHORT, MIN_LONG, MAX_LONG = 1152, 1728, int(os.getenv("VTON_MAX_SIDE", "2400"))
REFINE_STRENGTH = float(os.getenv("VTON_REFINE_STRENGTH", "0.22"))
HEM_EXTEND = os.getenv("VTON_HEM_EXTEND", "0") == "1"  # OFF: SD 1.5 cannot reproduce dense ornament (artefacts, 2026-11-29)
# headwear/footwear: "rerender" (realistic, ornament close to the item) or "exact" (museum pixels, seam only)
ACCESSORY_MODE = os.getenv("VTON_ACCESSORY_MODE", "rerender")
ACCESSORY_STRENGTH = float(os.getenv("VTON_ACCESSORY_STRENGTH", "0.85"))
ACCESSORY_CONTROL = float(os.getenv("VTON_ACCESSORY_CONTROL", "0.25"))   # Tile ControlNet: lower = freer redraw
ACCESSORY_REF = float(os.getenv("VTON_ACCESSORY_REF", "0.8"))            # IP-Adapter: how close to the item

# garments worn over other clothes (the person's own top stays visible under them)
OUTERWEAR = {"kamzol", "kezekei", "shapan", "shekpen", "beshpet", "ishik", "kupi"}


def seg_free(category: str) -> bool:
    """FASHN masking. Tops (камзол, кеудеше, жейде) are generated with the old garment masked out:
    otherwise the old sleeves stay as pale "ghosts" around a sleeveless камзол (tested 2026-11-29).
    Dresses and trousers keep segmentation_free (body and length preserved better).
    VTON_SEG_FREE=1 / 0 forces one mode for every category."""
    forced = os.getenv("VTON_SEG_FREE")
    if forced in ("0", "1"):
        return forced == "1"
    return category != "tops"


TYPE_WORDS = {
    "takiya": "embroidered takiya skullcap", "saukele": "tall conical saukele bridal headdress with fur trim",
    "borik": "fur-trimmed borik hat", "tymaq": "fur tymaq hat with ear flaps", "qalpaq": "white felt kalpak hat",
    "telpek": "fur hat", "kasaba": "embroidered kasaba headdress", "mandailyq": "embroidered forehead band",
    "kimeshek": "white kimeshek headscarf with embroidery framing the face",
    "zhauliq": "patterned shawl draped over the shoulders, soft natural folds, ends crossing on the chest",
    "masi": "soft leather boots",
}


def accessory_prompt(kind: str, style: str | None, type_id: str | None) -> str:
    what = TYPE_WORDS.get(type_id or "", "traditional Kazakh hat" if kind == "headwear" else "traditional Kazakh boots")
    if kind == "footwear":
        return (f"full body photo of a person standing, wearing traditional Kazakh {what} on both feet, boots fit the "
                f"legs, feet on the floor, realistic contact shadows, natural light, sharp, detailed leather texture")
    if style == "hood":
        return (f"photo of a person wearing a traditional Kazakh {what}, cloth wraps the head and falls on the "
                f"shoulders, realistic folds, natural light, detailed embroidery")
    return (f"photo of a person wearing a traditional Kazakh {what} on the head, the hat sits firmly on the head "
            f"with the right perspective, soft shadow on the forehead, natural light, sharp, detailed embroidery")

# fashn-human-parser labels
LABELS = {"background": 0, "face": 1, "hair": 2, "top": 3, "dress": 4, "skirt": 5, "pants": 6, "belt": 7,
          "bag": 8, "hat": 9, "scarf": 10, "glasses": 11, "arms": 12, "hands": 13, "legs": 14, "feet": 15,
          "torso": 16, "jewelry": 17}
GARMENT_IDS = [3, 4, 5, 6, 7, 10]
PROTECT_IDS = [1, 2, 11, 13]  # face, hair, glasses, hands

log = logging.getLogger("vton")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")


def free_vram() -> None:
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _feather(mask: np.ndarray, radius: float) -> np.ndarray:
    m = mask.astype(np.float32)
    if radius > 0:
        m = cv2.GaussianBlur(m, (0, 0), radius)
    return np.clip(m, 0, 1)[..., None]


class Engine:
    def __init__(self):
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        if self.device == "cpu":
            log.warning("NO CUDA GPU: PyTorch is a CPU build or the driver is missing; a try-on will take "
                        "tens of minutes. Run vton_engine\\setup.bat again (it installs the CUDA build).")
        self._fashn = None
        self._upscaler = None
        self._refiner = None
        self._refiner_failed = None

    # ------------------------------------------------------------------ models
    def fashn(self):
        if self._fashn is None:
            from fashn_vton import TryOnPipeline

            self._fashn = TryOnPipeline(weights_dir=str(WEIGHTS), device=self.device)
            self._fashn.tryon_model.to("cpu")  # parked until needed
            free_vram()
        return self._fashn

    def parse(self, img: Image.Image, max_side: int = 1024) -> np.ndarray:
        """Human-parser labels at the image's own size (runs on a <=1024 px copy)."""
        k = min(1.0, max_side / max(img.size))
        small = img.resize((round(img.width * k), round(img.height * k)), Image.BILINEAR) if k < 1 else img
        seg = np.asarray(self.fashn().hp_model.predict(np.asarray(small.convert("RGB")))).astype(np.uint8)
        if seg.shape[:2] != (img.height, img.width):
            seg = cv2.resize(seg, img.size, interpolation=cv2.INTER_NEAREST)
        return seg

    def pose(self, img: Image.Image, max_side: int = 1024) -> np.ndarray:
        """DWPose keypoints (134 x 2) in the image's pixels, -1 where not visible."""
        k = min(1.0, max_side / max(img.size))
        small = img.resize((round(img.width * k), round(img.height * k)), Image.BILINEAR) if k < 1 else img
        det = self.fashn().pose_model
        bgr = np.asarray(small.convert("RGB"))[..., ::-1].copy()
        cand, subset = det.pose_estimation(bgr)
        if len(cand) == 0:
            raise ValueError("no person found on the photo")
        if len(cand) > 1:
            cand, subset = det._find_best_candidate(subset, cand)
        kp = cand[0].astype(np.float64) / k
        kp[subset[0] < 0.3] = -1
        return kp

    def upscaler(self):
        if self._upscaler is None:
            from upscaler import Upscaler

            w = WEIGHTS / "4x-UltraSharp.pth"
            if not w.exists() or os.getenv("VTON_UPSCALER", "esrgan") != "ultrasharp":
                w = WEIGHTS / "RealESRGAN_x4plus.pth"
            self._upscaler = Upscaler(w, device=self.device)
        self._upscaler.net.to(self.device)
        return self._upscaler

    def park_upscaler(self):
        if self._upscaler is not None:
            self._upscaler.net.to("cpu")
        free_vram()

    def refiner_available(self) -> bool:
        return self._refiner_failed is None

    def refiner(self):
        if self._refiner is None and self._refiner_failed is None:
            try:
                from refiner import Refiner

                self._refiner = Refiner()
            except Exception as exc:  # weights not downloaded or diffusers missing: skip refinement
                self._refiner_failed = f"{type(exc).__name__}: {exc}"
                log.warning("refiner off: %s", self._refiner_failed)
        return self._refiner

    # ------------------------------------------------------------------ steps
    def _prepare(self, person: Image.Image) -> Image.Image:
        img = person.convert("RGB")
        long, short = max(img.size), min(img.size)
        # target: at least 1152 x 1728 (short x long side), at most 2400 on the long side
        need = max(MIN_SHORT / short, MIN_LONG / long)
        k = min(need, MAX_LONG / long) if need > 1 else min(1.0, MAX_LONG / long)
        if k > 1:  # small photo: real detail from Real-ESRGAN, not a blurry resize
            up = self.upscaler()(img)
            self.park_upscaler()
            img = up.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
        elif k < 1:
            img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
        return img

    @staticmethod
    def _person_box(seg: np.ndarray, w: int, h: int, aspect: float = 576 / 864):
        ys, xs = np.nonzero(seg > 0)
        if not len(xs):
            return 0, 0, w, h
        x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
        bw, bh = (x1 - x0) * 1.15, (y1 - y0) * 1.08
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if bw / bh > aspect:
            bh = bw / aspect
        else:
            bw = bh * aspect
        bw, bh = min(bw, w), min(bh, h)
        x0 = int(max(0, min(w - bw, cx - bw / 2)))
        y0 = int(max(0, min(h - bh, cy - bh / 2)))
        return x0, y0, int(x0 + bw), int(y0 + bh)

    def _protect(self, original: Image.Image, generated: Image.Image, seg_orig: np.ndarray,
                 seg_gen: np.ndarray, keep_extra: np.ndarray | None = None,
                 item_mask: np.ndarray | None = None) -> Image.Image:
        """Step 4: original pixels for face/hair/glasses/hands and the background around the person."""
        o = np.asarray(original.convert("RGB")).astype(np.float32)
        g = np.asarray(generated.convert("RGB")).astype(np.float32)
        protect = np.isin(seg_orig, PROTECT_IDS)
        if item_mask is not None:          # a hat covers hair; a hood also covers the hair
            protect &= ~item_mask
        background = (seg_orig == 0) & (seg_gen == 0)
        if item_mask is not None:
            background &= ~item_mask
        keep = protect | background
        if keep_extra is not None:
            keep |= keep_extra
        r = max(1.5, 0.0025 * max(original.size))
        a = _feather(keep, r)
        out = o * a + g * (1 - a)
        return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))

    # ------------------------------------------------------------------ main
    def run(self, person: Image.Image, garment: Image.Image, category: str, head_style: str | None = None,
            refine: bool = True, seed: int = 42, garment_type: str | None = None) -> Image.Image:
        t0 = time.time()
        base = self._prepare(person)
        seg = self.parse(base)
        log.info("prepared %sx%s in %.1fs", *base.size, time.time() - t0)
        if category in FASHN_CATEGORIES:
            out = self._clothing(base, seg, garment, category, refine, seed, garment_type)
        elif category == "headwear":
            out = self._accessory(base, seg, garment, "headwear", head_style or "crown", refine, seed, garment_type)
        elif category == "footwear":
            out = self._accessory(base, seg, garment, "footwear", None, refine, seed, garment_type)
        else:
            raise ValueError(f"unknown category {category}")
        log.info("done %sx%s in %.1fs", *out.size, time.time() - t0)
        free_vram()
        return out

    def _clothing(self, base, seg, garment, category, refine, seed, garment_type=None):
        pipe = self.fashn()
        # flat-lay cutout on white, as FASHN expects for product photos
        g = garment.convert("RGBA")
        pad = round(max(g.size) * 0.06)
        white = Image.new("RGB", (g.width + 2 * pad, g.height + 2 * pad), "white")
        white.paste(g, (pad, pad), g)

        box = self._person_box(seg, *base.size)
        crop = base.crop(box)
        # step 2: generation (only the try-on model on the GPU)
        pipe.tryon_model.to(self.device)
        try:
            gen = pipe(person_image=crop, garment_image=white, category=category, garment_photo_type="flat-lay",
                       num_timesteps=STEPS, guidance_scale=GUIDANCE, seed=seed,
                       segmentation_free=seg_free(category)).images[0]
        finally:
            pipe.tryon_model.to("cpu")
            free_vram()
        # step 3: x4 upscale to the crop's real size, pasted into the photo
        up = self.upscaler()(gen)
        self.park_upscaler()
        up = up.resize(crop.size, Image.LANCZOS)
        full = base.copy()
        full.paste(up, box[:2])
        seg_gen = self.parse(full)
        garment_mask = np.zeros(seg.shape, bool)
        x0, y0, x1, y1 = box
        garment_mask[y0:y1, x0:x1] = np.isin(seg_gen[y0:y1, x0:x1], GARMENT_IDS)
        if refine and garment_mask.any() and self.refiner():
            m = Image.fromarray((garment_mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))
            full = self._refiner.run(full, m, strength=REFINE_STRENGTH, seed=seed)
            free_vram()
        # step 4: outside the crop everything is the original photo
        outside = np.ones(seg.shape, bool)
        outside[y0:y1, x0:x1] = False
        keep = outside
        if garment_type in OUTERWEAR:
            # Worn OVER the person's own clothes: FASHN replaces the old top, so where the original had
            # clothing and the result shows bare skin (chest in the opening of a камзол, arms beside a
            # sleeveless one) the person's own T-shirt / shirt / dress is put back under the new garment.
            # The same for the legs: a long шапан is generated as a one-piece, which takes the trousers off
            # (bare legs under the hem) -> the person's own trousers / skirt are put back below it.
            under = (np.isin(seg, [3, 4, 5, 10]) & np.isin(seg_gen, [12, 16])) | \
                    (np.isin(seg, [5, 6]) & np.isin(seg_gen, [14]))
            under = cv2.morphologyEx(under.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)) > 0
            keep = keep | under
        if category == "one-pieces":
            # Any long item (көйлек too) drawn shorter than the person's own trousers: the trousers stay
            # below its hem instead of bare shins with scraps of denim at the ankles.
            legs = np.isin(seg, [5, 6]) & np.isin(seg_gen, [14])
            keep = keep | (cv2.morphologyEx(legs.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)) > 0)
        keep = keep | self._detached_below(seg_gen, box)
        result = self._protect(base, full, seg, seg_gen, keep_extra=keep)
        # "Ghosts": where the old garment was (e.g. a T-shirt sleeve beside a sleeveless камзол) the
        # result is background, but that background is FASHN's soft redraw next to the sharp original
        # wall that step 4 put back -> a visible pale patch. It is repainted AFTER step 4, from the sharp
        # surroundings (found by saving the intermediate images, 2026-11-29).
        ghost = np.zeros(seg.shape, bool)
        ghost[y0:y1, x0:x1] = np.isin(seg[y0:y1, x0:x1], GARMENT_IDS + [12, 16]) & (seg_gen[y0:y1, x0:x1] == 0)
        ghost = cv2.morphologyEx(ghost.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
        if refine and ghost.sum() > 0.0002 * ghost.size and self.refiner():
            gm = Image.fromarray((ghost * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(15))
            result = self._refiner.run(result, gm, strength=1.0, control=0.3, seed=seed,
                                       prompt="photo of the room background behind a person, wall texture, "
                                              "natural light, high quality")
            free_vram()
        if refine and category == "one-pieces" and HEM_EXTEND and self.refiner():
            result = self._extend_hem(result, seg, garment, seed)
        return result

    @staticmethod
    def _detached_below(seg_gen, box) -> np.ndarray:
        """FASHN draws a long dress only to about the knee and sometimes paints the rest of its fabric on the
        shins as a separate piece (pink "socks" under a pink көйлек). Clothing pieces that are not joined to
        the main garment and start below its hem are put back to the original photo (legs / own trousers)."""
        x0, y0, x1, y1 = box
        cloth = np.isin(seg_gen[y0:y1, x0:x1], [3, 4, 5, 6, 7, 10]).astype(np.uint8)
        out = np.zeros(seg_gen.shape, bool)
        if not cloth.any():
            return out
        k = max(3, round(0.004 * max(cloth.shape)))
        cloth = cv2.morphologyEx(cloth, cv2.MORPH_OPEN, np.ones((k, k), np.uint8))  # break thin bridges
        n, lab, st, _ = cv2.connectedComponentsWithStats(cloth, connectivity=8)
        if n <= 2:
            return out
        main = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
        hem = st[main, cv2.CC_STAT_TOP] + st[main, cv2.CC_STAT_HEIGHT]
        margin = 0.01 * cloth.shape[0]
        for i in range(1, n):
            if i != main and st[i, cv2.CC_STAT_TOP] > hem - margin:
                out[y0:y1, x0:x1] |= lab == i
        if out.any():
            out = cv2.dilate(out.astype(np.uint8), np.ones((2 * k + 1, 2 * k + 1), np.uint8)) > 0
            log.info("detached garment pieces below the hem put back to the original: %d px", int(out.sum()))
        return out

    def _extend_hem(self, result, seg, garment, seed):
        """FASHN draws long robes and dresses only to about the knee. The museum cutout tells how long the
        item really is (length / shoulder-row width); the person's pose tells where that hem must be.
        If FASHN stopped short, the missing part is painted below the hem with the item as reference."""
        a = np.asarray(garment.convert("RGBA").getchannel("A")) > 60
        ys = np.nonzero(a.any(axis=1))[0]
        if not len(ys):
            return result
        t, b = ys.min(), ys.max()
        xs = np.nonzero(a[t + int(0.15 * (b - t))])[0]
        if len(xs) < 2:
            return result
        ratio = (b - t + 1) / (np.ptp(xs) + 1)
        try:
            kp = self.pose(result)
        except ValueError:
            return result
        sh = [kp[i] for i in (2, 5) if kp[i, 0] >= 0]
        neck = kp[1] if kp[1, 0] >= 0 else (np.mean(sh, axis=0) if len(sh) == 2 else None)
        ank = [kp[i, 1] for i in (10, 13) if kp[i, 1] >= 0]
        if len(sh) < 2 or neck is None or not ank:
            return result
        H = result.height
        # Target hem by the item's own proportion, anchored on the body (shoulder width varies too much
        # between people): ratio <= 2.0 short (no change), >= 2.6 full length (ankles), knee..ankle between.
        # The LOWER ankle is used (crossed legs confuse one of them); never over the feet.
        ankle = max(ank) - 0.02 * H
        knees = [kp[i, 1] for i in (9, 12) if kp[i, 1] >= 0]
        knee = max(knees) if knees else (neck[1] + ankle) / 2
        if ratio <= 2.0:
            return result
        f = min(1.0, (ratio - 2.0) / 0.6)
        target = knee + f * (ankle - knee)
        seg_r = self.parse(result)
        cloth = np.isin(seg_r, [3, 4, 5, 10])
        widths = cloth.sum(axis=1)
        # the hem is where the cloth is still at least a quarter of its widest row (small stray
        # "cloth" pixels near the feet do not count)
        rows = np.nonzero(widths > max(0.02 * result.width, 0.25 * widths.max()))[0]
        if not len(rows):
            return result
        hem = int(rows.max())
        if target - hem < 0.06 * H:
            return result  # already long enough (short robes are left alone)
        band = cloth[max(0, hem - int(0.03 * H)):hem + 1]
        cx = np.nonzero(band.any(axis=0))[0]
        x0, x1 = int(cx.min()), int(cx.max())
        m = np.zeros(seg_r.shape, bool)
        top, bot = hem - int(0.06 * H), int(target)  # overlap the drawn hem so there is no seam
        for y in range(top, bot + 1):
            f = (y - top) / max(1, bot - top)
            grow = int(0.08 * (x1 - x0) * f)  # a long robe flares a little towards the hem
            m[y, max(0, x0 - grow):min(result.width, x1 + grow + 1)] = True
        m &= ~np.isin(seg_r, [13, 1, 2])  # hands, face and hair stay as they are
        g = garment.convert("RGBA")
        ref = Image.new("RGB", g.size, "white")
        ref.paste(g, (0, 0), g)
        log.info("hem %d -> %d (ratio %.2f)", hem, bot, ratio)
        out = self._refiner.run(result, Image.fromarray((m * 255).astype(np.uint8)), strength=1.0, control=0.0,
                                ref=ref, ref_scale=0.8, seed=seed, feather=max(8, int(0.012 * H)),
                                prompt="the lower part of a long traditional Kazakh robe falling down to the ankles, "
                                       "the same fabric, colour and ornament, natural folds, realistic photo")
        free_vram()
        # Only the painted FABRIC is kept: where the parser sees no cloth inside the mask (SD's soft
        # background at the sides) the previous pixels come back, so the robe follows its own outline.
        cloth2 = np.isin(self.parse(out), [3, 4, 5, 10]) & m
        cloth2 = cv2.morphologyEx(cloth2.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)) > 0
        o = np.asarray(out).astype(np.float32)
        lab = cv2.cvtColor(np.asarray(out), cv2.COLOR_RGB2LAB).astype(np.float32)
        # colour match: the new fabric gets the mean/spread (LAB) of the fabric just above the old hem
        ref_rows = np.zeros(m.shape, bool)
        ref_rows[max(0, hem - int(0.16 * H)):max(0, hem - int(0.07 * H))] = True
        src, new = cloth & ref_rows, cloth2 & ~cloth
        if src.sum() > 500 and new.sum() > 500:
            mu_s, sd_s = lab[src].mean(0), lab[src].std(0) + 1e-3
            mu_n, sd_n = lab[new].mean(0), lab[new].std(0) + 1e-3
            fixed = np.clip((lab - mu_n) / sd_n * sd_s + mu_s, 0, 255).astype(np.uint8)
            o = cv2.cvtColor(fixed, cv2.COLOR_LAB2RGB).astype(np.float32)
        a = cv2.GaussianBlur(cloth2.astype(np.float32), (0, 0), 2.5)[..., None]
        prev = np.asarray(result).astype(np.float32)
        return Image.fromarray(np.clip(o * a + prev * (1 - a), 0, 255).astype(np.uint8))

    def _accessory(self, base, seg, item, kind, style, refine, seed, garment_type=None):
        kp = self.pose(base)
        if kind == "headwear":
            pl = accessories.place_headwear(base, kp, seg, item, style)
        else:
            pl = accessories.place_footwear(base, kp, item, seg)
        if pl.pad_top:
            person_rows = np.nonzero((seg > 0).any(axis=1))[0]
            free = int(person_rows.min()) - 8 if len(person_rows) else 0  # wall above the head
            base = accessories.pad_top(base, pl.pad_top, free)
            # 255 = "added area": not background, so step 4 keeps the redrawn strip, not the mirror
            seg = np.vstack([np.full((pl.pad_top, seg.shape[1]), 255, np.uint8), seg])
        if garment_type == "zhauliq":
            # a shawl is photographed flat (a rectangle): only the part over head and shoulders is kept,
            # the rest of the rectangle would hang in the air
            drape = accessories.drape_mask(kp, seg, pl.pad_top)
            alpha = np.asarray(pl.layer.getchannel("A")) * drape
            pl.layer.putalpha(Image.fromarray(alpha.astype(np.uint8)))
            pl.mask = Image.fromarray((drape * 255).astype(np.uint8))
        comp = base.convert("RGBA")
        comp.alpha_composite(pl.layer)
        comp = comp.convert("RGB")
        item_mask = np.asarray(pl.mask) > 127
        leftover = None
        if kind == "footwear":
            # bare feet that the boots do not cover (toes in front) are painted out
            leftover = (seg == 15) & ~item_mask
            leftover = cv2.dilate(leftover.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
            leftover &= ~item_mask
            if leftover.any():
                c = cv2.inpaint(np.asarray(comp), leftover.astype(np.uint8) * 255, 7, cv2.INPAINT_TELEA)
                comp = Image.fromarray(c)
                seg = seg.copy()
                seg[leftover] = 255  # "edited area": step 4 must not bring the original toes back
        if refine and ACCESSORY_MODE == "rerender" and self.refiner():
            # The placed museum photo only sets size and position. The whole item area (+ margin) is
            # redrawn by SD 1.5 so it gets the photo's perspective, volume, light and contact shadows;
            # the museum item is the image prompt (IP-Adapter), so colours and ornament stay its own.
            grow = max(4, int(0.012 * max(base.size)))
            k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
            m = cv2.dilate(item_mask.astype(np.uint8), k, iterations=grow) > 0
            if leftover is not None:
                m |= leftover
            if pl.pad_top:
                # the added strip above the photo: its own gentle pass WITHOUT the item reference
                # (with it, IP-Adapter paints the whole strip with ornament)
                strip = np.zeros(m.shape, bool)
                strip[: pl.pad_top + 8] = True
                strip &= ~m
                comp = self._refiner.run(comp, Image.fromarray((strip * 255).astype(np.uint8)), strength=0.5,
                                         seed=seed, prompt="plain wall behind a person, photo, natural light")
            if pl.style == "hood":
                m &= ~np.isin(seg, [1, 11])  # the face inside a kimeshek stays the user's own
            g = item.convert("RGBA")
            ref = Image.new("RGB", g.size, "white")
            ref.paste(g, (0, 0), g)
            strength, control = ACCESSORY_STRENGTH, ACCESSORY_CONTROL
            if garment_type == "saukele":
                strength = min(strength, 0.7)  # keep the tall cone
            elif garment_type == "zhauliq":
                # a shawl is photographed flat (a rectangle): it has to be re-draped over head and shoulders,
                # so the placed rectangle barely constrains the result; its pattern comes from the reference
                strength, control = 0.95, 0.1
            comp = self._refiner.run(
                comp, Image.fromarray((m * 255).astype(np.uint8)), strength=strength,
                control=control, ref=ref, ref_scale=ACCESSORY_REF, seed=seed, prompt=accessory_prompt(kind, pl.style, garment_type))
            free_vram()
            item_mask = m
        elif refine and self.refiner():
            from refiner import band

            seam = band(pl.mask, inner=3, outer=max(6, int(0.012 * max(base.size))))
            if leftover is not None and leftover.any():
                s = np.asarray(seam).copy()
                s[leftover] = 255
                seam = Image.fromarray(s)
            if pl.pad_top:  # the mirrored strip above the photo is redrawn as well
                s = np.asarray(seam).copy()
                s[: pl.pad_top + 8] = 255
                s[item_mask] = 0
                seam = Image.fromarray(s)
            comp = self._refiner.run(comp, seam, strength=0.5 if pl.pad_top else 0.42, seed=seed)
            free_vram()
            # the museum item stays exact: its inner pixels are pasted back over the refined seam
            inner = cv2.erode(item_mask.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
            a = _feather(inner, 1.5)
            c = np.asarray(comp).astype(np.float32)
            it = np.asarray(pl.layer.convert("RGB")).astype(np.float32)
            comp = Image.fromarray(np.clip(it * a + c * (1 - a), 0, 255).astype(np.uint8))
        if kind == "headwear" and pl.style == "hood":
            # the hood frames the face: the original face is put back on top of it
            face = np.isin(seg, [1, 11])
            item_cover = item_mask & ~face
            return self._protect(base, comp, seg, seg, item_mask=item_cover)
        return self._protect(base, comp, seg, seg, item_mask=item_mask)
