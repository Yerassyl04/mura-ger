"""
MURA — виртуалды киіп көруге арналған киім бейнелерін дайындау.

Әр жәдігер фотосынан (catalog/images/<id>/NN.jpg) фонды алып тастап,
мөлдір фонды WebP ретінде сақтайды: catalog/cutouts/<id>/NN.webp.
Сонымен бірге catalog/cutouts/index.json жазылады: {"<id>/NN": [ені, биіктігі]}.

Қажет: Python 3.9+, pip install "rembg[cpu]" pillow
Іске қосу:  python tools/cut_garments.py            (тек жаңа фотолар)
            python tools/cut_garments.py --force    (барлығын қайта жасау)
            python tools/cut_garments.py --only 124437 6146
Бірінші іске қосқанда rembg моделі (~200 МБ) жүктеледі; бір фото ~15 с (CPU).
"""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "catalog" / "images"
OUT = ROOT / "catalog" / "cutouts"
MAX_SIDE = 800  # сайтқа жеткілікті, файл көлемі шағын
PAD = 4         # кесілген бейненің айналасындағы бос жиек, px


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="бар файлдарды қайта жасау")
    ap.add_argument("--only", nargs="*", help="тек осы жәдігер id-лері")
    ap.add_argument("--model", default="birefnet-general-lite", help="rembg моделі (birefnet-general-lite — ақ киімді ақ фоннан да дұрыс бөледі; u2net, isnet-general-use — жылдамырақ)")
    args = ap.parse_args()

    from rembg import new_session, remove

    session = new_session(args.model)

    photos = sorted(SRC.glob("*/*.jpg"))
    if args.only:
        keep = set(args.only)
        photos = [p for p in photos if p.parent.name in keep]

    done = 0
    for i, src in enumerate(photos, 1):
        key = f"{src.parent.name}/{src.stem}"
        dst = OUT / src.parent.name / (src.stem + ".webp")
        if dst.exists() and not args.force:
            continue
        img = Image.open(src).convert("RGB")
        cut = remove(img, session=session, post_process_mask=True)
        bbox = cut.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
        if not bbox:
            print(f"[{i}/{len(photos)}] {key}: киім табылмады, өткізілді", file=sys.stderr)
            continue
        l, t, r, b = bbox
        cut = cut.crop((max(0, l - PAD), max(0, t - PAD), min(cut.width, r + PAD), min(cut.height, b + PAD)))
        cut.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        cut.save(dst, "WEBP", quality=86, method=6)
        done += 1
        print(f"[{i}/{len(photos)}] {key} -> {cut.width}x{cut.height}")
        if done % 10 == 0:
            write_index()  # жұмыс үзіліп қалса да тізім сақталады

    total = write_index()
    print(f"Дайын: {done} жаңа бейне, барлығы {total}.")


def write_index():
    """index.json-ды бар .webp файлдарынан қайта құрады."""
    index = {}
    for f in sorted(OUT.glob("*/*.webp")):
        with Image.open(f) as im:
            index[f"{f.parent.name}/{f.stem}"] = [im.width, im.height]
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=0), "utf-8")
    return len(index)


if __name__ == "__main__":
    main()
