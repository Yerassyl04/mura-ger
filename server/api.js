/*
 * MURA — API.
 *   GET /api/health
 *   GET /api/sections
 *   GET /api/catalog                       — ұлттық киім коллекциясы толығымен
 *   GET /api/music?q=&kind=&author=&region=&from=&to=
 *                                           — ән-күй тізімі, іздеу және сүзгі; from/to — жазылған жылы
 *   GET /api/music/:id                      — бір шығарма және ұқсас күйлер (similar, similarity — пайыз)
 *   POST /api/identify  { h: [...], t: [...] }
 *                                           — «Тыңдап тану»: микрофон жазбасының саусақ ізі (хештер) бойынша
 *                                             күйді табу. Аудио жіберілмейді, тек хештер (js/fingerprint.js).
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const FP = require("../js/fingerprint.js");

// Автордың аймағы мен өмір жылдары: music/composers.json
const COMPOSERS_FILE = path.join(__dirname, "..", "music", "composers.json");
const COMP = JSON.parse(fs.readFileSync(COMPOSERS_FILE, "utf8"));
const REGIONS = COMP.regions;
const regionByTitle = new Map(REGIONS.map((r) => [r.title, r]));
const regionById = new Map(REGIONS.map((r) => [r.id, r]));
// «Ұқсас күйлер»: tools/build_similar.py жасайды. Файл жоқ болса, блок көрсетілмейді.
const SIMILAR_FILE = path.join(__dirname, "..", "music", "similar.json");
const SIMILAR = fs.existsSync(SIMILAR_FILE) ? JSON.parse(fs.readFileSync(SIMILAR_FILE, "utf8")).items || {} : {};

// «Тыңдап тану» индексі: tools/build_fingerprints.js жасайды. Файл жоқ болса, функция өшірулі.
const FP_FILE = path.join(__dirname, "..", "music", "fingerprints.bin");
function loadFingerprints() {
  if (!fs.existsSync(FP_FILE)) return null;
  const raw = zlib.gunzipSync(fs.readFileSync(FP_FILE));
  const len = raw.readUInt32LE(0);
  const head = JSON.parse(raw.toString("utf8", 4, 4 + len));
  let off = 4 + len;
  const nOff = (1 << FP.HASH_BITS) + 1;
  const copy = (n) => { const a = new Uint32Array(n); Buffer.from(a.buffer).set(raw.subarray(off, off + n * 4)); off += n * 4; return a; };
  const offsets = copy(nOff);
  const entries = copy(offsets[nOff - 1]);
  return { ids: head.ids, index: { offsets, entries } };
}
const FPI = loadFingerprints();
// Сенімді табылды деп санау шегі (tools/build_fingerprints.js --test нәтижесі бойынша)
const ID_MIN_SCORE = 20, ID_RATIO = 2;

// Уақыт сызығы: жазылған жылы бойынша
const TIMELINE = { min: 1930, max: 2010 };

const norm = (s) => String(s || "").toLocaleLowerCase("kk").normalize("NFC").trim();

function createApi(db) {
  const q = {
    sections: db.prepare("SELECT id, title, text, status, href FROM sections ORDER BY pos"),
    categories: db.prepare("SELECT id, title FROM categories ORDER BY pos"),
    types: db.prepare("SELECT id, name, category, description FROM types ORDER BY pos"),
    exhibits: db.prepare("SELECT type_id, data FROM exhibits ORDER BY type_id, pos"),
    meta: db.prepare("SELECT value FROM meta WHERE key = ?"),
    kinds: db.prepare("SELECT id, title FROM music_kinds ORDER BY pos"),
    music: db.prepare("SELECT * FROM music ORDER BY pos"),
    musicById: db.prepare("SELECT * FROM music WHERE id = ?")
  };

  const toMusic = (r) => {
    const c = COMP.composers[r.author] || {};
    const region = r.region || (regionById.get(c.region) || {}).title || "";
    const rec = /^\d{4}$/.test(r.recorded || "") ? Number(r.recorded) : null;
    return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    author: r.author,
    authorYears: r.author_years || (c.years ? c.years.join("–") : ""),
    period: r.period,
    region,
    regionId: (regionByTitle.get(region) || {}).id || "",
    regionGuessed: !r.region && !!region,
    rec,
    instrument: r.instrument,
    performer: r.performer,
    recorded: r.recorded,
    // Сыртқы сілтеме (мысалы, Altyn Qor) сол күйі беріледі, жергілікті файл music/ қалтасынан
    audio: !r.audio ? "" : /^https?:\/\//.test(r.audio) ? r.audio : "music/" + r.audio,
    description: JSON.parse(r.description || "[]"),
    source: r.source,
    sourceUrl: r.source_url
    };
  };

  const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, "kk"));

  const routes = {
    health: () => ({ ok: true }),

    sections: () => ({ sections: q.sections.all() }),

    catalog: () => {
      const byType = new Map();
      for (const r of q.exhibits.all()) {
        if (!byType.has(r.type_id)) byType.set(r.type_id, []);
        byType.get(r.type_id).push(JSON.parse(r.data));
      }
      return {
        source: JSON.parse(q.meta.get("catalog_source")?.value || "{}"),
        categories: q.categories.all(),
        types: q.types.all().map((t) => ({ ...t, exhibits: byType.get(t.id) || [] }))
      };
    },

    music: (params) => {
      const all = q.music.all().map(toMusic);
      const words = norm(params.get("q")).split(/\s+/).filter(Boolean);
      const kind = params.get("kind") || "";
      const author = params.get("author") || "";
      const region = params.get("region") || "";
      const from = Number(params.get("from")) || null;
      const to = Number(params.get("to")) || null;
      const timed = from !== null || to !== null;
      const lo = from ?? -Infinity, hi = to ?? Infinity;

      const passBase = (m) => {
        if (kind && m.kind !== kind) return false;
        if (author && m.author !== author) return false;
        if (!words.length) return true;
        const hay = norm([m.title, m.author, m.period, m.region, m.instrument, m.performer, m.recorded, ...m.description].join(" "));
        return words.every((w) => hay.includes(w));
      };
      const passTime = (m) => !timed || (m.rec !== null && m.rec >= lo && m.rec <= hi);
      const passRegion = (m) => !region || m.region === region;

      const base = all.filter(passBase);
      const items = base.filter((m) => passRegion(m) && passTime(m));

      // Карта: аймақ сүзгісінен басқа сүзгілер ескеріледі
      const regionCounts = Object.fromEntries(REGIONS.map((r) => [r.id, 0]));
      let noRegion = 0;
      base.filter(passTime).forEach((m) => (m.regionId ? regionCounts[m.regionId]++ : noRegion++));

      // Уақыт сызығы: онжылдықтар бойынша, уақыт сүзгісінен басқа сүзгілер ескеріледі
      const { min, max } = TIMELINE;
      const bins = [];
      for (let y = min; y < max; y += 10) bins.push({ from: y, count: 0 });
      let undated = 0;
      base.filter(passRegion).forEach((m) => {
        const b = m.rec !== null && bins[Math.floor((m.rec - min) / 10)];
        if (b) b.count++; else undated++;
      });
      return {
        total: all.length,
        items,
        facets: {
          kinds: q.kinds.all().map((k) => ({ ...k, count: all.filter((m) => m.kind === k.id).length })),
          authors: uniq(all.map((m) => m.author)),
          regions: REGIONS.map((r) => r.title)
        },
        regions: REGIONS.map((r) => ({ ...r, count: regionCounts[r.id] })),
        noRegion,
        timeline: { min, max, from, to, bins, undated }
      };
    },

    musicItem: (id) => {
      const r = q.musicById.get(id);
      if (!r) return null;
      const similar = (SIMILAR[id] || [])
        .map(([otherId, pct]) => {
          const o = q.musicById.get(otherId);
          return o ? { ...toMusic(o), similarity: pct } : null;
        })
        .filter(Boolean);
      return { item: toMusic(r), kinds: q.kinds.all(), similar };
    },

    identify: (body) => {
      if (!FPI) return { status: 503, body: { error: "«Тыңдап тану» индексі жоқ" } };
      const h = body && body.h, t = body && body.t;
      const ok = (a) => Array.isArray(a) && a.length <= 20000 && a.every((v) => Number.isInteger(v) && v >= 0 && v < 1 << 24);
      if (!ok(h) || !ok(t) || h.length !== t.length) return { status: 400, body: { error: "Қате сұрау" } };
      const res = FP.match(FPI.index, { hashes: h, times: t }, 8);
      const tnorm = (s) => norm(s).replace(/\(.*?\)/g, "").replace(/[^\p{L}\p{N}]/gu, "");
      const results = res
        .map((r) => {
          const row = q.musicById.get(FPI.ids[r.track]);
          return row ? { ...toMusic(row), score: r.score, offsetSec: Math.round(r.offsetSec) } : null;
        })
        .filter(Boolean);
      // Altyn Qor-да бір жазба екі рет кездеседі: атауы бірдей көшірмелер сенімділікті төмендетпеуі керек
      const top = results[0];
      const rival = top && results.find((m) => tnorm(m.title) !== tnorm(top.title));
      const confident = !!top && top.score >= ID_MIN_SCORE && (!rival || top.score >= ID_RATIO * rival.score);
      return { status: 200, body: { confident, results: results.slice(0, 5), queryHashes: h.length } };
    }
  };

  // null қайтарса, сұрау API-ге жатпайды
  return function handle(url, method, body) {
    if (url.pathname === "/api/identify") {
      return method === "POST" ? routes.identify(body) : { status: 405, body: { error: "POST керек" } };
    }
    const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[0] === "health" && parts.length === 1) return { status: 200, body: routes.health() };
    if (parts[0] === "sections" && parts.length === 1) return { status: 200, body: routes.sections() };
    if (parts[0] === "catalog" && parts.length === 1) return { status: 200, body: routes.catalog() };
    if (parts[0] === "music" && parts.length === 1) return { status: 200, body: routes.music(url.searchParams) };
    if (parts[0] === "music" && parts.length === 2) {
      const body = routes.musicItem(parts[1]);
      return body ? { status: 200, body } : { status: 404, body: { error: "Шығарма табылмады" } };
    }
    return { status: 404, body: { error: "Мұндай API жоқ" } };
  };
}

module.exports = { createApi };
