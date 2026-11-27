"""
MURA — «Тыңдап тану» үшін күйлердің толық аудиосын жүктеу (саусақ ізін жасауға керек).

Әр жазба толық жүктеліп, 11 025 Гц моно 16 биттік WAV ретінде ҚАЛТА-ға сақталады
(саусақ ізі осы жиілікте есептеледі). Бар файлдар қайта жүктелмейді.
Ол қалтаны git-ке қоспаңыз: аудио Altyn Qor-ға тиесілі.

Іске қосу (Python 3.9+):
    pip install -r requirements.txt   # .venv ішінде (README.md қараңыз)
    python tools/fetch_audio.py D:/mura-audio
    node tools/build_fingerprints.js D:/mura-audio
"""
import argparse
import io
import json
import os
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import soundfile as sf

import sys
# Windows консолі (cp1251) қазақ әріптерін көрсете алмайды
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MUSIC = os.path.join(ROOT, "music", "music.json")
SR = 11025


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "mura-fingerprint/1.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except Exception:
            if attempt == 3:
                raise
            time.sleep(3 * (attempt + 1))


def resample(x, sr):
    """FFT арқылы SR-ге ауыстыру (жиілігі жоғары бөлігі кесіледі)."""
    if sr == SR:
        return x
    n = int(round(len(x) * SR / sr))
    X = np.fft.rfft(x)
    return np.fft.irfft(X[: n // 2 + 1], n).astype(np.float32) * (n / len(x))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", help="WAV файлдар сақталатын қалта (git-тен тыс)")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    items = [i for i in json.load(open(MUSIC, encoding="utf-8"))["items"] if i.get("audio")]
    todo = [i for i in items if not os.path.exists(os.path.join(args.out, i["id"] + ".wav"))]
    print(f"Барлығы {len(items)} жазба, жүктелетіні {len(todo)}", flush=True)

    def job(it):
        src = it["audio"]
        data = fetch(src) if src.startswith("http") else open(os.path.join(ROOT, "music", src), "rb").read()
        x, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
        y = resample(x.mean(axis=1), sr)
        y /= max(1e-9, float(np.abs(y).max()))
        path = os.path.join(args.out, it["id"] + ".wav")
        sf.write(path + ".tmp", y, SR, subtype="PCM_16", format="WAV")
        os.replace(path + ".tmp", path)
        return len(y) / SR

    failed, total = [], 0.0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(job, it): it for it in todo}
        for n, fut in enumerate(as_completed(futs), 1):
            it = futs[fut]
            try:
                total += fut.result()
            except Exception as e:
                failed.append(it["id"])
                print(f"  қате {it['id']}: {e}", flush=True)
            if n % 10 == 0 or n == len(todo):
                print(f"  {n}/{len(todo)}, {total / 3600:.1f} сағат аудио", flush=True)
    if failed:
        print("Жүктелмеді:", ", ".join(failed))


if __name__ == "__main__":
    main()
