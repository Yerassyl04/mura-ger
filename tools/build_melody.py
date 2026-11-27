"""
MURA — «Әуендеп іздеу»: әр күйдің негізгі әуенін нота тізбегіне айналдыру (assets/kui-melody.json).

Әдіс:
  1. Spotify Basic Pitch (жеңіл модель, ~17 мың параметр) әр кадрдағы нота ықтималдығын береді
     («contour», жарты тонға 3 бин).
  2. Домбыраның тұрақты бұрдон ішегі әуенді басып кетпеуі үшін әр нотаның бүкіл жазбадағы
     медианасы алынып тасталады: тек өзгеретін дыбыс қалады.
  3. Витерби: кадрдан кадрға ең күшті және бір-біріне жақын нота жолы таңдалады.
  4. Жарты тонға дөңгелектеу, қысқа (60 мс-тен кем) ноталар алынып, қайталанған ноталар біріктіріледі.
Нәтиже әр күй үшін MIDI нота биіктіктерінің тізбегі. Іздеу браузерде (js/hum.js) жүреді.
Сапасын tools/eval_hum.js --cross көрсетеді.

Әр жазбаның басы (шамамен 2 минут) HTTP Range арқылы жүктеледі. Әдепкіде аудио уақытша файлға
жазылып, бірден өшіріледі; --audio-cache ҚАЛТА берілсе, 22 кГц моно WAV ретінде сақталып,
қайта жүктелмейді. Ол қалтаны git-ке қоспаңыз: аудио Altyn Qor-ға тиесілі.

Іске қосу (Basic Pitch Python 3.10-бен жұмыс істейді):
    py -3.10 -m pip install basic-pitch numpy soundfile
    py -3.10 tools/build_melody.py                           # жаңа жазбалар ғана (кэш: tools/.cache/melody.json)
    py -3.10 tools/build_melody.py --audio-cache D:/mura-audio
    py -3.10 tools/build_melody.py --refresh                 # бәрін қайта есептеу
"""
import argparse
import io
import tempfile
import json
import math
import os
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MUSIC = os.path.join(ROOT, "music", "music.json")
OUT = os.path.join(ROOT, "assets", "kui-melody.json")
CACHE = os.path.join(ROOT, "tools", ".cache", "melody.json")

VERSION = 2
SR = 22050                                    # талдау жиілігі (Basic Pitch-тің жиілігі)
DUR_SEC = 120.0
BYTES = {"mp3": 4_500_000, "wav": 22_000_000}
MIDI_LO, MIDI_HI = 45, 84                     # A2..C6
JUMP_COST = 0.08                              # Витерби: бір жарты тонға секіру құны
MIN_NOTE_SEC = 0.06
ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"
MIDI_BASE = 36                                # ALPHABET[0] = C2


