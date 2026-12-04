"""
MURA vton_engine — prepare the museum garments for try-on.

  python vton_engine/prepare_dataset.py              # classify + make missing cutouts
  python vton_engine/prepare_dataset.py --recut      # redo every cutout (slow on CPU)

1. Reads catalog/catalog.json and gives every exhibit a try-on category:
     tops        камзол, кәжекей/кеудеше, жейде
     one-pieces  шапан, шекпен, күпі, ішік/тон, бешпент (long robes), көйлек, қалыңдықтың киімі
     bottoms     шалбар, белдемше
     headwear    сәукеле, кимешек, қасаба, жаулық/шәлі, маңдайлық, тақия, бөрік, тымақ, қалпақ, телпек
     footwear    мәсі мен етік
   Belts (белбеу) stay in the quick overlay only.
2. Makes flat-lay cutouts without background (catalog/cutouts/<id>/NN.webp) with rembg,
   using tools/cut_garments.py (BiRefNet-lite by default: it also keeps white garments on white
   backgrounds, where isnet-general-use lost sleeves and veils; pass --model isnet-general-use if wanted).
3. Measures each cutout for the headwear/footwear placement (bounding box of the opaque part)
   and writes vton_engine/categories.json, which server.py and the Node server read.

No synthetic pairs are generated: FASHN cannot learn a new category from SDXL-inpainted look-alikes
(see train_lora.py). A real paired dataset is needed for that.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CATALOG = ROOT / "catalog" / "catalog.json"
CUTOUTS = ROOT / "catalog" / "cutouts"
OUT = HERE / "categories.json"

BY_TYPE = {
    "kamzol": "tops", "kezekei": "tops", "zheide": "tops",
    "shapan": "one-pieces", "shekpen": "one-pieces", "kupi": "one-pieces", "ishik": "one-pieces",
    "beshpet": "one-pieces", "koilek": "one-pieces", "kalyndyq": "one-pieces",
    "shalbar": "bottoms", "beldemshe": "bottoms",
    "masi": "footwear",
}
BY_CATEGORY = {"bas": "headwear", "ayaq": "footwear"}

# How a headwear item sits on the head (used by headwear.py):
#   crown — on top of the head, bottom edge on the forehead (тақия, бөрік, сәукеле ...)
#   hood  — frames the face and falls on the shoulders (кимешек, жаулық)
#   band  — across the forehead (маңдайлық)
HEAD_STYLE = {"kimeshek": "hood", "zhauliq": "hood", "mandailyq": "band"}
# museum photos that show ONE boot: the engine mirrors it into a pair
SINGLE_BOOT = {"7964"}

# Museum photos that cannot be tried on, whatever the background removal does
# (checked by eye on the contact sheets of all 190 cutouts, 2026-11-29)
EXCLUDE = {
    "6074": "photo of a mannequin's legs in trousers",
    "6080": "the cutout contains a mannequin's/person's face",
    "6140": "a whole dressed mannequin, the item is tiny",
    "48663": "a narrow strip (fragment), not a wearable shape",
    # кимешек fragments: only the embroidered strip/frame survived (checked on test try-ons, 2026-11-29)
    "48845": "кимешек fragment (embroidered strip)",
    "48852": "кимешек fragment (embroidered strip)",
    "48873": "кимешек fragment (embroidered frame)",
    "8990": "кимешек fragment (embroidered frame with ties)",
    "134520": "кимешек fragment (embroidered U-frame)",
}


# AI try-on is offered only for the exhibits that came out closest to the museum item.
# quality.json holds the scores of a test run on reference photos (vton_engine/score_tryon.py);
# an exhibit is "best" when its score reaches AI_MIN_SCORE for its category (thresholds chosen by
# looking at the ranked results: above them the try-on clearly shows the museum item, below them
# mostly fragments, mannequins or a changed cut) and it is not in AI_REJECT.
# The website catalogue is not changed: the other exhibits keep the ordinary photo try-on,
# and MURA_VTON_ALL=1 offers AI for all of them.
QUALITY = HERE / "quality.json"
# headwear/footwear keep more of their own pixels, so their scores run higher than garments'
AI_MIN_SCORE = {"headwear": 65.0, "footwear": 65.0, "tops": 55.0, "bottoms": 55.0, "one-pieces": 55.0}
# scored high enough, but wrong by eye (checked on the test sheets, 2026-11-29)
AI_REJECT = {
    "130844": "кимешек photographed on a mannequin head with flowers: the flowers are tried on too",
    "131150": "same mannequin head with flowers",
    "15032": "only a shirt fragment survived: the result is a crop top",
    "14444": "fur fragment on the collar turns into a stray patch",
}
# The showcase: AI try-on is offered only for these 12 (the highest-scoring of each kind, checked by eye;
# шапан, көйлек, камзол and one сәукеле, no footwear). When this set is not empty it replaces the score
# threshold above; empty = threshold only.
AI_PICK = {
    "130832", "131918", "99030", "130820", "124437",           # шапан (5)
    "130850", "130538", "133562",                              # көйлек (3)
    "140952", "106656", "110424",                              # камзол (3)
    "108169",                                                  # сәукеле (1)
}


def category_of(type_id: str, cat: str) -> str | None:
    return BY_TYPE.get(type_id) or BY_CATEGORY.get(cat)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--recut", action="store_true", help="redo all cutouts")
    ap.add_argument("--model", default=None, help="rembg model for tools/cut_garments.py")
    ap.add_argument("--skip-cutouts", action="store_true", help="only classify existing cutouts")
    args = ap.parse_args()

    if not args.skip_cutouts:
        cmd = [sys.executable, str(ROOT / "tools" / "cut_garments.py")]
        if args.recut:
            cmd.append("--force")
        if args.model:
            cmd += ["--model", args.model]
        print("cutouts:", " ".join(cmd[1:]))
        subprocess.run(cmd, check=True)

    catalog = json.loads(CATALOG.read_text("utf-8"))
    quality = json.loads(QUALITY.read_text("utf-8")) if QUALITY.exists() else {}
    items = {}
    counts: dict[str, int] = {}
    for t in catalog["types"]:
        for e in t["exhibits"]:
            cat = category_of(t["id"], t.get("category", ""))
            if not cat or str(e["id"]) in EXCLUDE:
                continue
            photos = []
            for p in e.get("photos", []):
                key = p.replace("images/", "").rsplit(".", 1)[0]
                f = CUTOUTS / f"{key}.webp"
                if not f.exists():
                    continue
                with Image.open(f) as im:
                    bbox = im.getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox() or (0, 0, *im.size)
                    photos.append({"key": key, "size": list(im.size), "bbox": list(bbox)})
            if not photos:
                continue
            items[str(e["id"])] = {
                "category": cat,
                "type": t["id"],
                "head_style": HEAD_STYLE.get(t["id"], "crown") if cat == "headwear" else None,
                "single": str(e["id"]) in SINGLE_BOOT,
                "photos": photos,
                "score": quality.get(str(e["id"]), {}).get("score"),
                # without quality.json (no test run yet) every exhibit is offered
                "best": (str(e["id"]) in AI_PICK) if AI_PICK else
                        (not quality or ((quality.get(str(e["id"]), {}).get("score") or 0) >= AI_MIN_SCORE[cat]
                                         and str(e["id"]) not in AI_REJECT)),
            }
            counts[cat] = counts.get(cat, 0) + 1
    OUT.write_text(json.dumps({"items": items}, ensure_ascii=False, indent=1), "utf-8")
    print("categories.json:", counts, "total", len(items),
          "best (AI try-on):", sum(it["best"] for it in items.values()))


if __name__ == "__main__":
    main()
