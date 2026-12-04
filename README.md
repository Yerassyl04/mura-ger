# MURA — a digital collection of Kazakh culture

Available sections: national clothing, songs and kuis (ән-күй). Planned: jewelry, ornament (ою-өрнек), national games.

**Live prototype:** https://multimedia-perhaps-replica-translator.trycloudflare.com
(a temporary Cloudflare Tunnel to the demo computer: it works while that computer runs MURA, and the address
changes when the tunnel is restarted).

## Getting started
Requires Node.js 22.13 or newer. No packages need to be installed.

```
npm start
```

Then open http://localhost:8000 on the same computer (online: https://multimedia-perhaps-replica-translator.trycloudflare.com).
To use a different port: `PORT=3000 npm start`.

Opening `index.html` directly will not work: the site loads its data from the server.

### Python tools (optional)
The site itself needs only Node.js. The data-building scripts in `tools/` need Python 3.9+ in a virtual environment:

```
python -m venv .venv
.venv\Scripts\activate         # Windows (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
```

## Project structure
```
server/
  index.js        — web server: static files and API
  api.js          — API routes
  db.js           — SQLite database (node:sqlite), filled from the JSON files
  seed.js         — rebuild the database manually: npm run seed
data/
  sections.json   — list of cultural sections
  mura.db         — database (created automatically, not committed to git)
catalog/          — national clothing collection: data and photos from e-museum.kz
music/            — songs and kuis: music.json, composers.json (composer → region and years) and the audio/ folder
assets/kz-regions.json — map of Kazakhstan's current regions (17 oblasts + 3 cities, Kazakh names) for the songs and kuis page. © OpenStreetMap contributors, ODbL
tools/build_map.py — rebuilds the map from OpenStreetMap: python tools/build_map.py (Python 3.9+, no extra packages)
tools/build_similar.py — computes "Similar kuis" (music/similar.json) from the audio: timbre, mode and rhythm features.
                  Needs the Python environment (see Getting started)
tools/fetch_audio.py, tools/build_fingerprints.js — "Listen & identify" (Shazam-style): download the full
                  recordings, then build music/fingerprints.bin. See "Listen & identify" below.
index.html        — page shell: header, navigation, footer
css/styles.css    — styles
js/app.js         — routing, pages, search, filters, favorites, audio player
js/i18n.js        — interface language switch (EN / KZ / RU): translates the UI text by dictionary; item descriptions and names stay in Kazakh
js/fingerprint.js — audio fingerprint (landmark hashing): used by the browser, the index builder and the server
js/listen.js      — microphone recording for "Listen & identify"
js/assistant.js   — AI assistant chat window (talks to POST /api/assistant)
js/tryon.js       — old try-on prototype; not used. Virtual try-on is on each clothing item's page (#tryon section)
```

## API
| Request | Returns |
|---|---|
| `GET /api/sections` | Cultural sections |
| `GET /api/catalog` | The full national clothing collection |
| `GET /api/music?q=&kind=&author=&region=&from=&to=` | Songs and kuis, with search and filters. `from`/`to` filter by recording year. Also returns counts per region (for the map) and per decade (for the timeline) |
| `GET /api/music/:id` | A single piece, plus `similar`: the most similar kuis by sound with `similarity` in percent |
| `POST /api/assistant` | AI assistant: body `{ messages: [{role, content}], page: {type, id} }`; returns `answer` and cited `sources` |
| `POST /api/identify` | "Listen & identify": body `{ h: [hashes], t: [frames] }` from `js/fingerprint.js`; returns `confident` and `results` with `score` and `offsetSec` |

## Listen & identify
Hold a phone or laptop near a speaker playing a kui; the site listens for up to 13 seconds and names the recording
(and the position in it). It works like Shazam: it finds the same recording, not a different performance or humming.

Rebuild the index after adding recordings (the audio folder must stay outside git: the audio belongs to Altyn Qor):
```
pip install -r requirements.txt               # inside .venv
python tools/fetch_audio.py D:/mura-audio          # full recordings as 11 025 Hz WAV
node tools/build_fingerprints.js D:/mura-audio     # writes music/fingerprints.bin
node tools/build_fingerprints.js D:/mura-audio --test   # accuracy on clean and "microphone" clips
```

## AI assistant
The chat button in the bottom-right corner answers questions about Kazakh culture and the collection
("What is this shapan, and where was it worn?"). It uses Groq's free API (default model `openai/gpt-oss-120b`).

Setup: copy `.env.example` to `.env` and put your free key from https://console.groq.com/keys into `GROQ_API_KEY`,
then `npm start`. Without a key the chat still shows matching verified sources, but no AI answer.

