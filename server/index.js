/*
 * MURA — веб-сервер. Тәуелділіктері жоқ: тек Node.js (22.13+).
 * Іске қосу: npm start  →  http://localhost:8000
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { openDb } = require("./db");
const { createApi } = require("./api");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.PORT) || 8000;

// Браузерге тек осы файлдар мен қалталар беріледі
const PUBLIC = ["index.html", "assets/", "css/", "js/", "catalog/images/", "music/audio/"];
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

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Әдіс қолдау көрмейді" });
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { return sendJson(res, 400, { error: "Қате сұрау" }); }

  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    try {
      const out = api(url);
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

server.listen(PORT, () => console.log(`MURA іске қосылды: http://localhost:${PORT}`));
