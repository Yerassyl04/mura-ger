/*
 * Altyn Qor «Күйлер» бөлімінен (https://altynqor.com/audios/57) күйлердің тізімін music/music.json-ға қосады.
 * Іске қосу: npm run import:altynqor
 *
 * - Аудио файлдар көшірілмейді: сайт оларды Altyn Qor серверінен ойнатады.
 * - Қолмен жазылған жазбалар (id-і "aq-" деп басталмайтындар) сақталады.
 *   Олардың "altynqorId" жолы толтырылса, аудио, орындаушы және жыл сол жазбадан алынады.
 * - Altyn Qor-да сипаттама жоқ, сондықтан импортталған жазбалардың description жолы бос.
 */
const fs = require("node:fs");
const path = require("node:path");

const LIST_URL = "https://altynqor.com/audios/57";
const FILE = path.join(__dirname, "..", "music", "music.json");
const SOURCE = "Altyn Qor: Қазақ телевизиясы мен радиосының алтын қоры";

const decode = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

// «Құрманғазының» → «Құрманғазы». Ілік септігінде тұрмаса, автор емес.
const GENITIVE = /(ның|нің|дың|дің|тың|тің)$/u;
const FULL_NAMES = {
  "Құрманғазы": "Құрманғазы Сағырбайұлы",
  "Тәттімбет": "Тәттімбет Қазанғапұлы",
  "Дәулеткерей": "Дәулеткерей Шығайұлы",
  "Дина": "Дина Нұрпейісова",
  "Ықылас": "Ықылас Дүкенұлы",
  "Абай": "Абай Құнанбайұлы",
  "Әлікей": "Әлікей Байсалұлы",
  "Халық": "Халық күйі"
};
function authorFrom(genitive) {
  const g = genitive.trim();
  if (g === "Халық") return FULL_NAMES[g]; // «Халық күйі «...»»
  if (!GENITIVE.test(g) || g.split(/\s+/).length > 2) return "";
  const name = g.replace(GENITIVE, "");
  return FULL_NAMES[name] || name;
}

function parseName(raw) {
  let name = decode(raw);
  let recorded = "";
  const y = /\s*\((\d{4})(?:\s*ж\.?|\s*жыл)?\)\s*$/u.exec(name);
  if (y) { recorded = y[1]; name = name.slice(0, y.index).trim(); }
  const dash = name.search(/\s[-–—]\s/u);
  const work = (dash >= 0 ? name.slice(0, dash) : name).trim();
  const performer = dash >= 0 ? name.slice(dash).replace(/^\s[-–—]\s/u, "").trim() : "";

  let author = "";
  let title = work;
  // JavaScript-тегі \b кирилл әріптерімен жұмыс істемейді, сондықтан бос орын/жол соңы тексеріледі
  const quoted = /«([^»]+)»(.*)$/u.exec(work);
  const genitive = /^(.+?)\s+күйі(?=\s|$)/u.exec(work);
  if (quoted) {
    title = (quoted[1] + " " + quoted[2].replace(/(^|\s)күйі(?=\s|$)/u, " ")).replace(/\s+/g, " ").trim();
    if (genitive && !genitive[1].includes("«")) author = authorFrom(genitive[1]);
  } else if (genitive) {
    author = authorFrom(genitive[1]);
  }
  return { title, author, performer, recorded };
}

async function fetchPage(page) {
  const res = await fetch(page > 1 ? `${LIST_URL}?page=${page}` : LIST_URL, { headers: { "User-Agent": "Mozilla/5.0 (MURA import)" } });
  if (!res.ok) throw new Error(`${page}-бет: ${res.status}`);
  return res.text();
}

async function main() {
  const found = [];
  const seen = new Set();
  for (let page = 1; page <= 50; page++) {
    const html = await fetchPage(page);
    const re = /name: '<a href="https:\/\/altynqor\.com\/audio\/(\d+)">([\s\S]*?)<\/a>'[\s\S]*?url: '([^']+)'/g;
    let m, added = 0;
    while ((m = re.exec(html))) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      found.push({ aqId: m[1], raw: m[2], audio: m[3] });
      added++;
    }
    if (!added) break;
  }
  console.log(`Altyn Qor: ${found.length} күй табылды.`);

  const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const manual = data.items.filter((it) => !String(it.id).startsWith("aq-"));
  const byAq = new Map(found.map((f) => [f.aqId, f]));

  // Қолмен жазылған жазбаларға Altyn Qor аудиосын тіркеу
  for (const it of manual) {
    const f = it.altynqorId && byAq.get(String(it.altynqorId));
    if (!f) continue;
    const p = parseName(f.raw);
    Object.assign(it, {
      audio: f.audio,
      performer: p.performer,
      recorded: p.recorded,
      source: SOURCE,
      sourceUrl: `https://altynqor.com/audio/${f.aqId}`
    });
  }
  const linked = new Set(manual.map((it) => String(it.altynqorId || "")));

  const imported = found
    .filter((f) => !linked.has(f.aqId))
    .map((f) => {
      const p = parseName(f.raw);
      return {
        id: `aq-${f.aqId}`,
        kind: "kui",
        title: p.title,
        author: p.author,
        authorYears: "",
        period: "",
        region: "",
        instrument: "",
        performer: p.performer,
        recorded: p.recorded,
        audio: f.audio,
        description: [],
        source: SOURCE,
        sourceUrl: `https://altynqor.com/audio/${f.aqId}`
      };
    });

  data.items = [...manual, ...imported];
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
  console.log(`music.json: қолмен жазылған ${manual.length}, импортталған ${imported.length}.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
