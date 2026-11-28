"""
Real-ESRGAN / ESRGAN x4 upscaler (RRDBNet) with tiling, no basicsr dependency.

Loads either
  * RealESRGAN_x4plus.pth  (new basicsr key names, "params_ema")       BSD-3
  * 4x-UltraSharp.pth      (old ESRGAN key names "model.N...")           CC BY-NC-SA 4.0
Tiles of 256 px with 16 px overlap keep VRAM low (< 1.5 GB in fp16).
"""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from torch import nn


class _RDB(nn.Module):
    def __init__(self, nf: int = 64, gc: int = 32):
        super().__init__()
        self.conv1 = nn.Conv2d(nf, gc, 3, 1, 1)
        self.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
        self.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1)
        self.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
        self.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(0.2, inplace=True)

    def forward(self, x):
        x1 = self.lrelu(self.conv1(x))
        x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
        x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
        x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
        return self.conv5(torch.cat((x, x1, x2, x3, x4), 1)) * 0.2 + x


class _RRDB(nn.Module):
    def __init__(self, nf: int = 64, gc: int = 32):
        super().__init__()
        self.rdb1, self.rdb2, self.rdb3 = _RDB(nf, gc), _RDB(nf, gc), _RDB(nf, gc)

    def forward(self, x):
        return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x


class RRDBNet(nn.Module):
    def __init__(self, nf: int = 64, nb: int = 23, gc: int = 32):
        super().__init__()
        self.conv_first = nn.Conv2d(3, nf, 3, 1, 1)
        self.body = nn.Sequential(*[_RRDB(nf, gc) for _ in range(nb)])
        self.conv_body = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_last = nn.Conv2d(nf, 3, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(0.2, inplace=True)

    def forward(self, x):
        feat = self.conv_first(x)
        feat = feat + self.conv_body(self.body(feat))
        feat = self.lrelu(self.conv_up1(F.interpolate(feat, scale_factor=2, mode="nearest")))
        feat = self.lrelu(self.conv_up2(F.interpolate(feat, scale_factor=2, mode="nearest")))
        return self.conv_last(self.lrelu(self.conv_hr(feat)))


def _convert_old_esrgan(sd: dict) -> dict:
    """Old ESRGAN names (model.0 / model.1.sub.N.RDB1.conv1.0 / model.3 ...) -> RRDBNet names."""
    out = {}
    top = {"model.0": "conv_first", "model.3": "conv_up1", "model.6": "conv_up2", "model.8": "conv_hr", "model.10": "conv_last"}
    for k, v in sd.items():
        m = re.match(r"model\.1\.sub\.(\d+)\.RDB(\d)\.conv(\d)\.0\.(weight|bias)$", k)
        if m:
            out[f"body.{m[1]}.rdb{m[2]}.conv{m[3]}.{m[4]}"] = v
            continue
        m = re.match(r"model\.1\.sub\.(\d+)\.(weight|bias)$", k)
        if m:  # the last item of the "sub" block is conv_body
            out[f"conv_body.{m[2]}"] = v
            continue
        m = re.match(r"(model\.\d+)\.(weight|bias)$", k)
        if m and m[1] in top:
            out[f"{top[m[1]]}.{m[2]}"] = v
    return out


class Upscaler:
    scale = 4

    def __init__(self, weights: Path, device: str = "cuda", tile: int = 256, overlap: int = 16):
        sd = torch.load(str(weights), map_location="cpu", weights_only=True)
        sd = sd.get("params_ema") or sd.get("params") or sd
        if any(k.startswith("model.") for k in sd):
            sd = _convert_old_esrgan(sd)
        nb = 1 + max(int(k.split(".")[1]) for k in sd if k.startswith("body."))
        self.net = RRDBNet(nb=nb)
        self.net.load_state_dict(sd, strict=True)
        self.device = device
        self.dtype = torch.float16 if device == "cuda" else torch.float32
        self.net.to(device=device, dtype=self.dtype).eval()
        self.tile, self.overlap = tile, overlap

    @torch.inference_mode()
    def __call__(self, img: Image.Image) -> Image.Image:
        x = torch.from_numpy(np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0).permute(2, 0, 1)[None]
        _, _, h, w = x.shape
        s, t, o = self.scale, self.tile, self.overlap
        out = torch.zeros(1, 3, h * s, w * s)
        for y0 in range(0, h, t):
            for x0 in range(0, w, t):
                # tile with overlap, upscaled, then only the inner part is written back
                ya, yb = max(0, y0 - o), min(h, y0 + t + o)
                xa, xb = max(0, x0 - o), min(w, x0 + t + o)
                patch = x[:, :, ya:yb, xa:xb].to(self.device, self.dtype)
                up = self.net(patch).float().clamp_(0, 1).cpu()
                iy0, ix0 = (y0 - ya) * s, (x0 - xa) * s
                th, tw = (min(h, y0 + t) - y0) * s, (min(w, x0 + t) - x0) * s
                out[:, :, y0 * s:y0 * s + th, x0 * s:x0 * s + tw] = up[:, :, iy0:iy0 + th, ix0:ix0 + tw]
        arr = (out[0].permute(1, 2, 0).numpy() * 255.0).round().astype(np.uint8)
        return Image.fromarray(arr)

    def unload(self) -> None:
        self.net.to("cpu")
        del self.net
