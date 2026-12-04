"""
MURA vton_engine — download all open weights into vton_engine/weights/ (ignored by git).

  python vton_engine/download_weights.py            # everything needed by server.py
  python vton_engine/download_weights.py --no-sd    # skip the Stable Diffusion refiner (~3.6 GB)
  python vton_engine/download_weights.py --ultrasharp   # also 4x-UltraSharp (CC BY-NC-SA 4.0)

Everything is free and open:
  fashn-ai/fashn-vton-1.5           Apache-2.0   try-on model (~2 GB)
  fashn-ai/DWPose                   Apache-2.0   pose (YOLOX + DWPose ONNX)
  fashn-ai/fashn-human-parser       (see card)   human parsing (downloaded on first use)
  Real-ESRGAN x4plus                BSD-3        upscaler
  stable-diffusion-v1-5 + ControlNet tile v1.1   CreativeML OpenRAIL-M / OpenRAIL   refiner + seam harmonisation
  h94/IP-Adapter (plus, SD 1.5)     Apache-2.0   museum item as image prompt when headwear/footwear is redrawn
"""
from __future__ import annotations

import argparse
import os
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEIGHTS = HERE / "weights"
os.environ.setdefault("HF_HOME", str(WEIGHTS / "hf"))  # keep the Hugging Face cache inside the project

from huggingface_hub import hf_hub_download, snapshot_download  # noqa: E402

ESRGAN_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth"
SD_BASE = "stable-diffusion-v1-5/stable-diffusion-v1-5"
SD_TILE = "lllyasviel/control_v11f1e_sd15_tile"


def fetch(url: str, dst: Path) -> None:
    if dst.exists() and dst.stat().st_size > 0:
        print(f"ok   {dst.relative_to(HERE)}")
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    print(f"get  {url}")
    tmp = dst.with_suffix(dst.suffix + ".part")
    urllib.request.urlretrieve(url, tmp)
    tmp.replace(dst)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-sd", action="store_true", help="skip the Stable Diffusion refiner weights")
    ap.add_argument("--ultrasharp", action="store_true", help="also download 4x-UltraSharp (non-commercial licence)")
    args = ap.parse_args()

    WEIGHTS.mkdir(parents=True, exist_ok=True)
    print("FASHN VTON 1.5 ...")
    hf_hub_download("fashn-ai/fashn-vton-1.5", "model.safetensors", local_dir=WEIGHTS)
    for name in ("yolox_l.onnx", "dw-ll_ucoco_384.onnx"):
        hf_hub_download("fashn-ai/DWPose", name, local_dir=WEIGHTS / "dwpose")

    print("Real-ESRGAN x4plus ...")
    fetch(ESRGAN_URL, WEIGHTS / "RealESRGAN_x4plus.pth")
    if args.ultrasharp:
        hf_hub_download("lokCX/4x-Ultrasharp", "4x-UltraSharp.pth", local_dir=WEIGHTS)

    if not args.no_sd:
        print("Stable Diffusion 1.5 (fp16) + ControlNet tile ...")
        snapshot_download(SD_BASE, allow_patterns=[
            "model_index.json", "scheduler/*", "tokenizer/*", "text_encoder/config.json", "unet/config.json",
            "vae/config.json", "feature_extractor/*",
            "text_encoder/model.fp16.safetensors", "unet/diffusion_pytorch_model.fp16.safetensors",
            "vae/diffusion_pytorch_model.fp16.safetensors",
        ])
        snapshot_download(SD_TILE, allow_patterns=["config.json", "diffusion_pytorch_model.bin"])
        print("IP-Adapter Plus SD 1.5 + image encoder (~2.6 GB) ...")
        snapshot_download("h94/IP-Adapter", allow_patterns=[
            "models/ip-adapter-plus_sd15.safetensors",
            "models/image_encoder/config.json", "models/image_encoder/model.safetensors",
        ])

    print("Human parser (first use) ...")
    try:
        from fashn_human_parser import FashnHumanParser  # noqa: F401  (downloads its weights lazily)
        FashnHumanParser(device="cpu")
    except Exception as exc:  # not fatal: the pipeline loads it again on first request
        print(f"skip parser warm-up: {exc}", file=sys.stderr)
    print("Done. Weights in", WEIGHTS)


if __name__ == "__main__":
    main()
