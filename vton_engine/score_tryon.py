"""
MURA vton_engine — how similar is a try-on result to the museum item?

  python vton_engine/score_tryon.py RESULTS_DIR PERSONS_DIR [--log log.tsv] [--out scores.json]

RESULTS_DIR holds <category>/<type>_<exhibit>.jpg made by a batch run, log.tsv says which person photo
was used for which exhibit (columns: exhibit, category, type, person prefix, seconds, status).

For every result the NEW item is isolated (pixels that changed against the person photo AND that the
human parser calls clothing / hat / shoes), then compared with the museum cutout:
  colour   — LAB colour histogram intersection (0..1): same colours in the same proportions
  pattern  — DINOv2 (facebook/dinov2-small) embedding cosine (0..1): shape and ornament
  score    — 100 * (0.5 * colour + 0.5 * pattern)

These are our own numbers, not a standard benchmark. They rank the exhibits; the threshold for
"good enough" was chosen by looking at the results (see prepare_dataset.py, AI_MIN_SCORE).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
os.environ.setdefault("HF_HOME", str(HERE / "weights" / "hf"))

ITEM_LABELS = {  # parser labels that can belong to the new item, per category
    "tops": [3, 4, 5, 10], "bottoms": [5, 6], "one-pieces": [3, 4, 5, 6, 10],
    "headwear": [9, 10, 2], "footwear": [15, 14],
}


def lab_hist(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    h = cv2.calcHist([lab], [0, 1, 2], mask.astype(np.uint8), [8, 12, 12], [0, 256, 0, 256, 0, 256])
    return h.flatten() / max(1.0, h.sum())


class Scorer:
    def __init__(self, device="cuda"):
        from fashn_human_parser import FashnHumanParser
        from transformers import AutoImageProcessor, AutoModel

        self.device = device
        self.hp = FashnHumanParser(device=device)
        self.proc = AutoImageProcessor.from_pretrained("facebook/dinov2-small")
        self.dino = AutoModel.from_pretrained("facebook/dinov2-small").to(device).eval()

    def parse(self, img: Image.Image) -> np.ndarray:
        k = min(1.0, 1024 / max(img.size))
        small = img.resize((round(img.width * k), round(img.height * k))) if k < 1 else img
        seg = np.asarray(self.hp.predict(np.asarray(small.convert("RGB")))).astype(np.uint8)
        return cv2.resize(seg, img.size, interpolation=cv2.INTER_NEAREST)

    @torch.inference_mode()
    def embed(self, img: Image.Image) -> torch.Tensor:
        x = self.proc(images=img, return_tensors="pt").to(self.device)
        e = self.dino(**x).last_hidden_state[:, 0]
        return torch.nn.functional.normalize(e, dim=-1)[0]

    def item_mask(self, result: Image.Image, person: Image.Image, category: str) -> np.ndarray:
        # the person photo is aligned at the bottom (headwear adds rows on top of the result)
        p = person.convert("RGB").resize((result.width, round(person.height * result.width / person.width)))
        canvas = Image.new("RGB", result.size, "white")
        canvas.paste(p, (0, result.height - p.height))
        a = np.asarray(result.convert("RGB")).astype(np.int16)
        b = np.asarray(canvas).astype(np.int16)
        changed = np.abs(a - b).sum(axis=2) > 60
        changed = cv2.morphologyEx(changed.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)) > 0
        seg = self.parse(result)
        m = changed & np.isin(seg, ITEM_LABELS[category])
        if m.sum() < 0.002 * m.size:  # parser missed an unusual item (e.g. a tall сәукеле): changed area only
            m = changed
        return m

    def score(self, result: Image.Image, person: Image.Image, cutout: Image.Image, category: str) -> dict:
        m = self.item_mask(result, person, category)
        if m.sum() < 500:
            return {"colour": 0.0, "pattern": 0.0, "score": 0.0, "pixels": int(m.sum())}
        rgb = np.asarray(result.convert("RGB"))
        ys, xs = np.nonzero(m)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        crop = np.where(m[..., None], rgb, 255)[y0:y1, x0:x1].astype(np.uint8)
        cut = cutout.convert("RGBA")
        ca = np.asarray(cut.getchannel("A")) > 60
        crgb = np.asarray(cut.convert("RGB"))
        colour = float(np.minimum(lab_hist(rgb, m), lab_hist(crgb, ca)).sum())
        ref = np.where(ca[..., None], crgb, 255).astype(np.uint8)
        pattern = float((self.embed(Image.fromarray(crop)) @ self.embed(Image.fromarray(ref))).clamp(0, 1))
        return {"colour": round(colour, 3), "pattern": round(pattern, 3),
                "score": round(100 * (0.5 * colour + 0.5 * pattern), 1), "pixels": int(m.sum())}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("results")
    ap.add_argument("persons")
    ap.add_argument("--log", default=None)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    res_dir, pers_dir = Path(args.results), Path(args.persons)
    log = Path(args.log or res_dir / "log.tsv")
    cats = json.loads((HERE / "categories.json").read_text("utf-8"))["items"]
    people = {p.name[:13]: p for p in pers_dir.glob("*.jpg")}
    out_file = Path(args.out or res_dir / "scores.json")
    scores = json.loads(out_file.read_text("utf-8")) if out_file.exists() else {}
    sc = Scorer()
    for line in log.read_text("utf-8").splitlines():
        ex, cat, typ, pfx, _secs, status = line.split("\t")[:6]
        f = res_dir / cat / f"{typ}_{ex}.jpg"
        if ex in scores or status != "ok" or not f.exists() or ex not in cats:
            continue
        cut = Image.open(ROOT / "catalog" / "cutouts" / f"{cats[ex]['photos'][0]['key']}.webp")
        s = sc.score(Image.open(f), Image.open(people[pfx]), cut, cat)
        scores[ex] = {"type": typ, "category": cat, **s}
        print(ex, cat, typ, s, flush=True)
        out_file.write_text(json.dumps(scores, ensure_ascii=False, indent=1), "utf-8")
    print("scored", len(scores))


if __name__ == "__main__":
    main()