How it stays safe (`server/assistant.js`):
- The key lives only on the server (`.env`, ignored by git); the browser never sees it.
- The server first searches verified sources itself: the MURA collection (e-museum.kz and Altyn Qor data)
  and Wikipedia (kk, ru, en). On an item page, that item is passed as the current source.
- The model has one tool, `search_sources(query, site)`, where `site` is `web` (the whole internet), `e-history.kz`
  (the official portal on the history of Kazakhstan) or `wikipedia`. It can call it up to 3 times per question.
  The server cleans the query and runs the search. Web search goes through an official API: Tavily if
  `TAVILY_API_KEY` is set, otherwise Groq's built-in search model `groq/compound-mini` (same Groq key). The server does not
  open web pages itself, so the model cannot reach internal addresses. Web results link only to public `https` sites.
- Questions about the site itself (features, pages, favourites, Listen & identify, language switch) are answered from
  a built-in site guide (`site:guide` in `server/assistant.js`); update its text there when features change.
- If the sources still lack the answer, the model may use its general knowledge, but says that this part is not from the sources.
- Answer language: the language of the question when it is clear (an English question gets an English answer
  even though collection descriptions are in Kazakh), otherwise the site language. If the model still answers in
  another language, the server asks it once to rewrite the answer.
- Sources are sent to the model as clearly marked untrusted data, with `<` and `>` removed, and the system prompt
  forbids following instructions inside them or in user messages that try to change the rules.
- The answer is filtered: URLs, HTML, Markdown links and code are removed, only citation numbers like [1] are kept,
  and the links under the answer come from the server's source list (only allowed domains). The browser renders it as text.
- Limits: 800 characters per message, a short history, 8 requests per minute and 60 per hour per IP.
  Conversations are not stored or logged.

## Editing the data
The source data lives in JSON files: `data/sections.json`, `catalog/catalog.json`, `music/music.json`.
Edit a file and restart the server. The database detects the change and updates itself.

- About the collection: [catalog/README.md](catalog/README.md)
- About songs and kuis: [music/README.md](music/README.md)

## Adding a new cultural section
1. In `data/sections.json`, set the section's `status` to `"active"` and put the page link in `href`.
2. Prepare the section's data as its own JSON file (use `music/music.json` as a template).
3. Add a table in `server/db.js` and an API route in `server/api.js`.
4. Add the section's page in `js/app.js`.

## Privacy 
- Favorites are stored in `localStorage`, only on the user's own device.
- "Listen & identify" records the microphone only after a click. The browser computes the fingerprint hashes and sends only those to the server, never the audio. The microphone works only on `https://` or `localhost`.

## Virtual try-on
Each clothing item's page has a "Виртуалды киіп көру" (virtual try-on) section with two modes:

- **With a photo** — upload a photo (or drag it in). The garment, with its background removed, is placed on the photo.
  MediaPipe Pose finds the shoulders / head / waist and fits it automatically (head wear goes on the head, outerwear on the
  shoulders, belts on the waist). It can then be dragged, resized (mouse wheel or two fingers), rotated and made
  semi-transparent, and saved as a PNG.
- **With the camera** — live webcam view; the garment follows the person in real time.

Photos and video are processed only in the browser and never sent to the server. The MediaPipe library and pose model
are loaded from public CDNs (jsdelivr.net, storage.googleapis.com) when the section is used; if they cannot be loaded,
manual placement still works.

Files: `js/tryon-studio.js`, `css/tryon.css`, garment cutouts in `catalog/cutouts/` (`<id>/NN.webp` + `index.json`).
Rebuild the cutouts after adding photos (inside `.venv`, see Getting started):
```
pip install "rembg[cpu]" pillow
python tools/cut_garments.py            # only new photos;  --force to redo all;  --only <id> ... for some items
```

### AI try-on engine (`vton_engine/`)
The "AI try-on" button (photo mode, or a snapshot from the camera) sends the photo to MURA's own engine,
which runs locally on an NVIDIA GPU (tested target: RTX 4060, 8 GB). Everything is free and open-source;
no paid API, no external service. The result is 1728–2400 px on the long side.

| Category | Exhibits | How |
|---|---|---|
| `tops`, `one-pieces`, `bottoms` | камзол, шапан, көйлек, шалбар, белдемше … | FASHN VTON 1.5 (Apache-2.0) generates the garment on the person |
| `headwear` | сәукеле, тақия, бөрік, кимешек, жаулық, маңдайлық … | placed by pose, then the item area is redrawn by SD 1.5 with the museum item as IP-Adapter reference (perspective, volume, light); auto-padding on top for a tall сәукеле |
| `footwear` | етік, мәсі | placed on the feet by pose and redrawn the same way |

