/*
 * MURA — ЖИ арқылы виртуалды киіп көру: FASHN VTON 1.5 GPU серверіне делдал (proxy).
 *
 * GPU сервері — FitMe жобасының gpu_server/fashn_server.py (FASHN VTON 1.5 + адамды кесу,
 * Real-ESRGAN, нәтижені түпнұсқа фотоға қайта қою). Оның API-і: POST /jobs, GET /jobs/{id},
 * GET /jobs/{id}/result. Браузер GPU серверін тікелей көрмейді: барлық сұраныс осы жерден өтеді.
 *
 *   GET  /api/tryon/health            — { enabled, ready }
 *   POST /api/tryon                   — { person: dataURL, garment: dataURL, category } → { id }
 *   GET  /api/tryon/jobs/:id          — { status, error? }
 *   GET  /api/tryon/jobs/:id/result   — дайын сурет (JPEG/PNG)
 *
 * Баптау (.env):
 *   MURA_TRYON_URL — GPU серверінің мекенжайы, мысалы http://127.0.0.1:7860 (бос болса, мүмкіндік өшік)
 *   MURA_TRYON_KEY — GPU серверінің кілті (FITME_GPU_KEY), сервер интернетте болса ғана қажет
 *
 * Қауіпсіздік: тек JPEG/PNG/WebP қабылданады, көлемі шектеулі; бір IP-ден бір уақытта бір тапсырма
 * және сағатына шектеулі сан; тек осы сервер жасаған тапсырмалардың нәтижесін алуға болады.
 * Фотолар дискке жазылмайды және журналға түспейді.
 */
const BASE = (process.env.MURA_TRYON_URL || "").replace(/\/+$/, "");
const KEY = process.env.MURA_TRYON_KEY || "";

const LIMITS = {
  imageBytes: 12 * 1024 * 1024, // бір суреттің ең үлкен көлемі (2400 px фото сыяды)
  perHour: 12,                 // бір IP-ден сағатына
  jobTtlMs: 30 * 60 * 1000     // тапсырма туралы жазба осыншама сақталады
};
const CATEGORIES = new Set(["tops", "bottoms", "one-pieces"]);
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const jobs = new Map();  // id -> { ip, created, done }
const byIp = new Map();  // ip -> [уақыт белгілері]

const enabled = () => !!BASE;

function headers(extra) {
  return KEY ? { ...extra, "x-gpu-key": KEY } : { ...extra };
}

function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length || buf.length > LIMITS.imageBytes) return null;
  return { type: m[1], buf };
}

function cleanup(now) {
  for (const [id, j] of jobs) if (now - j.created > LIMITS.jobTtlMs) jobs.delete(id);
  for (const [ip, list] of byIp) {
    const fresh = list.filter((t) => now - t < 3600e3);
    if (fresh.length) byIp.set(ip, fresh); else byIp.delete(ip);
  }
}

async function health() {
  if (!enabled()) return { status: 200, body: { enabled: false, ready: false } };
  try {
    const r = await fetch(BASE + "/health", { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    return { status: 200, body: { enabled: true, ready: j.status === "ready" && (j.engines || ["fashn"]).includes("fashn") } };
  } catch {
    return { status: 200, body: { enabled: true, ready: false } };
  }
}

async function create(body, ip) {
  if (!enabled()) return { status: 503, body: { error: "disabled" } };
  const now = Date.now();
  cleanup(now);
  const recent = byIp.get(ip) || [];
  if (recent.length >= LIMITS.perHour) return { status: 429, body: { error: "limit" } };
  for (const j of jobs.values()) if (j.ip === ip && !j.done) return { status: 429, body: { error: "busy" } };

  const person = decodeImage(body && body.person);
  const garment = decodeImage(body && body.garment);
  const category = String((body && body.category) || "");
  if (!person || !garment || !CATEGORIES.has(category)) return { status: 400, body: { error: "bad input" } };

  const form = new FormData();
  form.append("person_photo", new Blob([person.buf], { type: person.type }), "person." + TYPES[person.type]);
  form.append("garment_photo", new Blob([garment.buf], { type: garment.type }), "garment." + TYPES[garment.type]);
  form.append("category", category);
  // FitMe тесттерімен таңдалған баптаулар (8 жұп фото, RTX 4060):
  //   guidance 2,5 (1,5 емес) — өрнек пен матаның түрі дәлірек көшеді;
  //   20 қадам (30 емес) — сапасы дерлік бірдей, ~30% жылдамырақ;
  //   фото түрі «auto» — киім адамға (манекенге) кигізілген болса, сервер тек киімді алады.
  // Адамды кесу, Real-ESRGAN және нәтижені түпнұсқа фотоға қайта қою GPU серверінің өзінде (enhance).
  form.append("garment_photo_type", "auto");
  form.append("num_timesteps", "20");
  form.append("guidance_scale", "2.5");
  form.append("seed", "42");
  form.append("segmentation_free", "true");
  form.append("enhance", "true");
  form.append("upscale", "true");

  let r;
  try {
    r = await fetch(BASE + "/jobs", { method: "POST", body: form, headers: headers(), signal: AbortSignal.timeout(30000) });
  } catch {
    return { status: 502, body: { error: "gpu offline" } };
  }
  if (!r.ok) return { status: 502, body: { error: "gpu error" } };
  const j = await r.json();
  if (!j.job_id || !/^[a-f0-9]{6,40}$/.test(j.job_id)) return { status: 502, body: { error: "gpu error" } };
  jobs.set(j.job_id, { ip, created: now, done: false });
  recent.push(now);
  byIp.set(ip, recent);
  return { status: 200, body: { id: j.job_id } };
}

async function status(id) {
  const job = jobs.get(id);
  if (!job) return { status: 404, body: { error: "not found" } };
  try {
    const r = await fetch(`${BASE}/jobs/${id}`, { headers: headers(), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { status: 502, body: { error: "gpu error" } };
    const j = await r.json();
    if (j.status === "completed" || j.status === "failed") job.done = true;
    return { status: 200, body: { status: j.status, error: j.status === "failed" ? "generation failed" : undefined } };
  } catch {
    return { status: 502, body: { error: "gpu offline" } };
  }
}

// Нәтиже суретін браузерге жіберу
async function result(id, res) {
  const job = jobs.get(id);
  if (!job) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    return res.end('{"error":"not found"}');
  }
  try {
    const r = await fetch(`${BASE}/jobs/${id}/result`, { headers: headers(), signal: AbortSignal.timeout(20000) });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !/^image\/(jpeg|png)$/.test(type)) throw new Error("bad result");
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(200, { "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store" });
    res.end(buf);
  } catch {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end('{"error":"gpu error"}');
  }
}

module.exports = { enabled, health, create, status, result };
