# MURA — a digital collection of Kazakh culture

Available sections: national clothing, songs and kuis (ән-күй). Planned: jewelry, ornament (ою-өрнек), national games.

## Getting started
Requires Node.js 22.13 or newer. No packages need to be installed.

```
npm start
```

Then open http://localhost:8000. To use a different port: `PORT=3000 npm start`.

Opening `index.html` directly will not work: the site loads its data from the server.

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
                  Needs: python -m pip install numpy soundfile
tools/build_melody.py — "Hum to search": turns each kui's main melody into a note sequence (assets/kui-melody.json).
                  Uses Spotify Basic Pitch, a light (~17k-parameter) model. Needs Python 3.10:
                  py -3.10 -m pip install basic-pitch numpy soundfile, then py -3.10 tools/build_melody.py
tools/eval_hum.js — accuracy check for "Hum to search": node tools/eval_hum.js (synthetic test),
                  --cross (find another performer's recording of the same kui), --index <file>,
                  or node tools/eval_hum.js <folder> with your own recordings named <kui id>[_anything].wav
index.html        — page shell: header, navigation, footer
css/styles.css    — styles
js/app.js         — routing, pages, search, filters, favorites, audio player
js/i18n.js        — interface language switch (EN / KZ / RU): translates the UI text by dictionary; item descriptions and names stay in Kazakh
js/hum.js         — "Hum to search": microphone recording, pitch detection (YIN) and melody matching, all in the browser
js/tryon.js       — old try-on prototype; not used. Virtual try-on is on each clothing item's page (#tryon section)
```

## API
| Request | Returns |
|---|---|
| `GET /api/sections` | Cultural sections |
| `GET /api/catalog` | The full national clothing collection |
| `GET /api/music?q=&kind=&author=&region=&from=&to=` | Songs and kuis, with search and filters. `from`/`to` filter by recording year. Also returns counts per region (for the map) and per decade (for the timeline) |
| `GET /api/music/:id` | A single piece, plus `similar`: the most similar kuis by sound with `similarity` in percent |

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
- "Hum to search" records the microphone only after a click, analyses it in the browser and never sends the audio to the server. The microphone works only on `https://` or `localhost`.
