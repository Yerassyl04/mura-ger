/*
 * MURA — ЖИ арқылы виртуалды киіп көру: vton_engine (FastAPI, 8001 порт) делдалы.
 *
 * vton_engine — осы репозиторийдегі өз движок (vton_engine/server.py): FASHN VTON 1.5 + Real-ESRGAN
 * + SD 1.5 ControlNet Tile, бас киім мен аяқ киім үшін дәл орналастыру. Нәтиже 1728–2400 px.
 * Браузер движокты тікелей көрмейді: барлық сұраныс осы жерден өтеді.
 *
 *   GET  /api/tryon/health            — { enabled, ready, categories }
 *   POST /api/tryon                   — { person: dataURL, exhibitId, photoKey? } → { id }
 *   GET  /api/tryon/jobs/:id          — { status: queued|processing|completed|failed, seconds? }
 *   GET  /api/tryon/jobs/:id/result   — дайын сурет (JPEG)
 *
 * Генерация 1–3 минут созылады, сондықтан сервер тапсырманы фонда орындайды, браузер күйін сұрап тұрады.
 * Киім суретін браузер жібермейді: сервер оны экспонат id бойынша catalog/cutouts/ ішінен алады.
 *
 * Баптау (.env):
 *   MURA_VTON_URL — движоктың мекенжайы (әдепкі http://127.0.0.1:8001; "off" — мүмкіндікті өшіру)
 *
 * Қауіпсіздік: тек JPEG/PNG/WebP, көлемі шектеулі; бір браузерден (кездейсоқ cookie, cookie жоқ болса — IP)
 * бір уақытта бір тапсырма, сағатына шектеулі сан; бір IP-ге ортақ жоғары шек; кезекте ең көбі 4 тапсырма;
 * нәтижені тек оны жасаған браузер ала алады.
 * Фотолар дискке жазылмайды және журналға түспейді; нәтиже 15 минуттан кейін жадтан өшіріледі.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");

const BASE = (process.env.MURA_VTON_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
const OFF = BASE === "off";
const CATEGORIES_FILE = path.join(__dirname, "..", "vton_engine", "categories.json");

const LIMITS = {
  imageBytes: 12 * 1024 * 1024, // бір суреттің ең үлкен көлемі
  perHour: 12,                  // бір браузерден сағатына
  perHourIp: 60,                // бір IP-ден (ортақ Wi-Fi) сағатына
  queue: 4,                     // бір уақытта күтетін/орындалатын тапсырма
  engineMs: 20 * 60 * 1000,     // кезекті қоса есептегендегі ең ұзақ күту
  keepMs: 15 * 60 * 1000        // дайын нәтиже жадта осыншама сақталады
};

const jobs = new Map(); // id -> { owner, status, created, finished?, image?, seconds? }
const byIp = new Map(); // owner немесе "ip:<мекенжай>" -> [уақыт белгілері]
let categories = null;

function loadCategories() {
  if (!categories) {
    let all = {};
    try { all = JSON.parse(fs.readFileSync(CATEGORIES_FILE, "utf8")).items || {}; }
    catch { all = {}; }
    // ИИ-киіну тек үздік экспонаттарға (prepare_dataset.py, AI_MIN_SCORE); MURA_VTON_ALL=1 — барлығына
    categories = {};
    for (const [id, it] of Object.entries(all)) {
      if (process.env.MURA_VTON_ALL === "1" || it.best !== false) categories[id] = it;
    }
  }
  return categories;
}

const enabled = () => !OFF;

function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length || buf.length > LIMITS.imageBytes) return null;
  return { type: m[1], buf };
}

function cleanup(now) {
  // a job still waiting for the GPU is never dropped; a finished one is kept for keepMs
  for (const [id, j] of jobs) if (j.finished && now - j.finished > LIMITS.keepMs) jobs.delete(id);
  for (const [ip, list] of byIp) {
    const fresh = list.filter((t) => now - t < 3600e3);
    if (fresh.length) byIp.set(ip, fresh); else byIp.delete(ip);
  }
}

async function health() {
  if (OFF) return { status: 200, body: { enabled: false, ready: false } };
  const cats = loadCategories();
  const byCat = {};
  for (const it of Object.values(cats)) byCat[it.category] = (byCat[it.category] || 0) + 1;
  const exhibits = Object.keys(cats);
  try {
    const r = await fetch(BASE + "/health", { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    return { status: 200, body: { enabled: true, ready: j.status === "ready", busy: !!j.busy, categories: byCat, exhibits } };
  } catch {
    return { status: 200, body: { enabled: true, ready: false, categories: byCat, exhibits } };
  }
}

// Экспонат бойынша санат (тек vton_engine/categories.json ішіндегілер)
function exhibitInfo(id) {
  return loadCategories()[String(id)] || null;
}

// POST multipart to the engine with node:http: the built-in fetch (undici) gives up waiting for
// response headers after 300 s, and a large photo with 45 steps can take longer.
function postEngine(fields, file) {
  return new Promise((resolve, reject) => {
    const boundary = "----mura" + crypto.randomBytes(12).toString("hex");
    const parts = [];
    for (const [k, v] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    }
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
    parts.push(file.buf, Buffer.from(`\r\n--${boundary}--\r\n`));
    const body = Buffer.concat(parts);
    const req = http.request(BASE + "/api/vton/try-on", {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, "Content-Length": body.length },
      timeout: LIMITS.engineMs
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"] || "", body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

async function runJob(id, person, exhibitId, photoKey) {
  const job = jobs.get(id);
  job.status = "processing";
  const t0 = Date.now();
  try {
    const fields = { exhibit_id: String(exhibitId) };
    if (photoKey) fields.photo_key = photoKey;
    const r = await postEngine(fields, { name: "person_image", type: person.type, buf: person.buf });
    if (r.status !== 200 || !/^image\/jpeg/.test(r.type)) {
      const detail = r.body.toString("utf8", 0, 2000);
      throw new Error(/face not found|no person|feet not found/i.test(detail) ? "pose" : "engine");
    }
    job.image = r.body;
    job.status = "completed";
  } catch (e) {
    job.status = "failed";
    job.error = e && e.message === "pose" ? "pose" : "engine";
  }
  job.finished = Date.now();
  job.seconds = Math.round((job.finished - t0) / 1000);
}

// Who is asking. People on one Wi-Fi share an IP, so the limits follow the browser: a random id in an
// HttpOnly cookie, given out by /api/tryon/health before the first try-on. No cookie = the IP, as before.
const COOKIE = "mura_tryon";
function visitor(req, ip) {
  const m = /(?:^|;\s*)mura_tryon=([a-f0-9]{32})(?:;|$)/.exec(String(req.headers.cookie || ""));
  return m ? { owner: "b:" + m[1], ip, isNew: false } : { owner: "ip:" + ip, ip, isNew: true };
}
function newCookie(req) {
  const https = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${COOKIE}=${crypto.randomBytes(16).toString("hex")}; Path=/api/tryon; Max-Age=86400; HttpOnly; SameSite=Lax${https}`;
}

async function create(body, { owner, ip }) {
  if (OFF) return { status: 503, body: { error: "disabled" } };
  const now = Date.now();
  cleanup(now);
  const active = [...jobs.values()].filter((j) => j.status === "queued" || j.status === "processing");
  if (active.some((j) => j.owner === owner)) return { status: 429, body: { error: "busy" } };
  if (active.length >= LIMITS.queue) return { status: 429, body: { error: "queue" } };
  const ipKey = "ip:" + ip;
  const recent = byIp.get(owner) || [];
  const recentIp = byIp.get(ipKey) || [];
  if (recentIp.length >= LIMITS.perHourIp) return { status: 429, body: { error: "limit" } };
  if (recent.length >= LIMITS.perHour) return { status: 429, body: { error: "limit" } };

  const person = decodeImage(body && body.person);
  const exhibitId = String((body && body.exhibitId) || "");
  const info = /^\d{1,9}$/.test(exhibitId) ? exhibitInfo(exhibitId) : null;
  if (!person || !info) return { status: 400, body: { error: "bad input" } };
  const keys = info.photos.map((p) => p.key);
  const photoKey = keys.includes(body.photoKey) ? body.photoKey : keys[0];

  const id = crypto.randomBytes(8).toString("hex");
  jobs.set(id, { owner, status: "queued", created: now });
  recent.push(now);
  byIp.set(owner, recent);
  if (ipKey !== owner) { recentIp.push(now); byIp.set(ipKey, recentIp); }
  runJob(id, person, exhibitId, photoKey); // фонда; күйі /jobs/:id арқылы
  return { status: 200, body: { id, category: info.category } };
}

async function status(id, { owner }) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner) return { status: 404, body: { error: "not found" } };
  return { status: 200, body: { status: job.status, error: job.error, seconds: job.seconds } };
}

async function result(id, res, { owner }) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner || job.status !== "completed") {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    return res.end('{"error":"not found"}');
  }
  res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": job.image.length, "Cache-Control": "no-store" });
  res.end(job.image);
}

module.exports = { enabled, health, create, status, result, visitor, newCookie, _test: { decodeImage, exhibitInfo } };