Pipeline (`vton_engine/pipeline.py`), models are moved to the GPU one at a time:
1. photo → long side 1728–2400 px (small photos upscaled with Real-ESRGAN), human parsing, crop to the person;
2. FASHN VTON 1.5 (bf16, 45 steps, guidance 2.5);
3. Real-ESRGAN ×4 (tiles 256) + light diffusion refiner (SD 1.5 + ControlNet Tile, strength 0.22, only inside the garment);
   for headwear/footwear the refiner only redraws a thin seam (shadow, hair, light) and the item is pasted back on top;
4. face, hair, glasses, hands and background are copied back from the original photo (feathered mask).

`vton_engine/categories.json` (made by `prepare_dataset.py`) says which exhibits can be tried on and how.
`train_lora.py` is an experimental LoRA script for new categories; it needs real paired photos
(person without / with the same item) and has not been run. See its docstring.

Run (Python 3.12, NVIDIA driver; ~5 GB of weights go to `vton_engine/weights/`, ignored by git):
```
vton_engine\setup.bat                                   # once: .venv, packages, weights, categories.json
START_MURA.bat                                          # then: starts the engine + the site and opens the browser
vton_engine\.venv\Scripts\python.exe vton_engine\server.py   # FastAPI on http://127.0.0.1:8001
npm start                                               # MURA on http://localhost:8000 (Node.js 22.13+)
```
`MURA_VTON_URL` in `.env` changes the engine address (`off` disables the AI button).
Engine API: `POST /api/vton/try-on` (multipart `person_image` + `exhibit_id` or `garment_image`, optional `category`), `GET /health`.

Measured on an RTX 4060 Laptop (8 GB): clothing 110–230 s per try-on (45 steps; `VTON_STEPS=20` is about twice as fast with
almost the same quality), headwear/footwear 20–45 s; peak VRAM 3.6 GB; output 1152×2045 for a 1014×1800 photo.

Which exhibits get the AI button: all 169 were tried on test photos and rated by `vton_engine/score_tryon.py`
(colour histogram + DINOv2 similarity of the new item vs the museum cutout, 0–100; our own measure, not a
benchmark). `vton_engine/quality.json` keeps the scores; `prepare_dataset.py` marks an exhibit `best` when it reaches
65 (headwear, footwear) or 55 (clothing) and was not rejected by eye (`AI_REJECT`); 72 exhibits pass (scores 55–83).
For the showcase the AI button is limited further to `AI_PICK`, 12 hand-picked best of them: 5 шапан, 3 көйлек,
3 камзол, 1 сәукеле (no footwear). Empty `AI_PICK` = all 72.
The others keep the ordinary photo try-on and stay in the catalogue. `MURA_VTON_ALL=1` (site) and `VTON_ALL=1`
(engine) offer AI for all of them.

Limits of the site for AI try-on: one job at a time and 12 per hour per browser (a random HttpOnly cookie, no personal
data; without cookies the IP is used), 60 per hour per IP, 4 jobs in the queue; jobs run one after another on the GPU.

Known limits:
- Outerwear (камзол, шапан, ...) is worn over the person's own clothes: their shirt and trousers are put back where
  the result would show bare skin.
- FASHN shortens long robes and dresses (көйлек, шапан) to about knee length.
- Headwear and footwear are redrawn on the person (realistic), so the ornament is close to the museum item but not
  pixel-exact; `VTON_ACCESSORY_MODE=exact` keeps the museum pixels (seam only). A profile view or a covered face/feet is
  refused ("face not found" / "feet not found"). Fragments (only the embroidered part of a кимешек) look like a frame.
- Where the old clothes were wider than the new ones, the uncovered wall is repainted after the original background is
  put back (no pale "ghost" of the old sleeve). Tops are generated with the old garment masked out; dresses/trousers keep the body silhouette
  (`VTON_SEG_FREE=0/1` forces one mode). Settings: `VTON_STEPS`, `VTON_ACCESSORY_STRENGTH` (0.85),
  `VTON_ACCESSORY_CONTROL` (0.25), `VTON_ACCESSORY_REF` (0.8).
- Teaching FASHN new categories needs real paired photos (see `vton_engine/train_lora.py`).
- Windows: keep the project in a short path (e.g. `D:\mura-ger`). In very deep folders pip and the Hugging Face cache
  hit the 260-character path limit; then set `HF_HOME` to a short folder.
