/*
 * MURA — «Тыңдап тану»: аудионың саусақ ізі (Shazam / audfprint тәсілі, landmark hashing).
 *
 *   1. 11 025 Гц моно сигнал → спектрограмма (512 нүкте, қадамы 256 ≈ 23 мс).
 *   2. Шыңдар: логарифмдік қуаты көршілерінен (±10 бин, ±10 кадр) жоғары нүктелер; ±0,5 с терезеде
 *      ең күштілері DENSITY (шу әлсіз нүктелерде шың тудырады, сондықтан қуаты бойынша таңдаймыз).
 *   3. Әр шыңнан кейінгі FANOUT шыңмен жұп құралады: хеш = (f1, f2 − f1, t2 − t1), 20 бит.
 *   4. Іздеу: сұраудың хештері индекстен ізделіп, «жазбадағы уақыт − сұраудағы уақыт» айырмасы
 *      бойынша дауыс беріледі. Дәл сол жазба болса, көп хеш бір айырмаға жиналады.
 *
 * Бір файл үш жерде қолданылады: браузер (сұраудың хештері), tools/build_fingerprints.js (индекс)
 * және server/api.js (іздеу). Аудионың өзі серверге жіберілмейді, тек хештер.
 */
(function (root) {
  "use strict";

  const SR = 11025, N = 512, HOP = 256, BINS = N / 2;
  const F_LO = 4, F_HI = 240;            // ≈ 86 Гц … 5,2 кГц
  const NEIGH_F = 10, NEIGH_T = 10;      // шыңның көршілігі
  const DENSITY = 15;                    // секундына шың
  const FANOUT = 3, MAX_DT = 63, MAX_DF = 31;
  const FPS = SR / HOP;

  // ---------------------------------------------------------------- FFT (radix-2, N = 512)
  const bitrev = new Uint16Array(N);
  for (let i = 0, bits = Math.log2(N); i < N; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    bitrev[i] = r;
  }
  const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N); sinT[i] = -Math.sin((2 * Math.PI * i) / N); }
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

  function fftPower(frame, re, im, out) {
    for (let i = 0; i < N; i++) { re[bitrev[i]] = frame[i]; im[bitrev[i]] = 0; }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let k = 0; k < half; k++) {
          const c = cosT[k * step], si = sinT[k * step];
          const a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let k = 0; k < BINS; k++) out[k] = re[k] * re[k] + im[k] * im[k];
  }

  // ---------------------------------------------------------------- шыңдар
  function peaks(x) {
    const T = Math.max(0, Math.floor((x.length - N) / HOP) + 1);
    if (T < 2 * NEIGH_T + 1) return [];
    const S = new Float32Array(T * BINS);
    const frame = new Float64Array(N), re = new Float64Array(N), im = new Float64Array(N), pw = new Float64Array(BINS);
    for (let t = 0; t < T; t++) {
      const o = t * HOP;
      for (let i = 0; i < N; i++) frame[i] = x[o + i] * win[i];
      fftPower(frame, re, im, pw);
      for (let k = 0; k < BINS; k++) {
        S[t * BINS + k] = Math.log(pw[k] + 1e-10);
      }
    }
    // бөлінетін максимум сүзгісі: алдымен жиілік, сосын уақыт бойынша
    const MF = new Float32Array(T * BINS), M = new Float32Array(T * BINS);
    for (let t = 0; t < T; t++) {
      const b = t * BINS;
      for (let k = F_LO; k < F_HI; k++) {
        let m = -Infinity;
        for (let j = Math.max(0, k - NEIGH_F); j <= Math.min(BINS - 1, k + NEIGH_F); j++) if (S[b + j] > m) m = S[b + j];
        MF[b + k] = m;
      }
    }
    for (let k = F_LO; k < F_HI; k++) {
      for (let t = 0; t < T; t++) {
        let m = -Infinity;
        for (let j = Math.max(0, t - NEIGH_T); j <= Math.min(T - 1, t + NEIGH_T); j++) if (MF[j * BINS + k] > m) m = MF[j * BINS + k];
        M[t * BINS + k] = m;
      }
    }
    // жергілікті максимумдар; тығыздық: ±0,5 с терезеде ең күшті DENSITY шың қалады
    // (бекітілген блоктар емес, жылжымалы терезе: үзіндінің басы қай жерде болса да нәтиже бірдей)
    const cand = [];
    for (let t = 0; t < T; t++) {
      for (let k = F_LO; k < F_HI; k++) {
        const v = S[t * BINS + k];
        if (v === M[t * BINS + k]) cand.push([t, k, v]);
      }
    }
    const half = Math.round(FPS / 2);
    const out = [];
    let lo = 0, hi = 0;
    for (let i = 0; i < cand.length; i++) {
      const t = cand[i][0], v = cand[i][2];
      while (cand[lo][0] < t - half) lo++;
      while (hi < cand.length && cand[hi][0] <= t + half) hi++;
      let stronger = 0;
      for (let j = lo; j < hi && stronger < DENSITY; j++) if (cand[j][2] > v) stronger++;
      if (stronger < DENSITY) out.push(cand[i]);
    }
    out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return out;
  }

  // ---------------------------------------------------------------- хештер
  // Қайтарады: { hashes: Uint32Array, times: Uint32Array } (уақыт — кадр нөмірі)
  function landmarks(x) {
    const P = peaks(x);
    const hashes = [], times = [];
    for (let i = 0; i < P.length; i++) {
      const [t1, f1] = P[i];
      let n = 0;
      for (let j = i + 1; j < P.length && n < FANOUT; j++) {
        const [t2, f2] = P[j];
        const dt = t2 - t1;
        if (dt < 1) continue;
        if (dt > MAX_DT) break;
        const df = f2 - f1;
        if (df < -MAX_DF || df > MAX_DF) continue;
        hashes.push(((f1 & 255) << 12) | ((df + 32) << 6) | dt);
        times.push(t1);
        n++;
      }
    }
    return { hashes: Uint32Array.from(hashes), times: Uint32Array.from(times) };
  }

  // Сұрау үшін: бірнеше кадр ішіндегі ығысумен есептеп, біріктіру (audfprint --shifts).
  // Микрофон жазбасы индекстегі кадрлармен дәл сәйкес келмейді; ығысулар сәйкестікті көбейтеді.
  function queryLandmarks(x, shifts) {
    const n = shifts || 4;
    const seen = new Set(), hashes = [], times = [];
    for (let s = 0; s < n; s++) {
      const off = Math.round((s * HOP) / n);
      const r = landmarks(x.subarray(off));
      for (let i = 0; i < r.hashes.length; i++) {
        const key = r.hashes[i] * 65536 + r.times[i];
        if (seen.has(key)) continue;
        seen.add(key); hashes.push(r.hashes[i]); times.push(r.times[i]);
      }
    }
    return { hashes: Uint32Array.from(hashes), times: Uint32Array.from(times) };
  }

  // ---------------------------------------------------------------- индекс
  // Индекс: counts[hash] (әр хештің жазба саны) және entries (track · 65536 + кадр), хеш бойынша реттелген.
  const HASH_BITS = 20;

  function buildIndex(tracks) {
    // tracks: [{ hashes, times }] — реті трек нөмірімен бірдей
    const counts = new Uint32Array(1 << HASH_BITS);
    tracks.forEach((tr) => tr.hashes.forEach((h) => counts[h]++));
    const offsets = new Uint32Array((1 << HASH_BITS) + 1);
    for (let h = 0; h < 1 << HASH_BITS; h++) offsets[h + 1] = offsets[h] + counts[h];
    const entries = new Uint32Array(offsets[1 << HASH_BITS]);
    const fill = offsets.slice(0, -1);
    tracks.forEach((tr, id) => {
      for (let i = 0; i < tr.hashes.length; i++) entries[fill[tr.hashes[i]]++] = id * 65536 + Math.min(65535, tr.times[i]);
    });
    return { offsets, entries };
  }

  // Сұрау: { hashes, times } → [{ track, score, offsetSec }], ең көп сәйкестік басында
  function match(index, query, limit) {
    const { offsets, entries } = index;
    const votes = new Map();
    for (let i = 0; i < query.hashes.length; i++) {
      const h = query.hashes[i];
      if (h >= offsets.length - 1) continue;
      for (let e = offsets[h]; e < offsets[h + 1]; e++) {
        const track = Math.floor(entries[e] / 65536), t = entries[e] % 65536;
        const key = track * 200000 + (t - query.times[i] + 100000);
        votes.set(key, (votes.get(key) || 0) + 1);
      }
    }
    // Әр трек үшін ең жақсы уақыт айырмасы (көршілес ±1 кадрмен қоса)
    const best = new Map();
    for (const [key, c] of votes) {
      const track = Math.floor(key / 200000), d = key % 200000;
      const s = c + (votes.get(key - 1) || 0) + (votes.get(key + 1) || 0);
      const b = best.get(track);
      if (!b || s > b.score) best.set(track, { track, score: s, offsetSec: Math.max(0, (d - 100000) / FPS) });
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit || 5);
  }

  const FP = { SR, FPS, landmarks, queryLandmarks, buildIndex, match, HASH_BITS };
  if (typeof module !== "undefined" && module.exports) module.exports = FP;
  else root.FP = FP;
})(typeof window !== "undefined" ? window : globalThis);
