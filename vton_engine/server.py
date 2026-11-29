"""
MURA vton_engine — FastAPI try-on service (port 8001).

  python vton_engine/server.py
  (first: python vton_engine/download_weights.py)

POST /api/vton/try-on   multipart:
    person_image   user photo (JPEG/PNG/WebP, gallery or camera)
    garment_image  garment photo (flat-lay cutout, ideally transparent PNG/WebP)   } one of
    exhibit_id     MURA exhibit id: the cutout is taken from catalog/cutouts/       }
    photo_key      optional "<id>/NN" of the exhibit photo to use
    category       tops | bottoms | one-pieces | headwear | footwear (default: from categories.json)
    refine         true/false (default true)   diffusion refiner over the garment
    seed           int (default 42)
  -> image/jpeg (long side 1728..2400 px)

GET /health -> {"status": "ready", ...}

Only one job runs at a time (asyncio.Lock); the GPU work runs in a worker thread.
Listens on 127.0.0.1 only: the MURA Node server is the public front.
"""
from __future__ import annotations

import asyncio
import io
import json
import os
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
os.environ.setdefault("HF_HOME", str(HERE / "weights" / "hf"))

from pipeline import CATEGORIES, Engine  # noqa: E402

MAX_UPLOAD = 25 * 1024 * 1024
app = FastAPI(title="MURA vton_engine", version="1.0")
engine = Engine()
lock = asyncio.Lock()
stats = {"jobs": 0, "last_seconds": None}


def load_categories() -> dict:
    """Exhibits offered for AI try-on: only the "best" ones (see prepare_dataset.py, AI_MIN_SCORE),
    or all of them with VTON_ALL=1. Items from an older categories.json without the flag count as best."""
    f = HERE / "categories.json"
    items = json.loads(f.read_text("utf-8"))["items"] if f.exists() else {}
    if os.getenv("VTON_ALL") == "1":
        return items
    return {k: v for k, v in items.items() if v.get("best", True)}


CATS = load_categories()


def read_image(raw: bytes) -> Image.Image:
    if not raw or len(raw) > MAX_UPLOAD:
        raise HTTPException(400, "empty or too large image")
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except Exception as exc:
        raise HTTPException(400, f"not an image: {exc}") from exc
    return ImageOps.exif_transpose(img)


@app.get("/health")
def health():
    import torch

    free, total = torch.cuda.mem_get_info() if torch.cuda.is_available() else (0, 0)
    return {
        "status": "ready",
        "busy": lock.locked(),
        "categories": sorted(CATEGORIES),
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "vram_free_gb": round(free / 2**30, 2),
        "vram_total_gb": round(total / 2**30, 2),
        "refiner": engine.refiner_available(),
        "exhibits": len(CATS),
        **stats,
    }


@app.post("/api/vton/try-on")
async def try_on(
    person_image: UploadFile = File(...),
    garment_image: UploadFile | None = File(None),
    exhibit_id: str | None = Form(None),
    photo_key: str | None = Form(None),
    category: str | None = Form(None),
    refine: bool = Form(True),
    seed: int = Form(42),
):
    person = read_image(await person_image.read())
    head_style = garment_type = None
    if exhibit_id:
        item = CATS.get(str(exhibit_id))
        if not item:
            raise HTTPException(404, "unknown exhibit or no try-on category")
        keys = [p["key"] for p in item["photos"]]
        key = photo_key if photo_key in keys else keys[0]
        garment = Image.open(ROOT / "catalog" / "cutouts" / f"{key}.webp")
        category = category or item["category"]
        head_style = item.get("head_style")
        garment_type = item.get("type")
        if item.get("single"):  # one boot on the museum photo -> a pair
            from accessories import as_pair, _trim
            garment = as_pair(_trim(garment), force=True)
    elif garment_image is not None:
        garment = read_image(await garment_image.read())
    else:
        raise HTTPException(400, "garment_image or exhibit_id is required")
    if category not in CATEGORIES:
        raise HTTPException(400, f"category must be one of {sorted(CATEGORIES)}")

    async with lock:
        t0 = time.time()
        try:
            result = await run_in_threadpool(
                engine.run, person, garment, category, head_style=head_style, refine=refine, seed=seed,
                garment_type=garment_type)
        except Exception as exc:
            raise HTTPException(500, f"{type(exc).__name__}: {str(exc)[:400]}") from exc
        stats["jobs"] += 1
        stats["last_seconds"] = round(time.time() - t0, 1)
    out = io.BytesIO()
    result.save(out, format="JPEG", quality=95, subsampling=0)
    return Response(out.getvalue(), media_type="image/jpeg",
                    headers={"X-Seconds": str(stats["last_seconds"]), "X-Size": f"{result.width}x{result.height}"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.getenv("VTON_HOST", "127.0.0.1"), port=int(os.getenv("VTON_PORT", "8001")))
