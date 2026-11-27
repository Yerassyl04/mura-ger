"""
MURA — Қазақстан аймақтарының картасын жасау (assets/kz-regions.json).

Дереккөз: OpenStreetMap (Overpass API), © OpenStreetMap contributors, ODbL 1.0.
Облыстар мен республикалық маңызы бар қалалар (admin_level=4), атаулары қазақша (name:kk).

Іске қосу (тек Python 3.9+, қосымша пакет керек емес):
    python tools/build_map.py                  # OSM-нан жүктеп, картаны жасау
    python tools/build_map.py --cache osm.json # жүктелген деректі сақтау / қайта пайдалану

Нәтиже: assets/kz-regions.json — SVG жолдары, макроаймақтар бойынша топталған.
"""
import argparse
import json
import math
import os
import sys
import urllib.parse
import urllib.request

# Windows консолі (cp1251) қазақ әріптерін көрсете алмайды
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "kz-regions.json")

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
QUERY = """[out:json][timeout:300];
area["ISO3166-1"="KZ"][admin_level=2]->.kz;
rel(area.kz)["boundary"="administrative"]["admin_level"="4"];
out geom;"""

# ISO 3166-2 → макроаймақ (music/composers.json ішіндегі regions.id)
MACRO = {
    "KZ-27": "west", "KZ-23": "west", "KZ-47": "west", "KZ-15": "west",
    "KZ-39": "north", "KZ-59": "north", "KZ-11": "north", "KZ-71": "north", "KZ-55": "north",
    "KZ-35": "center", "KZ-62": "center",
    "KZ-63": "east", "KZ-10": "east",
    "KZ-43": "south", "KZ-61": "south", "KZ-79": "south", "KZ-31": "south",
    "KZ-19": "south", "KZ-33": "south", "KZ-75": "south",
}
CITIES = {"KZ-71", "KZ-75", "KZ-79"}

# Кейбір макроаймақ белгілері бір-біріне тым жақын: қолмен жылжыту (SVG координаттары)
LABEL_OVERRIDE = {"north": [563, 108], "center": [650, 252]}

W, PAD = 1000, 8
PROJ_K = math.cos(math.radians(48))  # Қазақстанның орташа ендігі


def download(cache):
    if cache and os.path.exists(cache):
        print("Кэштен оқылды:", cache)
        with open(cache, encoding="utf-8") as f:
            return json.load(f)
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    last = None
    for url in MIRRORS:
        try:
            print("Жүктелуде:", url)
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "mura-map-builder/1.0"})
            with urllib.request.urlopen(req, timeout=400) as r:
                data = json.loads(r.read().decode("utf-8"))
            if cache:
                with open(cache, "w", encoding="utf-8") as f:
                    json.dump(data, f)
            return data
        except Exception as e:  # келесі айнаны көру
            print("  қате:", e)
            last = e
    sys.exit(f"OSM деректері жүктелмеді: {last}")


def assemble(ways):
    """OSM қатынасының сызықтарын (way) тұйық сақиналарға жинау."""
    ways = [list(w) for w in ways if len(w) > 1]
    rings = []
    while ways:
        ring = ways.pop()
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[-2::-1]
                elif w[-1] == ring[0]:
                    ring = w[:-1] + ring
                elif w[0] == ring[0]:
                    ring = w[::-1][:-1] + ring
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def simplify(pts, tol):
    """Дуглас–Пекер."""
    if len(pts) < 4:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        ln = math.hypot(dx, dy)
        mx, idx = 0.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = math.hypot(px - ax, py - ay) if ln < 1e-9 else abs(dy * px - dx * py + bx * ay - by * ax) / ln
            if d > mx:
                mx, idx = d, i
        if mx > tol and idx > 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def area(r):
    return sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r))) / 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", help="OSM жауабын сақтайтын/оқитын файл")
    args = ap.parse_args()

    data = download(args.cache)
    feats = []
    for el in data["elements"]:
        t = el.get("tags", {})
        iso = t.get("ISO3166-2")
        if iso not in MACRO:
            print("  өткізілді:", iso, t.get("name"))
            continue
        groups = {"outer": [], "inner": []}
        for m in el.get("members", []):
            if m.get("type") == "way" and m.get("geometry") and m.get("role") in groups:
                groups[m["role"]].append([(p["lon"], p["lat"]) for p in m["geometry"]])
        rings = [(role, r) for role in groups for r in assemble(groups[role])]
        feats.append({
            "iso": iso,
            "name": t.get("name:kk") or t.get("name"),
            "rings": [(role, [(lon * PROJ_K, -lat) for lon, lat in r]) for role, r in rings],
        })

    missing = set(MACRO) - {f["iso"] for f in feats}
    if missing:
        print("ЕСКЕРТУ: табылмады:", ", ".join(sorted(missing)))

    xs = [x for f in feats for _, r in f["rings"] for x, _ in r]
    ys = [y for f in feats for _, r in f["rings"] for _, y in r]
    min_x, min_y = min(xs), min(ys)
    s = W / (max(xs) - min_x)
    h = round((max(ys) - min_y) * s)
    to_svg = lambda r: [((x - min_x) * s + PAD, (y - min_y) * s + PAD) for x, y in r]

    regions, acc = [], {}
    for f in sorted(feats, key=lambda f: f["iso"] in CITIES):  # қалалар үстінде салынады
        small = f["iso"] in CITIES
        tol = 0.35 if small else 1.2
        parts = []
        for role, r in f["rings"]:
            r = to_svg(r)
            a = abs(area(r))
            if not small and a < 20:
                continue  # ұсақ аралдар
            sr = simplify(r, tol)
            if len(sr) >= 4:
                parts.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in sr) + "Z")
            if role == "outer" and a >= 20:
                m = acc.setdefault(MACRO[f["iso"]], [0.0, 0.0, 0.0])
                cx = sum(p[0] for p in r) / len(r)
                cy = sum(p[1] for p in r) / len(r)
                m[0] += a; m[1] += cx * a; m[2] += cy * a
        regions.append({"id": f["iso"], "name": f["name"], "macro": MACRO[f["iso"]], "city": small, "d": "".join(parts)})

    centers = {k: [round(v[1] / v[0]), round(v[2] / v[0])] for k, v in acc.items()}
    centers.update(LABEL_OVERRIDE)
    out = {
        "source": "OpenStreetMap (Overpass API), © OpenStreetMap contributors, ODbL 1.0",
        "viewBox": f"0 0 {W + PAD * 2} {h + PAD * 2}",
        "centers": centers,
        "regions": regions,
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"Жазылды: {OUT} ({os.path.getsize(OUT) // 1024} КБ), аймақ: {len(regions)}, белгілер: {centers}")


if __name__ == "__main__":
    main()
