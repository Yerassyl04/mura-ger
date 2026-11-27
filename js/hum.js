/*
 * MURA — «Әуендеп іздеу»: ауызбен айтылған әуен бойынша күйді табу.
 *   1. Микрофоннан 5–15 секунд жазылады (record).
 *   2. YIN алгоритмі дыбыс биіктігін табады (pitchTrack), ноталарға бөлінеді (notesFromTrack).
 *   3. Әр күйдің нота тізбегімен (assets/kui-melody.json, tools/build_melody.py жасайды)
 *      жергілікті туралау (Smith–Waterman) арқылы салыстырылады (search).
 * Салыстыру нота класы бойынша: тональдыққа және октаваға тәуелсіз, ырғақ әзірге ескерілмейді.
 * Барлық есептеу браузерде жүреді, жазба серверге жіберілмейді.
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------- дыбыс биіктігі (YIN)
  function pitchTrack(x, sr) {
    const f = Math.max(1, Math.round(sr / 11025));
    const sr2 = sr / f;
    const n = Math.floor(x.length / f);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < f; k++) s += x[i * f + k];
      y[i] = s / f;
    }
    const W = Math.round(0.035 * sr2);
    const tauMin = Math.floor(sr2 / 1000), tauMax = Math.ceil(sr2 / 75);
    const hop = Math.round(0.01 * sr2);
    const d = new Float32Array(tauMax + 2);
    const midi = [], rms = [];
    for (let st = 0; st + W + tauMax + 1 < n; st += hop) {
      let e = 0;
      for (let j = 0; j < W; j++) e += y[st + j] * y[st + j];
      rms.push(Math.sqrt(e / W));
      let run = 0, tau = -1, best = Infinity, bestTau = -1;
      for (let t = 1; t <= tauMax + 1; t++) {
        let s = 0;
        for (let j = 0; j < W; j++) { const v = y[st + j] - y[st + j + t]; s += v * v; }
        run += s;
        d[t] = (s * t) / (run || 1);
      }
      for (let t = tauMin; t <= tauMax; t++) {
        if (d[t] < best) { best = d[t]; bestTau = t; }
        if (d[t] < 0.15) {
          while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
          tau = t;
          break;
        }
      }
      if (tau < 0 && best < 0.3) tau = bestTau;
      if (tau <= tauMin || tau >= tauMax) { midi.push(NaN); continue; }
      const a = d[tau - 1], b = d[tau], c = d[tau + 1];
      const den = a - 2 * b + c;
      const shift = den > 0 ? (0.5 * (a - c)) / den : 0;
      midi.push(69 + 12 * Math.log2(sr2 / (tau + shift) / 440));
    }
    const maxRms = Math.max(1e-9, ...rms);
    for (let i = 0; i < midi.length; i++) if (rms[i] < 0.08 * maxRms) midi[i] = NaN;
    return { midi, hop: hop / sr2 };
  }

  // ---------------------------------------------------------- ноталарға бөлу
  // tools/build_melody.py ішіндегі notes_from_track-пен бірдей логика
  function notesFromTrack(p, hopSec, minNoteSec) {
    const n = p.length;
    const sm = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(p[i])) continue;
      const v = p.slice(Math.max(0, i - 2), i + 3).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
      const h = v.length >> 1;
      sm[i] = v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
    }
    const ok = sm.filter((x) => !Number.isNaN(x));
    if (ok.length < 10) return [];
    let sn = 0, cs = 0;
    ok.forEach((x) => { const a = 2 * Math.PI * (x - Math.round(x)); sn += Math.sin(a); cs += Math.cos(a); });
    const offset = Math.atan2(sn / ok.length, cs / ok.length) / (2 * Math.PI);
    const q = sm.map((x) => (Number.isNaN(x) ? -1 : Math.round(x - offset)));
    const minLen = Math.max(1, Math.round(minNoteSec / hopSec));
    const notes = [];
    for (let i = 0; i < n; ) {
      let j = i;
      while (j < n && q[j] === q[i]) j++;
      if (q[i] >= 0 && j - i >= minLen && notes[notes.length - 1] !== q[i]) notes.push(q[i]);
      i = j;
    }
    return notes;
  }

  // ---------------------------------------------------------- салыстыру
  const MATCH = [2, 0.3, -0.5, -1.5, -1.5, -1.5, -1.5]; // нота класы айырмасы 0..6 жарты тон
  const SKIP_QUERY = 1.0, SKIP_REF = 0.6;

  function decodeIndex(json) {
    const A = json.alphabet, base = json.midiBase;
    return Object.entries(json.items).map(([id, s]) => {
      const pc = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) pc[i] = (A.indexOf(s[i]) + base) % 12;
      return { id, pc };
    });
  }

  // Жергілікті туралау: сұраудың нота тізбегі күйдің кез келген жерімен, 12 транспозицияның ең жақсысы
  function align(q, ref, row, prev) {
    const m = q.length, n = ref.length;
    let best = 0;
    for (let k = 0; k < 12; k++) {
      prev.fill(0, 0, n + 1);
      for (let i = 0; i < m; i++) {
        const qi = (q[i] + k) % 12;
        row[0] = 0;
        for (let j = 1; j <= n; j++) {
          let dd = qi - ref[j - 1]; if (dd < 0) dd = -dd; if (dd > 6) dd = 12 - dd;
          let h = prev[j - 1] + MATCH[dd];
          const up = prev[j] - SKIP_QUERY, left = row[j - 1] - SKIP_REF;
          if (up > h) h = up;
          if (left > h) h = left;
          if (h < 0) h = 0;
          row[j] = h;
          if (h > best) best = h;
        }
        const t = prev; prev = row; row = t;
      }
    }
    return best;
  }

  function search(index, notes, limit) {
    const q = notes.map((x) => ((x % 12) + 12) % 12);
    const maxN = Math.max(...index.map((r) => r.pc.length)) + 1;
    const row = new Float32Array(maxN), prev = new Float32Array(maxN);
    const top = MATCH[0] * q.length;
    return index
      .map((r) => ({ id: r.id, score: align(q, r.pc, row, prev) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit || 5)
      .map((r) => ({ id: r.id, similarity: Math.round((100 * r.score) / top) }));
  }

  // ---------------------------------------------------------- микрофон
  // record({ seconds, onLevel, onTick }) → { stop(), done: Promise<{ samples, sr }> }
  function record(opts) {
    const o = opts || {};
    let stopFn = () => {};
    const done = (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
      });
      const Ctx = root.AudioContext || root.webkitAudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const chunks = [];
      const t0 = Date.now();
      return new Promise((resolve) => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          proc.disconnect(); src.disconnect();
          stream.getTracks().forEach((t) => t.stop());
          const sr = ctx.sampleRate;
          ctx.close();
          const len = chunks.reduce((s, c) => s + c.length, 0);
          const samples = new Float32Array(len);
          let off = 0;
          chunks.forEach((c) => { samples.set(c, off); off += c.length; });
          resolve({ samples, sr });
        };
        stopFn = finish;
        proc.onaudioprocess = (ev) => {
          const d = ev.inputBuffer.getChannelData(0);
          chunks.push(new Float32Array(d));
          let e = 0;
          for (let i = 0; i < d.length; i++) e += d[i] * d[i];
          if (o.onLevel) o.onLevel(Math.min(1, Math.sqrt(e / d.length) * 6));
          const sec = (Date.now() - t0) / 1000;
          if (o.onTick) o.onTick(sec);
          if (sec >= (o.seconds || 12)) finish();
        };
        src.connect(proc);
        proc.connect(ctx.destination);
      });
    })();
    return { stop: () => stopFn(), done };
  }

  const MIN_QUERY_NOTES = 6;
  function notesFromAudio(samples, sr) {
    const t = pitchTrack(samples, sr);
    return notesFromTrack(t.midi, t.hop, 0.08);
  }

  const Hum = { pitchTrack, notesFromTrack, notesFromAudio, decodeIndex, search, record, MIN_QUERY_NOTES };
  if (typeof module !== "undefined" && module.exports) module.exports = Hum;
  else root.Hum = Hum;
})(typeof window !== "undefined" ? window : globalThis);
