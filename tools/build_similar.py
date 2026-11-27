"""
MURA — «Ұқсас күйлер»: аудио бойынша ұқсас шығармаларды есептеу (music/similar.json).

Әр жазбаның тек басы (шамамен 1 минут) HTTP Range арқылы жүктеледі, аудио дискіге сақталмайды.
Әр жазбадан белгілер алынады:
  - тембр: MFCC (дыбыс бояуы, аспап, жазба сапасы);
  - лад: хрома, тональдыққа тәуелсіз (күйдің ішекті бұрау және саз құрылымы);
  - ырғақ: соқпа тығыздығы, екпін, темп (төкпе / шертпе айырмашылығы);
  - спектр: жарықтық, шу деңгейі.
Ұқсастық — белгілер векторларының косинус ұқсастығы, пайызбен.

Іске қосу (Python 3.9+):
    pip install -r requirements.txt   # .venv ішінде (README.md қараңыз)
    python tools/build_similar.py            # жаңа жазбалар ғана есептеледі (кэш: tools/.cache)
    python tools/build_similar.py --refresh  # бәрін қайта есептеу

Ескерту: аудио Altyn Qor-ға тиесілі. Белгілер ғана сақталады, аудио көшірмесі сақталмайды.
"""
import argparse
import io
import json
import math
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import soundfile as sf

# Windows консолі (cp1251) қазақ әріптерін көрсете алмайды
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MUSIC = os.path.join(ROOT, "music", "music.json")
OUT = os.path.join(ROOT, "music", "similar.json")
CACHE = os.path.join(ROOT, "tools", ".cache", "features.json")

FEATURE_VERSION = 1
TOP_K = 6
START_SEC, DUR_SEC = 5.0, 60.0     # талданатын бөлік: 5-секундтан бастап 60 секунд
BYTES = {"mp3": 2_000_000, "wav": 16_000_000}
FMIN, FMAX, N_MELS = 60.0, 8000.0, 40
GROUP_WEIGHTS = {"timbre": 1.0, "mode": 1.0, "rhythm": 1.0, "spectrum": 0.5}


