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
music/            — songs and kuis: music.json and the audio/ folder
index.html        — page shell: header, navigation, footer
css/styles.css    — styles
js/app.js         — routing, pages, search, filters, favorites, audio player
js/tryon.js       — old try-on prototype; not used. Virtual try-on is on each clothing item's page (#tryon section)
```

## API
| Request | Returns |
|---|---|
| `GET /api/sections` | Cultural sections |
| `GET /api/catalog` | The full national clothing collection |
| `GET /api/music?q=&kind=&author=&region=` | Songs and kuis, with search and filters |
| `GET /api/music/:id` | A single piece |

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
