/*
 * MURA — «Ыңылдап ізде» дәлдігін тексеру.
 *
 *   node tools/eval_hum.js                 # синтетикалық сынақ
 *   node tools/eval_hum.js --cross         # бір күйдің әртүрлі орындаушылардағы нұсқалары
 *   node tools/eval_hum.js tools/hum-tests # өз жазбаларыңыз: <күй id>[_кез келген].wav
 *   --index ФАЙЛ                           # басқа әуен индексін тексеру (әдістерді салыстыру үшін)
 *
 * --cross: бір жазбаның 20 нотасы бойынша сол күйдің басқа орындаушыдағы жазбасы ізделеді
 * (өзі есепке алынбайды). Екі жазба мүлде бөлек болғандықтан, бұл нота алу сапасын әділ көрсетеді.
 *
 * Синтетикалық сынақ: күйдің нота тізбегінен кездейсоқ үзінді алынып, адамның қателері
 * қосылады (басқа тональдық, әшекей ноталарды өткізіп жіберу, жарты тонға қате айту).
 *   «ноталар»: тек салыстыру алгоритмі тексеріледі;
 *   «дыбыс»: үзінді синтезделген дауыспен (вибрато, шу) айтылып, YIN арқылы қайта танылады.
 * Ескерту: үзінді сол нота тізбегінен алынғандықтан, бұл нақты ыңылдаудан гөрі оңай.
 * Нақты дәлдікті өз жазбаларыңызбен тексеріңіз.
 *
 * Сәйкестік: дәл сол id немесе атауы бірдей күй (бір күйдің басқа орындаушыдағы нұсқасы).
 */
const fs = require("node:fs");
const path = require("node:path");
const Hum = require("../js/hum.js");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv.splice(i, 2)[1]; };
const flag = (name) => { const i = argv.indexOf(name); if (i >= 0) argv.splice(i, 1); return i >= 0; };
const INDEX = opt("--index") || path.join(ROOT, "assets", "kui-melody.json");
const CROSS = flag("--cross");
const mj = JSON.parse(fs.readFileSync(INDEX, "utf8"));
const index = Hum.decodeIndex(mj);
const midiOf = new Map(Object.entries(mj.items).map(([id, s]) => [id, [...s].map((c) => mj.alphabet.indexOf(c) + mj.midiBase)]));
console.log("Индекс:", path.relative(ROOT, INDEX), `(${index.length} күй)`);
const items = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "music", "music.json"), "utf8")).items.map((i) => [i.id, i]));
const tnorm = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^\p{L}\p{N}]/gu, "");
const sameKui = (a, b) => a === b || (items.has(a) && items.has(b) && tnorm(items.get(a).title) === tnorm(items.get(b).title));

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

function rank(id, results) {
  const i = results.findIndex((r) => sameKui(id, r.id));
  return i < 0 ? Infinity : i + 1;
}

function report(name, ranks) {
  const p = (k) => Math.round((100 * ranks.filter((r) => r <= k).length) / ranks.length);
  console.log(`${name.padEnd(28)} top-1 ${String(p(1)).padStart(3)}%   top-5 ${String(p(5)).padStart(3)}%   (${ranks.length} сынақ)`);
}

// Адамның ыңылдауына ұқсату: әшекейлерді тастап, кейде жарты тонға қателеседі
function humanize(notes) {
  const k = Math.floor(rnd() * 12) - 6;
  const out = [];
  for (const p of notes) {
    if (rnd() < 0.25) continue;
    let v = p + k;
    if (rnd() < 0.15) v += rnd() < 0.5 ? 1 : -1;
    if (out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

function synth(notes, sr) {
  // ер адам дауысы шамасындағы октава
  const mean = notes.reduce((s, x) => s + x, 0) / notes.length;
  const shift = 12 * Math.round((55 - mean) / 12);
  const parts = [];
  let phase = 0;
  for (const m of notes) {
    const dur = 0.22 + rnd() * 0.25;
    const len = Math.round(dur * sr);
    const buf = new Float32Array(len);
    const f0 = 440 * 2 ** ((m + shift - 69) / 12);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const glide = i < 0.03 * sr ? -0.3 * (1 - i / (0.03 * sr)) : 0; // нотаға сырғып кіру
      const f = f0 * 2 ** ((0.2 * Math.sin(2 * Math.PI * 5.5 * t) / 12) + glide / 12);
      phase += (2 * Math.PI * f) / sr;
      const env = Math.min(1, i / (0.02 * sr), (len - i) / (0.02 * sr));
      buf[i] = env * (0.6 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.1 * Math.sin(3 * phase)) + 0.02 * (rnd() * 2 - 1);
    }
    parts.push(buf);
  }
  const all = new Float32Array(parts.reduce((s, b) => s + b.length, 0));
  let o = 0;
  parts.forEach((b) => { all.set(b, o); o += b.length; });
  return all;
}

function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("WAV емес");
  let off = 12, fmt = null;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === "fmt ") fmt = { code: b.readUInt16LE(off + 8), ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === "data") {
      const bps = fmt.bits / 8, frames = Math.floor(Math.min(size, b.length - off - 8) / (bps * fmt.ch));
      const x = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < fmt.ch; c++) {
          const p = off + 8 + (i * fmt.ch + c) * bps;
          s += fmt.code === 3 ? b.readFloatLE(p) : fmt.bits === 16 ? b.readInt16LE(p) / 32768 : fmt.bits === 24 ? b.readIntLE(p, 3) / 8388608 : b.readInt32LE(p) / 2147483648;
        }
        x[i] = s / fmt.ch;
      }
      return { samples: x, sr: fmt.sr };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error("data бөлігі жоқ");
}

