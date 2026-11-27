# MURA — a digital collection of Kazakh culture

Available sections: national clothing, songs and kuis (ән-күй). Planned: jewelry, ornament (ою-өрнек), national games.

## Getting started
Requires Node.js 22.13 or newer. No packages need to be installed.

```
npm start
```

Then open http://localhost:8000. To use a different port: `PORT=3000 npm start`.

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
js/tryon.js       — old try-on prototype; not used. Virtual try-on is on each clothing item's page (#tryon section)
```

## API
| Request | Returns |
|---|---|
| `GET /api/sections` | Cultural sections |
| `GET /api/catalog` | The full national clothing collection |
| `GET /api/music?q=&kind=&author=&region=&from=&to=` | Songs and kuis, with search and filters. `from`/`to` filter by recording year. Also returns counts per region (for the map) and per decade (for the timeline) |
| `GET /api/music/:id` | A single piece, plus `similar`: the most similar kuis by sound with `similarity` in percent |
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
