/*
 * MURA — веб-сервер. Тәуелділіктері жоқ: тек Node.js (22.13+).
 * Іске қосу: npm start  →  http://localhost:8000
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { openDb } = require("./db");
const { createApi } = require("./api");
const assistant = require("./assistant");
const tryon = require("./tryon");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.PORT) || 8000;

// Браузерге тек осы файлдар мен қалталар беріледі
const PUBLIC = ["index.html", "assets/", "css/", "js/", "catalog/images/", "catalog/cutouts/", "music/audio/"];
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav"
};

const db = openDb();
const api = createApi(db);

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(data);
}

function sendFile(req, res, rel) {
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return sendJson(res, 403, { error: "Рұқсат жоқ" });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: "Файл табылмады" });
    const headers = {
      "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Accept-Ranges": "bytes",
      // HTML/JS/CSS әр жолы тексеріледі, сондықтан өзгерістер бірден көрінеді; фото мен аудио кэште сақталады
      "Cache-Control": /\.(html|js|css)$/.test(rel) ? "no-cache" : "public, max-age=300",
      "Last-Modified": st.mtime.toUTCString()
    };
    // Аудионы кез келген жерінен тыңдау үшін Range сұрауларын қолдау
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : st.size - Number(m[2]);
      let end = m[1] && m[2] ? Number(m[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(end, st.size - 1);
      if (start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, "Content-Length": st.size });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// POST денесі (JSON), көлемі шектеулі
function readJson(req, limit, cb) {
  const chunks = [];
  let size = 0, done = false;
  req.on("data", (c) => {
    size += c.length;
    if (size > limit && !done) { done = true; cb(new Error("тым үлкен")); req.destroy(); }
    else chunks.push(c);
  });
  req.on("end", () => {
    if (done) return;
    done = true;
    try { cb(null, JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { cb(e); }
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { return sendJson(res, 400, { error: "Қате сұрау" }); }
  if (req.method === "POST" && url.pathname === "/api/identify") {
    return readJson(req, 512 * 1024, (err, body) => {
      if (err) return sendJson(res, 400, { error: "Қате сұрау" });
      try {
        const out = api(url, "POST", body);
        sendJson(res, out.status, out.body);
      } catch (e) {
        console.error(e);
        sendJson(res, 500, { error: "Сервер қатесі" });
      }
    });
  }
  if (req.method === "POST" && url.pathname === "/api/assistant") {
    return readJson(req, 32 * 1024, (err, body) => {
      if (err) return sendJson(res, 400, { error: "bad" });
      assistant.handle(body, req.socket.remoteAddress || "")
        .then((out) => sendJson(res, out.status, out.body))
        .catch((e) => { console.error(e); sendJson(res, 500, { error: "server" }); });
    });
  }
  // ЖИ арқылы киіп көру (server/tryon.js): осы репозиторийдегі vton_engine-ге делдал
  if (url.pathname === "/api/tryon" || url.pathname.startsWith("/api/tryon/")) {
    // Behind a Cloudflare Tunnel every visitor arrives from 127.0.0.1 (cloudflared); then the visitor's
    // own address is in CF-Connecting-IP, so the per-visitor limits stay per visitor. The header is
    // trusted only from the local tunnel, never from a direct connection.
    const peer = req.socket.remoteAddress || "";
    const local = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
    const cf = String(req.headers["cf-connecting-ip"] || "");
    const clientIp = local && /^[0-9a-fA-F:.]{3,45}$/.test(cf) ? cf : peer;
    const who = tryon.visitor(req, clientIp); // лимит — браузерге (cookie), ортақ Wi-Fi-дағы бүкіл IP-ге емес
    const fail = (e) => { console.error(e); sendJson(res, 500, { error: "server" }); };
    if (req.method === "POST" && url.pathname === "/api/tryon") {
      return readJson(req, 36 * 1024 * 1024, (err, body) => {
        if (err) return sendJson(res, 400, { error: "bad" });
        tryon.create(body, who).then((out) => sendJson(res, out.status, out.body)).catch(fail);
      });
    }
    if (req.method === "GET" && url.pathname === "/api/tryon/health") {
      if (who.isNew) res.setHeader("Set-Cookie", tryon.newCookie(req));
      return tryon.health().then((out) => sendJson(res, out.status, out.body)).catch(fail);
    }
    const m = /^\/api\/tryon\/jobs\/([a-f0-9]{6,40})(\/result)?$/.exec(url.pathname);
    if (req.method === "GET" && m) {
      if (m[2]) return tryon.result(m[1], res, who).catch(fail);
      return tryon.status(m[1], who).then((out) => sendJson(res, out.status, out.body)).catch(fail);
    }
    return sendJson(res, 404, { error: "not found" });
  }
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Әдіс қолдау көрмейді" });

  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    try {
      const out = api(url, req.method);
      return sendJson(res, out.status, out.body);
    } catch (err) {
      console.error(err);
      return sendJson(res, 500, { error: "Сервер қатесі" });
    }
  }

  let rel;
  try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ""); } catch { return sendJson(res, 400, { error: "Қате сұрау" }); }
  if (rel === "") rel = "index.html";
  if (rel.includes("..") || !PUBLIC.some((p) => (p.endsWith("/") ? rel.startsWith(p) : rel === p))) {
    return sendJson(res, 404, { error: "Файл табылмады" });
  }
  sendFile(req, res, rel);
});

server.listen(PORT, () => {
  console.log(`MURA іске қосылды: http://localhost:${PORT}`);
  if (!assistant.enabled()) console.log("ЖИ көмекшісі: GROQ_API_KEY берілмеген, тек дереккөздер көрсетіледі (.env.example қараңыз)");
});