const dir = argv[0];
if (CROSS) {
  const groups = new Map();
  for (const r of index) {
    const t = tnorm((items.get(r.id) || {}).title);
    if (t) groups.set(t, [...(groups.get(t) || []), r.id]);
  }
  const multi = [...groups.values()].filter((g) => g.length >= 2);
  const ids = multi.flat().filter((id) => midiOf.get(id).length >= 40);
  const ranks = [];
  let chance = 0;
  const t0 = Date.now();
  for (const id of ids) {
    const all = midiOf.get(id);
    const others = index.filter((r) => r.id !== id);
    const g = groups.get(tnorm(items.get(id).title)).length - 1;
    for (let t = 0; t < 2; t++) {
      const st = Math.floor(rnd() * (all.length - 20));
      const res = Hum.search(others, all.slice(st, st + 20), 5);
      ranks.push(rank(id, res));
      chance += Math.min(1, (5 * g) / others.length);
    }
  }
  report(`Басқа нұсқасы, 20 нота`, ranks);
  console.log(`${multi.length} атау, ${ids.length} жазба. Кездейсоқ таңдаудың top-5 мәні ≈ ${Math.round((100 * chance) / ranks.length)}%. ` +
    `Уақыт: ${((Date.now() - t0) / 1000).toFixed(0)} с`);
} else if (dir) {
  const files = fs.readdirSync(dir).filter((f) => /\.wav$/i.test(f));
  if (!files.length) { console.log("WAV файлдар табылмады:", dir); process.exit(1); }
  const ranks = [];
  for (const f of files) {
    const id = f.replace(/\.wav$/i, "").split("_")[0];
    const { samples, sr } = readWav(path.join(dir, f));
    const notes = Hum.notesFromAudio(samples, sr);
    const res = notes.length >= Hum.MIN_QUERY_NOTES ? Hum.search(index, notes, 10) : [];
    const r = rank(id, res);
    ranks.push(r);
    const title = (items.get(id) || {}).title || "?";
    console.log(`${f}: «${title}», ${notes.length} нота → орны ${r === Infinity ? "10-нан тыс" : r}; ` +
      res.slice(0, 5).map((x) => `${(items.get(x.id) || {}).title} ${x.similarity}%`).join(", "));
  }
  report("Өз жазбаларыңыз", ranks);
} else {
  const pool = index.filter((r) => r.pc.length >= 60);
  const t0 = Date.now();
  for (const len of [10, 16, 24]) {
    const ranks = [];
    for (let t = 0; t < 150; t++) {
      const r = pick(pool);
      const all = midiOf.get(r.id);
      const st = Math.floor(rnd() * (all.length - len));
      const q = humanize(all.slice(st, st + len));
      ranks.push(q.length >= Hum.MIN_QUERY_NOTES ? rank(r.id, Hum.search(index, q, 5)) : Infinity);
    }
    report(`Ноталар, ${len} нотадан`, ranks);
  }
  const ranks = [];
  for (let t = 0; t < 60; t++) {
    const r = pick(pool);
    const all = midiOf.get(r.id);
    const st = Math.floor(rnd() * (all.length - 16));
    const sr = 44100;
    const notes = Hum.notesFromAudio(synth(humanize(all.slice(st, st + 16)), sr), sr);
    ranks.push(notes.length >= Hum.MIN_QUERY_NOTES ? rank(r.id, Hum.search(index, notes, 5)) : Infinity);
  }
  report("Дыбыс (синтез), 16 нота", ranks);
  const chance = Math.round((5 / index.length) * 100 * 10) / 10;
  console.log(`Кездейсоқ таңдаудың top-5 мәні ≈ ${chance}%. Уақыт: ${((Date.now() - t0) / 1000).toFixed(1)} с`);
}
