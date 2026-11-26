/*
 * MURA — дерекқор (SQLite, Node.js-тің кіріктірілген node:sqlite модулі).
 *
 * Дерекқор бастапқы JSON файлдарынан толтырылады:
 *   data/sections.json   — мәдени бағыттар
 *   catalog/catalog.json — ұлттық киім коллекциясы
 *   music/music.json     — ән-күй
 * Осы файлдардың бірі өзгерсе, сервер келесі іске қосылғанда дерекқорды өзі жаңартады.
 */
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.join(__dirname, "..");
const DB_FILE = process.env.MURA_DB || path.join(ROOT, "data", "mura.db");
const SEEDS = {
  sections: path.join(ROOT, "data", "sections.json"),
  catalog: path.join(ROOT, "catalog", "catalog.json"),
  music: path.join(ROOT, "music", "music.json")
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY, pos INTEGER, title TEXT, text TEXT, status TEXT, href TEXT
  );
  CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, pos INTEGER, title TEXT);
  CREATE TABLE IF NOT EXISTS types (
    id TEXT PRIMARY KEY, pos INTEGER, name TEXT, category TEXT, description TEXT
  );
  CREATE TABLE IF NOT EXISTS exhibits (
    id TEXT PRIMARY KEY, type_id TEXT, pos INTEGER, data TEXT
  );
  CREATE TABLE IF NOT EXISTS music_kinds (id TEXT PRIMARY KEY, pos INTEGER, title TEXT);
  CREATE TABLE IF NOT EXISTS music (
    id TEXT PRIMARY KEY, pos INTEGER, kind TEXT, title TEXT, author TEXT, author_years TEXT,
    period TEXT, region TEXT, instrument TEXT, performer TEXT, recorded TEXT, audio TEXT,
    description TEXT, source TEXT, source_url TEXT
  );
`;
// Кесте құрылымы өзгергенде нөмірін арттырыңыз: дерекқор қайта құрылады
const SCHEMA_VERSION = "2";

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const seedSignature = () =>
  "v" + SCHEMA_VERSION + "|" + Object.values(SEEDS).map((f) => `${path.basename(f)}:${fs.statSync(f).mtimeMs}:${fs.statSync(f).size}`).join("|");

function seed(db) {
  const sections = readJson(SEEDS.sections).sections;
  const catalog = readJson(SEEDS.catalog);
  const music = readJson(SEEDS.music);

  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM sections; DELETE FROM categories; DELETE FROM types; DELETE FROM exhibits; DELETE FROM music_kinds; DELETE FROM music;");

    const insSection = db.prepare("INSERT INTO sections VALUES (?, ?, ?, ?, ?, ?)");
    sections.forEach((s, i) => insSection.run(s.id, i, s.title, s.text, s.status, s.href || ""));

    const insCat = db.prepare("INSERT INTO categories VALUES (?, ?, ?)");
    catalog.categories.forEach((c, i) => insCat.run(c.id, i, c.title));

    const insType = db.prepare("INSERT INTO types VALUES (?, ?, ?, ?, ?)");
    const insExhibit = db.prepare("INSERT INTO exhibits VALUES (?, ?, ?, ?)");
    catalog.types.forEach((t, i) => {
      insType.run(t.id, i, t.name, t.category, t.description);
      t.exhibits.forEach((e, j) => insExhibit.run(String(e.id), t.id, j, JSON.stringify(e)));
    });

    const insKind = db.prepare("INSERT INTO music_kinds VALUES (?, ?, ?)");
    music.kinds.forEach((k, i) => insKind.run(k.id, i, k.title));

    const insMusic = db.prepare("INSERT INTO music VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    music.items.forEach((m, i) =>
      insMusic.run(
        m.id, i, m.kind, m.title, m.author || "", m.authorYears || "", m.period || "",
        m.region || "", m.instrument || "", m.performer || "", m.recorded || "", m.audio || "",
        JSON.stringify(m.description || []), m.source || "", m.sourceUrl || ""
      )
    );

    const setMeta = db.prepare("INSERT OR REPLACE INTO meta VALUES (?, ?)");
    setMeta.run("catalog_source", JSON.stringify(catalog.source || {}));
    setMeta.run("seed_signature", seedSignature());
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function openDb({ forceSeed = false } = {}) {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  const version = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (!version || version.value !== SCHEMA_VERSION) {
    // Құрылым ескірген: деректер кестелерін өшіріп, қайта құру (бәрі JSON файлдарынан қайта толтырылады)
    db.exec("DROP TABLE IF EXISTS sections; DROP TABLE IF EXISTS categories; DROP TABLE IF EXISTS types; DROP TABLE IF EXISTS exhibits; DROP TABLE IF EXISTS music_kinds; DROP TABLE IF EXISTS music; DELETE FROM meta;");
    db.prepare("INSERT INTO meta VALUES ('schema_version', ?)").run(SCHEMA_VERSION);
  }
  db.exec(SCHEMA);
  const row = db.prepare("SELECT value FROM meta WHERE key = 'seed_signature'").get();
  if (forceSeed || !row || row.value !== seedSignature()) {
    seed(db);
    console.log("Дерекқор бастапқы JSON файлдарынан жаңартылды.");
  }
  return db;
}

module.exports = { openDb, DB_FILE };