def fetch(url):
    ext = url.rsplit(".", 1)[-1].lower()
    req = urllib.request.Request(url, headers={
        "User-Agent": "mura-melody/1.0",
        "Range": f"bytes=0-{BYTES.get(ext, 6_000_000) - 1}",
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read()
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def decode(data):
    x, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    return x.mean(axis=1), sr


def resample(x, sr):
    """FFT арқылы SR-ге ауыстыру (жиілігі жоғары бөлігі кесіледі)."""
    if sr == SR:
        return x
    n = int(round(len(x) * SR / sr))
    X = np.fft.rfft(x)
    return np.fft.irfft(X[: n // 2 + 1], n).astype(np.float32) * (n / len(x))


def load_audio(it, audio_cache):
    """Жазбаның басы, SR жиілікте, моно. audio_cache берілсе, сол жерде сақталады."""
    path = audio_cache and os.path.join(audio_cache, it["id"] + ".wav")
    if path and os.path.exists(path):
        x, _ = sf.read(path, dtype="float32")
        return x
    src = it["audio"] if it["audio"].startswith("http") else os.path.join(ROOT, "music", it["audio"])
    data = fetch(src) if src.startswith("http") else open(src, "rb").read()
    x, sr = decode(data)
    x = resample(x[: int(DUR_SEC * sr)], sr)
    if path:
        sf.write(path + ".tmp", x, SR, subtype="PCM_16", format="WAV")
        os.replace(path + ".tmp", path)
    return x


_bp_model = None


def basicpitch_salience(path):
    """Basic Pitch «contour» шығысы: кадр × нота (жарты тонға 3 бин), біздің MIDI ауқымына қиылған."""
    global _bp_model
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import Model, run_inference
    if _bp_model is None:
        _bp_model = Model(ICASSP_2022_MODEL_PATH)
    out = run_inference(path, _bp_model)
    c = np.asarray(out["contour"], dtype=np.float32)          # (кадр, 264), A0 = MIDI 21
    lo, hi = (MIDI_LO - 21) * 3, (MIDI_HI - 21) * 3 + 1
    midi = 21 + np.arange(lo, hi) / 3
    sal = c[:, lo:hi]
    hop = 256 / SR
    return sal, midi, sal.max(1), hop


def track(sal, midi, energy):
    # бұрдонды (үнемі естілетін нотаны) алып тастау
    w = np.maximum(0, sal - np.median(sal, axis=0, keepdims=True))
    peak = w.max(1)
    voiced = (peak > np.percentile(peak, 30)) & (energy > np.percentile(energy, 15))
    local = 1 - w / (peak[:, None] + 1e-9)
    st = np.abs(midi[:, None] - midi[None, :])
    trans = JUMP_COST * np.minimum(st, 24)
    cost = local[0].copy()
    back = np.zeros(local.shape, dtype=np.int16)
    for t in range(1, len(local)):
        tot = cost[:, None] + trans
        back[t] = tot.argmin(0)
        cost = tot[back[t], np.arange(len(midi))] + local[t]
    path = np.zeros(len(local), dtype=int)
    path[-1] = int(cost.argmin())
    for t in range(len(local) - 1, 0, -1):
        path[t - 1] = back[t, path[t]]
    pitch = midi[path].astype(np.float64)
    pitch[~voiced] = np.nan
    return pitch


def notes_from_track(pitch, hop_sec, min_note_sec):
    """js/hum.js ішіндегі notesFromTrack-пен бірдей логика."""
    p = pitch.copy()
    n = len(p)
    # медиана сүзгісі (5 кадр), дыбыссыз кадрлар ескерілмейді
    sm = np.full(n, np.nan)
    for i in range(n):
        if np.isnan(p[i]):
            continue
        v = p[max(0, i - 2): i + 3]
        sm[i] = np.median(v[~np.isnan(v)])
    ok = ~np.isnan(sm)
    if ok.sum() < 10:
        return []
    ang = 2 * np.pi * (sm[ok] - np.round(sm[ok]))
    offset = math.atan2(np.sin(ang).mean(), np.cos(ang).mean()) / (2 * np.pi)
    q = np.where(ok, np.round(np.nan_to_num(sm) - offset), -1).astype(int)
    min_len = max(1, int(round(min_note_sec / hop_sec)))
    notes = []
    i = 0
    while i < n:
        j = i
        while j < n and q[j] == q[i]:
            j += 1
        if q[i] >= 0 and j - i >= min_len:
            if notes and notes[-1][0] == q[i]:
                notes[-1][1] = j          # бірдей нота қайталанса, біріктіру
            else:
                notes.append([int(q[i]), j])
        i = j
    return [p for p, _ in notes]


def melody(it, audio_cache):
    x = load_audio(it, audio_cache)
    if len(x) < SR * 10:
        raise ValueError("жазба тым қысқа")
    path = audio_cache and os.path.join(audio_cache, it["id"] + ".wav")
    tmp = None
    if not path:  # Basic Pitch файл жолын қабылдайды: уақытша файл
        fd, tmp = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        sf.write(tmp, x, SR, subtype="PCM_16", format="WAV")
        path = tmp
    try:
        sal, midi, energy, hop = basicpitch_salience(path)
    finally:
        if tmp:
            os.remove(tmp)
    return notes_from_track(track(sal, midi, energy), hop, MIN_NOTE_SEC)


def encode(notes):
    return "".join(ALPHABET[min(63, max(0, p - MIDI_BASE))] for p in notes)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--only", help="тек осы id (тексеру үшін), үтірмен")
    ap.add_argument("--audio-cache", help="жүктелген аудионы сақтайтын қалта (git-тен тыс)")
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()
    if args.audio_cache:
        os.makedirs(args.audio_cache, exist_ok=True)

    items = [i for i in json.load(open(MUSIC, encoding="utf-8"))["items"] if i.get("audio")]
    if args.only:
        keep = set(args.only.split(","))
        items = [i for i in items if i["id"] in keep]
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    cache = {}
    if os.path.exists(CACHE):
        cache = json.load(open(CACHE, encoding="utf-8"))
    prefix = f"basicpitch-v{VERSION}|"
    cache = {k: v for k, v in cache.items() if k.startswith(prefix)}  # ескі әдістердің жазбалары
    key = lambda it: prefix + it["audio"]
    todo = [it for it in items if args.refresh or key(it) not in cache]  # --only-мен бірге: тек солар
    print(f"Барлығы {len(items)} жазба, есептелетіні {len(todo)}")

    def job(it):
        return melody(it, args.audio_cache)

    failed = []
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(job, it): it for it in todo}
        for n, fut in enumerate(as_completed(futs), 1):
            it = futs[fut]
            try:
                cache[key(it)] = encode(fut.result())
            except Exception as e:
                failed.append(it["id"])
                print(f"  қате {it['id']}: {e}")
            if n % 10 == 0 or n == len(todo):
                print(f"  {n}/{len(todo)}", flush=True)
                json.dump(cache, open(CACHE, "w", encoding="utf-8"))
    json.dump(cache, open(CACHE, "w", encoding="utf-8"))

    if args.only:
        for it in items:
            print(it["id"], len(cache.get(key(it), "")), cache.get(key(it), "")[:80])
        return

    out = {it["id"]: cache[key(it)] for it in items if cache.get(key(it))}
    lens = [len(v) for v in out.values()]
    json.dump({
        "method": "Basic Pitch contour + Витерби, жарты тонға дөңгелектелген ноталар",
        "version": VERSION,
        "alphabet": ALPHABET,
        "midiBase": MIDI_BASE,
        "generated": time.strftime("%Y-%m-%d"),
        "items": out,
    }, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"Жазылды: {args.out} ({os.path.getsize(args.out) // 1024} КБ): {len(out)} күй, "
          f"нота саны: орташа {np.mean(lens):.0f}, min {min(lens)}, max {max(lens)}")
    if failed:
        print("Есептелмеді:", ", ".join(failed))


if __name__ == "__main__":
    main()
