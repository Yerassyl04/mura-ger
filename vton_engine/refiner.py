"""
Diffusion refiner: Stable Diffusion 1.5 + ControlNet Tile, masked img2img (inpaint pipeline).

Two uses, one set of weights (~2.7 GB fp16, enable_model_cpu_offload -> peak VRAM ~3 GB):
  * refine     — low strength (0.22) inside the garment mask after upscaling: redraws thread,
                 velvet and fur texture without changing the ornament (Tile ControlNet keeps
                 the structure of the input).
  * harmonize  — medium strength (~0.45) on a thin band around a placed headwear/footwear item:
                 contact shadows, hair over the brim, light. The item itself is pasted back
                 afterwards, so its museum pixels stay exact.
The image is processed at most 1024 px on the long side inside the masked box (crop -> diffuse ->
paste back), so memory does not grow with the photo size.
"""
from __future__ import annotations

import gc
import os
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(HERE / "weights" / "hf"))

SD_BASE = "stable-diffusion-v1-5/stable-diffusion-v1-5"
SD_TILE = "lllyasviel/control_v11f1e_sd15_tile"
PROMPT = ("high quality photo, sharp focus, detailed fabric texture, fine embroidery threads, "
          "velvet, natural light, realistic shadows")
NEGATIVE = "blurry, lowres, deformed, extra fingers, watermark, text, oversaturated, cartoon"


class Refiner:
    def __init__(self):
        from diffusers import ControlNetModel, StableDiffusionControlNetInpaintPipeline

        # the Tile ControlNet repo has only diffusion_pytorch_model.bin (fp32); it is cast to fp16 here
        controlnet = ControlNetModel.from_pretrained(SD_TILE, torch_dtype=torch.float16)
        self.pipe = StableDiffusionControlNetInpaintPipeline.from_pretrained(
            SD_BASE, controlnet=controlnet, torch_dtype=torch.float16, variant="fp16",
            safety_checker=None, requires_safety_checker=False,
        )
        self.pipe.enable_model_cpu_offload()
        self.pipe.vae.enable_tiling()  # (pipe.enable_vae_tiling was removed in newer diffusers)
        self.pipe.set_progress_bar_config(disable=True)

    @torch.inference_mode()
    def run(self, image: Image.Image, mask: Image.Image, strength: float, steps: int = 30,
            seed: int = 42, max_side: int = 1024, control: float = 1.0, prompt: str = PROMPT) -> Image.Image:
        """Masked img2img inside the bounding box of `mask`; returns the full image."""
        box = mask.point(lambda v: 255 if v > 8 else 0).getbbox()
        if not box:
            return image
        w, h = image.size
        pad = int(0.06 * max(box[2] - box[0], box[3] - box[1]))
        x0, y0 = max(0, box[0] - pad), max(0, box[1] - pad)
        x1, y1 = min(w, box[2] + pad), min(h, box[3] + pad)
        crop, mcrop = image.crop((x0, y0, x1, y1)), mask.crop((x0, y0, x1, y1))

        # SD 1.5 works on multiples of 8; keep the long side <= max_side
        cw, ch = crop.size
        k = min(1.0, max_side / max(cw, ch))
        tw, th = max(64, int(cw * k) // 8 * 8), max(64, int(ch * k) // 8 * 8)
        src = crop.resize((tw, th), Image.LANCZOS)
        m = mcrop.resize((tw, th), Image.LANCZOS)
        g = torch.Generator("cpu").manual_seed(seed)
        out = self.pipe(
            prompt=prompt, negative_prompt=NEGATIVE, image=src, mask_image=m, control_image=src,
            strength=strength, num_inference_steps=steps, guidance_scale=5.0,
            controlnet_conditioning_scale=control, generator=g, width=tw, height=th,
        ).images[0]
        out = out.resize((cw, ch), Image.LANCZOS)
        # Only the masked part changes (soft edge), everything else keeps the input pixels
        soft = mcrop.filter(ImageFilter.GaussianBlur(3))
        merged = Image.composite(out, crop, soft)
        result = image.copy()
        result.paste(merged, (x0, y0))
        return result

    def unload(self) -> None:
        del self.pipe
        gc.collect()
        torch.cuda.empty_cache()


def band(mask: Image.Image, inner: int, outer: int) -> Image.Image:
    """Ring around the opaque part of `mask`: `outer` px outside and `inner` px inside its edge."""
    import cv2

    a = (np.asarray(mask.convert("L")) > 127).astype(np.uint8)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    grown = cv2.dilate(a, k, iterations=max(1, outer))
    shrunk = cv2.erode(a, k, iterations=max(1, inner))
    return Image.fromarray(((grown > 0) & ~(shrunk > 0)).astype(np.uint8) * 255)
