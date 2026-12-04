"""
EXPERIMENTAL — LoRA fine-tuning of FASHN VTON 1.5 for Kazakh garments + new categories
(headwear, footwear). Not used by server.py yet. NOT RUN: it needs a real paired dataset.

Why real pairs: FASHN's garment category is a learned embedding (tryon_mmdit.py, n_classes=3).
To teach "headwear"/"footwear" (and to keep ою-өрнек exact) the model must see the SAME museum
item on a person. Pictures inpainted by SDXL show some other hat, and training on them teaches
the model to ignore the garment input. Collect pairs instead (ethno photo shoots, ensembles,
Наурыз events — with the people's consent):

  vton_engine/dataset/<sample>/
      before.jpg    the person WITHOUT the item (same pose, same place)
      garment.png   the item alone (flat-lay cutout, e.g. from catalog/cutouts)
      after.jpg     the same person WEARING the item
      meta.json     {"category": "headwear"}   one of tops|bottoms|one-pieces|headwear|footwear

  python vton_engine/train_lora.py --data vton_engine/dataset --steps 3000
  -> vton_engine/weights/lora_kazakh/  (adapter + new category embeddings)

Memory: batch 1, gradient accumulation 8, gradient checkpointing on every MMDiT block,
AdamW8bit (bitsandbytes), bf16 on RTX 30xx/40xx (fits 8 GB), fp16 + GradScaler on T4
(Google Colab / Kaggle free tier, 16 GB).
Loss: rectified-flow velocity MSE + L1 and LPIPS on the predicted image, weighted up where the
target has high-frequency detail (embroidery, fur, pendants, boot texture).
Extra packages: pip install peft bitsandbytes lpips
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

HERE = Path(__file__).resolve().parent
WEIGHTS = HERE / "weights"
os.environ.setdefault("HF_HOME", str(WEIGHTS / "hf"))

NEW_LABELS = {"tops": 1, "bottoms": 2, "one-pieces": 3, "headwear": 4, "footwear": 5}
# which body area the clothing-agnostic step treats as "garment" for the new classes
COVERAGE_FALLBACK = {"headwear": "tops", "footwear": "bottoms"}


def load_pipeline(device: str):
    from fashn_vton import TryOnPipeline

    return TryOnPipeline(weights_dir=str(WEIGHTS), device=device)


def extend_categories(model, n_new: int = 5) -> None:
    """nn.Embedding(3+1, H) -> nn.Embedding(5+1, H); new rows start from the closest old classes."""
    old = model.y_embedder
    new = torch.nn.Embedding(n_new + 1, old.embedding_dim).to(old.weight.device, old.weight.dtype)
    with torch.no_grad():
        new.weight[: old.num_embeddings] = old.weight
        new.weight[4] = old.weight[1]                                # headwear <- tops
        new.weight[5] = (old.weight[2] + old.weight[3]) / 2          # footwear <- bottoms/one-pieces
    model.y_embedder = new


def add_gradient_checkpointing(model) -> None:
    from torch.utils.checkpoint import checkpoint

    for name in ("double_blocks", "single_blocks"):
        for block in getattr(model, name, []):
            fwd = block.forward

            def wrapped(*a, _fwd=fwd, **k):
                return checkpoint(_fwd, *a, use_reentrant=False, **k)

            block.forward = wrapped


def add_lora(model, r: int = 16, alpha: int = 16):
    from peft import LoraConfig, inject_adapter_in_model

    targets = sorted({n.split(".")[-1] for n, m in model.named_modules()
                      if isinstance(m, torch.nn.Linear) and any(k in n for k in ("qkv", "proj", "linear1", "linear2"))
                      and ("blocks" in n)})
    cfg = LoraConfig(r=r, lora_alpha=alpha, lora_dropout=0.0, target_modules=targets)
    model = inject_adapter_in_model(cfg, model)
    for n, p in model.named_parameters():
        p.requires_grad = ("lora_" in n) or n.startswith("y_embedder")
    return model


def encode(pipe, before: Image.Image, garment: Image.Image, after: Image.Image, category: str):
    """Same preprocessing as TryOnPipeline.__call__ (segmentation_free, flat-lay garment)."""
    from fashn_human_parser import CATEGORY_TO_BODY_COVERAGE
    from fashn_vton.dwpose import draw_pose
    from fashn_vton.preprocessing import (BODY_COVERAGE_TO_FASHN_LABELS, FASHN_LABELS_TO_IDS,
                                          create_clothing_agnostic_image, create_garment_image)
    from fashn_vton.utils import get_dummy_dw_keypoints, normalize_uint8_to_neg1_1, numpy_to_torch

    before = pipe.pre_resize(before.convert("RGB"), allow_upsampling=False)
    after = after.convert("RGB").resize(before.size, Image.LANCZOS)
    garment = pipe.pre_resize(garment.convert("RGB"), allow_upsampling=False)
    b, g, a = np.array(before), np.array(garment), np.array(after)
    pose = pipe.pose_model(b[..., ::-1])
    pose_img = draw_pose(pose, b.shape[0], b.shape[1], grayscale=True)
    gpose_img = draw_pose(get_dummy_dw_keypoints(), g.shape[0], g.shape[1], grayscale=True)
    cov = CATEGORY_TO_BODY_COVERAGE.get(COVERAGE_FALLBACK.get(category, category))
    ids = [FASHN_LABELS_TO_IDS[x] for x in BODY_COVERAGE_TO_FASHN_LABELS.get(cov)]
    ca = create_clothing_agnostic_image(img_np=b.copy(), seg_pred=pipe.hp_model.predict(b), labels_to_segment_indices=ids,
                                        body_coverage=cov, disable_masking=True, logger=pipe.logger)
    gi = create_garment_image(img_np=g, seg_pred=pipe.hp_model.predict(g), labels_to_segment_indices=ids, disable_masking=True)
    rp = pipe.resize_pad_fn

    def t(x, nearest=False):
        x = rp(x, interpolation=cv2.INTER_NEAREST_EXACT) if nearest else rp(x)
        return normalize_uint8_to_neg1_1(numpy_to_torch(x).unsqueeze(0))

    return {
        "ca_images": t(ca), "garment_images": t(gi), "person_poses": t(pose_img, True),
        "garment_poses": t(gpose_img, True), "target": t(a),
        "garment_categories": torch.tensor([NEW_LABELS[category]]),
    }


def detail_weight(x: torch.Tensor) -> torch.Tensor:
    """Per-pixel weight 1..4: Laplacian magnitude of the target (embroidery, fur, metal)."""
    gray = x.mean(1, keepdim=True)
    lap = F.conv2d(gray, torch.tensor([[[[0, 1, 0], [1, -4, 1], [0, 1, 0]]]], dtype=x.dtype, device=x.device), padding=1).abs()
    lap = F.avg_pool2d(lap, 5, 1, 2)
    return 1 + 3 * (lap / (lap.amax(dim=(2, 3), keepdim=True) + 1e-6))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(HERE / "dataset"))
    ap.add_argument("--out", default=str(WEIGHTS / "lora_kazakh"))
    ap.add_argument("--steps", type=int, default=3000)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--accum", type=int, default=8)
    ap.add_argument("--lpips", type=float, default=0.2)
    ap.add_argument("--l1", type=float, default=0.5)
    args = ap.parse_args()

    samples = [d for d in Path(args.data).glob("*") if (d / "after.jpg").exists() and (d / "before.jpg").exists()]
    if len(samples) < 20:
        raise SystemExit(f"Need real paired samples in {args.data} (found {len(samples)}). See the docstring.")

    device = "cuda"
    bf16 = torch.cuda.is_bf16_supported()
    dtype = torch.bfloat16 if bf16 else torch.float16
    pipe = load_pipeline(device)
    print("encoding", len(samples), "samples ...")
    data = []
    for d in samples:
        meta = json.loads((d / "meta.json").read_text("utf-8"))
        data.append(encode(pipe, Image.open(d / "before.jpg"), Image.open(d / "garment.png"), Image.open(d / "after.jpg"), meta["category"]))
    model = pipe.tryon_model.float() if not bf16 else pipe.tryon_model
    del pipe.hp_model, pipe.pose_model
    torch.cuda.empty_cache()

    extend_categories(model)
    model = add_lora(model)
    add_gradient_checkpointing(model)
    model.train()
    params = [p for p in model.parameters() if p.requires_grad]
    try:
        import bitsandbytes as bnb
        opt = bnb.optim.AdamW8bit(params, lr=args.lr, weight_decay=0.0)
    except Exception:
        opt = torch.optim.AdamW(params, lr=args.lr, weight_decay=0.0)
    scaler = torch.cuda.amp.GradScaler(enabled=not bf16)
    lp = None
    if args.lpips > 0:
        import lpips
        lp = lpips.LPIPS(net="vgg").to(device).eval().requires_grad_(False)

    print(f"trainable params: {sum(p.numel() for p in params) / 1e6:.2f} M, dtype {dtype}")
    for step in range(1, args.steps * args.accum + 1):
        s = random.choice(data)
        x0 = s["target"].to(device)
        noise = torch.randn_like(x0)
        t = torch.sigmoid(torch.randn(1, device=device))          # logit-normal timesteps
        xt = (1 - t.view(-1, 1, 1, 1)) * noise + t.view(-1, 1, 1, 1) * x0
        kw = {k: v.to(device) for k, v in s.items() if k not in ("target", "garment_categories")}
        with torch.autocast("cuda", dtype=dtype):
            v = model(xt, t, garment_categories=s["garment_categories"].to(device), **kw)["x"]  # velocity
        w = detail_weight(x0)
        loss = (w * (v.float() - (x0 - noise)) ** 2).mean()
        x0_pred = xt + (1 - t.view(-1, 1, 1, 1)) * v.float()       # predicted clean image
        loss = loss + args.l1 * (w * (x0_pred - x0).abs()).mean()
        if lp is not None:
            loss = loss + args.lpips * lp(x0_pred.clamp(-1, 1), x0).mean()
        scaler.scale(loss / args.accum).backward()
        if step % args.accum == 0:
            scaler.step(opt)
            scaler.update()
            opt.zero_grad(set_to_none=True)
            if (step // args.accum) % 50 == 0:
                print(f"step {step // args.accum}/{args.steps} loss {loss.item():.4f}", flush=True)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    trained = {n: p.detach().cpu() for n, p in model.named_parameters() if p.requires_grad}
    torch.save(trained, out / "lora_and_categories.pth")
    (out / "labels.json").write_text(json.dumps(NEW_LABELS), "utf-8")
    print("saved", out)


if __name__ == "__main__":
    main()