# ---------------------------------------------------------------- жүктеу
def fetch(url):
    ext = url.rsplit(".", 1)[-1].lower()
    req = urllib.request.Request(url, headers={
        "User-Agent": "mura-similar/1.0",
        "Range": f"bytes=0-{BYTES.get(ext, 4_000_000) - 1}",
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def decode(data):
    x, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    return x.mean(axis=1), sr


# ---------------------------------------------------------------- белгілер
def hz_to_mel(f):
    return 2595.0 * np.log10(1.0 + f / 700.0)


def mel_to_hz(m):
    return 700.0 * (10 ** (m / 2595.0) - 1.0)


def mel_filters(sr, n_fft):
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    pts = mel_to_hz(np.linspace(hz_to_mel(FMIN), hz_to_mel(FMAX), N_MELS + 2))
    fb = np.zeros((N_MELS, len(freqs)), dtype=np.float32)
    for i in range(N_MELS):
        lo, c, hi = pts[i], pts[i + 1], pts[i + 2]
        up = (freqs - lo) / (c - lo)
        down = (hi - freqs) / (hi - c)
        fb[i] = np.maximum(0, np.minimum(up, down))
    return fb, freqs


def dct_matrix(n_in, n_out):
    k = np.arange(n_out)[:, None]
    n = np.arange(n_in)[None, :]
    return np.cos(np.pi / n_in * (n + 0.5) * k).astype(np.float32)


def features(x, sr):
    a, b = int(START_SEC * sr), int((START_SEC + DUR_SEC) * sr)
    seg = x[a:b] if len(x) > b * 0.6 else x[: int(DUR_SEC * sr)]
    if len(seg) < sr * 10:
        raise ValueError("жазба тым қысқа")
    seg = seg / (np.abs(seg).max() + 1e-9)

    n_fft = 1 << int(round(math.log2(0.046 * sr)))  # ~46 мс терезе, sr-ге тәуелсіз
    hop = n_fft // 4
    win = np.hanning(n_fft).astype(np.float32)
    n_frames = 1 + (len(seg) - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + hop * np.arange(n_frames)[:, None]
    spec = np.abs(np.fft.rfft(seg[idx] * win, axis=1)) ** 2  # (кадр, жиілік)

    fb, freqs = mel_filters(sr, n_fft)
    band = freqs <= FMAX
    mel = spec @ fb.T
    logmel = np.log(mel + 1e-6)

    # Дыбыссыз кадрларды алып тастау
    energy = logmel.mean(axis=1)
    keep = energy > np.percentile(energy, 10)
    lm, sp = logmel[keep], spec[keep][:, band]

    # тембр
    mfcc = lm @ dct_matrix(N_MELS, 20).T
    timbre = np.concatenate([mfcc[:, 1:].mean(0), mfcc[:, 1:].std(0)])

    # лад (хрома, тональдыққа тәуелсіз)
    f = freqs[band]
    ok = (f >= 60) & (f <= 4000)
    pc = (np.round(12 * np.log2(f[ok] / 440.0)) % 12).astype(int)
    chroma = np.zeros((len(sp), 12), dtype=np.float32)
    for k in range(12):
        chroma[:, k] = sp[:, ok][:, pc == k].sum(1)
    chroma /= chroma.sum(1, keepdims=True) + 1e-9
    cm = chroma.mean(0)
    mode = np.roll(cm, -int(cm.argmax()))

    # ырғақ
    raw_flux = np.maximum(0, np.diff(logmel, axis=0)).sum(1)
    attack = math.log(raw_flux.mean() + 1e-6)  # соқпалардың орташа күші
    flux = (raw_flux - raw_flux.mean()) / (raw_flux.std() + 1e-9)
    fps = sr / hop
    peaks = (flux[1:-1] > flux[:-2]) & (flux[1:-1] >= flux[2:]) & (flux[1:-1] > 1.0)
    onset_rate = peaks.sum() / (len(flux) / fps)
    ac = np.correlate(flux, flux, mode="full")[len(flux) - 1:]
    ac /= ac[0] + 1e-9
    lags = np.arange(len(ac))
    rng = (lags >= fps * 60 / 300) & (lags <= fps * 60 / 50)
    best = lags[rng][ac[rng].argmax()]
    tempo = 60 * fps / best
    rhythm = np.array([onset_rate, math.log2(tempo), ac[rng].max(), np.percentile(flux, 90), attack], dtype=np.float32)

    # спектр
    p = sp / (sp.sum(1, keepdims=True) + 1e-12)
    centroid = (p * f).sum(1)
    flat = np.exp(np.log(sp + 1e-12).mean(1)) / (sp.mean(1) + 1e-12)
    spectrum = np.array([np.log(centroid.mean()), centroid.std() / centroid.mean(), np.log(flat.mean() + 1e-9), np.log(flat.std() + 1e-9)], dtype=np.float32)

    return {
        "timbre": timbre.round(5).tolist(),
        "mode": mode.round(5).tolist(),
        "rhythm": rhythm.round(5).tolist(),
        "spectrum": spectrum.round(5).tolist(),
        "tempo": round(float(tempo), 1),
    }


# ---------------------------------------------------------------- негізгі
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="кэшті елемей, бәрін қайта есептеу")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()

    items = [i for i in json.load(open(MUSIC, encoding="utf-8"))["items"] if i.get("audio")]
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    cache = {}
    if os.path.exists(CACHE) and not args.refresh:
        cache = json.load(open(CACHE, encoding="utf-8"))
    key = lambda it: f"v{FEATURE_VERSION}|{it['audio']}"
    todo = [it for it in items if key(it) not in cache]
    print(f"Барлығы {len(items)} жазба, есептелетіні {len(todo)}")

    def job(it):
        url = it["audio"] if it["audio"].startswith("http") else os.path.join(ROOT, "music", it["audio"])
        data = fetch(url) if url.startswith("http") else open(url, "rb").read()
        x, sr = decode(data)
        return features(x, sr)

    failed = []
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(job, it): it for it in todo}
        for n, fut in enumerate(as_completed(futs), 1):
            it = futs[fut]
            try:
                cache[key(it)] = fut.result()
            except Exception as e:
                failed.append(it["id"])
                print(f"  қате {it['id']}: {e}")
            if n % 10 == 0 or n == len(todo):
                print(f"  {n}/{len(todo)}")
                json.dump(cache, open(CACHE, "w", encoding="utf-8"))
    json.dump(cache, open(CACHE, "w", encoding="utf-8"))

    ready = [it for it in items if key(it) in cache]
    if len(ready) < 2:
        sys.exit("Есептелген жазба жеткіліксіз")

    # Әр белгіні бүкіл жинақ бойынша стандарттау, топтарды теңестіру
    blocks = []
    for g, w in GROUP_WEIGHTS.items():
        m = np.array([cache[key(it)][g] for it in ready], dtype=np.float64)
        m = (m - m.mean(0)) / (m.std(0) + 1e-9)
        blocks.append(m * w / math.sqrt(m.shape[1]))
    v = np.concatenate(blocks, axis=1)
    v /= np.linalg.norm(v, axis=1, keepdims=True) + 1e-12
    sim = v @ v.T

    # Altyn Qor-да бір жазба екі сілтемемен кездеседі: оны «ұқсас» деп көрсетпейміз.
    # Сол күйдің басқа орындаушыдағы нұсқасы қалады — ол пайдалы ұсыныс.
    tnorm = lambda s: "".join(ch for ch in (s or "").lower() if ch.isalnum())

    def duplicate(a, b, s):
        if s >= 0.98:
            return True
        same_title = tnorm(a["title"]) == tnorm(b["title"])
        pa, pb = tnorm(a.get("performer")), tnorm(b.get("performer"))
        return same_title and s >= 0.9 and (not pa or not pb or pa[:6] == pb[:6])

    out = {}
    for i, it in enumerate(ready):
        order = np.argsort(-sim[i])
        picks = []
        for j in order:
            o = ready[j]
            if j == i or o["audio"] == it["audio"] or duplicate(it, o, float(sim[i, j])):
                continue
            picks.append([o["id"], int(round(max(0.0, float(sim[i, j])) * 100))])
            if len(picks) == TOP_K:
                break
        out[it["id"]] = picks

    tops = [p[0][1] for p in out.values() if p]
    json.dump({
        "method": "MFCC + хрома + ырғақ белгілері, косинус ұқсастығы",
        "featureVersion": FEATURE_VERSION,
        "generated": time.strftime("%Y-%m-%d"),
        "items": out,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"Жазылды: {OUT}: {len(out)} жазба. Ең ұқсас көршінің пайызы: орташа {np.mean(tops):.0f}%, "
          f"min {min(tops)}%, max {max(tops)}%")
    if failed:
        print("Есептелмеді:", ", ".join(failed))


if __name__ == "__main__":
    main()
