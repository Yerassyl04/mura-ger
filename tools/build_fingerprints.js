/*
 * MURA — «Тыңдап тану» индексін жасау (music/fingerprints.bin) және дәлдігін тексеру.
 *
 *   python tools/fetch_audio.py D:/mura-audio          # алдымен толық аудио (11 025 Гц WAV)
 *   node tools/build_fingerprints.js D:/mura-audio     # индекс
 *   node tools/build_fingerprints.js D:/mura-audio --test
 *       # әр жазбадан кездейсоқ 10 секунд: таза және «микрофоннан» (шу, жаңғырық, тар жолақ)
 *
 * Файл пішімі (gzip): [4 байт: JSON ұзындығы][JSON: version, ids, fps][offsets: Uint32 × (2^20 + 1)][entries: Uint32 × N]
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const FP = require("../js/fingerprint.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "music", "fingerprints.bin");
const VERSION = 1;

function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt = null;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === "data") {
      if (!fmt || fmt.bits !== 16 || fmt.ch !== 1 || fmt.sr !== FP.SR) throw new Error(`${file}: 11025 Гц моно 16 бит WAV керек`);
      const n = Math.floor(Math.min(size, b.length - off - 8) / 2);
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
      return x;
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`${file}: data бөлігі жоқ`);
}

function save(index, ids) {
  const head = Buffer.from(JSON.stringify({ version: VERSION, ids, fps: FP.FPS }));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  const raw = Buffer.concat([len, head, Buffer.from(index.offsets.buffer), Buffer.from(index.entries.buffer)]);
  fs.writeFileSync(OUT, zlib.gzipSync(raw, { level: 9 }));
}

// ---------------------------------------------------------------- «микрофон» әсерлері (тексеру үшін)
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

function degrade(x, snrDb) {
  const y = new Float32Array(x.length);
  // тар жолақ (≈ 200 Гц … 4 кГц): телефон динамигі мен микрофоны
  let lp = 0, hpIn = 0, hpOut = 0;
  const aLp = Math.exp((-2 * Math.PI * 4000) / FP.SR), aHp = Math.exp((-2 * Math.PI * 200) / FP.SR);
  for (let i = 0; i < x.length; i++) {
    lp = (1 - aLp) * x[i] + aLp * lp;
    hpOut = aHp * (hpOut + lp - hpIn); hpIn = lp;
    y[i] = hpOut;
  }
  // бөлме жаңғырығы: 3 кешіккен көшірме
  const z = Float32Array.from(y);
  [[0.023, 0.35], [0.047, 0.22], [0.089, 0.12]].forEach(([d, g]) => {
    const k = Math.round(d * FP.SR);
    for (let i = k; i < z.length; i++) z[i] += g * y[i - k];
  });
  // шу
  let p = 0;
  for (let i = 0; i < z.length; i++) p += z[i] * z[i];
  const sigma = Math.sqrt(p / z.length / 10 ** (snrDb / 10));
  for (let i = 0; i < z.length; i++) z[i] = 0.7 * z[i] + sigma * gauss();
  return z;
}

function main() {
  const dir = process.argv[2];
  if (!dir) { console.log("Қолданылуы: node tools/build_fingerprints.js <WAV қалтасы> [--test]"); process.exit(1); }
  const test = process.argv.includes("--test");
  const items = JSON.parse(fs.readFileSync(path.join(ROOT, "music", "music.json"), "utf8")).items.filter((i) => i.audio);
  const ids = [], tracks = [], audio = [];
  const t0 = Date.now();
  let total = 0, missing = 0;
  for (const it of items) {
    const file = path.join(dir, it.id + ".wav");
    if (!fs.existsSync(file)) { missing++; continue; }
    const x = readWav(file);
    ids.push(it.id);
    tracks.push(FP.landmarks(x));
    if (test) audio.push(x);
    total += x.length / FP.SR;
    if (ids.length % 50 === 0) console.log(`  ${ids.length} жазба…`);
  }
  // --test: әр 10-шы жазба индекске кірмейді — «жинақта жоқ күй» ретінде жалған табылуды тексеру үшін
  const held = (k) => test && k % 10 === 9;
  const index = FP.buildIndex(tracks.map((tr, k) => (held(k) ? { hashes: [], times: [] } : tr)));
  const perSec = index.entries.length / total;
  console.log(`${ids.length} жазба (${(total / 3600).toFixed(1)} сағат), хеш: ${index.entries.length} (${perSec.toFixed(0)}/с), ` +
    `${((Date.now() - t0) / 1000).toFixed(0)} с` + (missing ? `. WAV жоқ: ${missing}` : ""));

  if (!test) {
    save(index, ids);
    console.log(`Жазылды: ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1048576).toFixed(1)} МБ)`);
    return;
  }

  for (const [name, fn] of [["таза, 10 с", (x) => x], ["«микрофон», 10 с, шу 15 дБ", (x) => degrade(x, 15)],
    ["«микрофон», 10 с, шу 5 дБ", (x) => degrade(x, 5)], ["«микрофон», 5 с, шу 10 дБ", (x) => degrade(x, 10)]]) {
    const len = name.includes("5 с,") ? 5 : 10;
    let ok = 0, n = 0;
    const scores = [];
    const neg = [];
    for (let k = 0; k < ids.length; k++) {
      const x = audio[k];
      if (x.length < (len + 2) * FP.SR) continue;
      const st = Math.floor(rnd() * (x.length - (len + 1) * FP.SR)) + Math.floor(rnd() * 256); // кадрға сәйкес келмейтін ығысу
      const q = FP.queryLandmarks(fn(x.subarray(st, st + len * FP.SR)));
      const res = FP.match(index, q, 2);
      if (held(k)) { neg.push(res[0] ? res[0].score : 0); continue; }
      n++;
      if (res[0] && res[0].track === k) { ok++; scores.push(res[0].score); }
      else if (process.env.FP_DEBUG) console.log(`    қате: ${ids[k]} → ${res[0] ? ids[res[0].track] + " (" + res[0].score + ")" : "—"}`);
    }
    scores.sort((a, b) => a - b);
    neg.sort((a, b) => a - b);
    console.log(`${name.padEnd(30)} дұрыс: ${Math.round((100 * ok) / n)}% (${ok}/${n}), сәйкес хеш: медиана ${scores[scores.length >> 1] || 0}, ` +
      `10% ${scores[Math.floor(scores.length * 0.1)] || 0}; жинақта жоқ күй: max ${neg[neg.length - 1] || 0}, медиана ${neg[neg.length >> 1] || 0}`);
  }
}

main();
