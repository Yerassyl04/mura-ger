/*
 * MURA — API.
 *   GET /api/health
 *   GET /api/sections
 *   GET /api/catalog                       — ұлттық киім коллекциясы толығымен
 *   GET /api/music?q=&kind=&author=&region= — ән-күй тізімі, іздеу және сүзгі
 *   GET /api/music/:id                      — бір шығарма
 */
const norm = (s) => String(s || "").toLocaleLowerCase("kk").normalize("NFC").trim();

function createApi(db) {
  const q = {
    sections: db.prepare("SELECT id, title, text, status, href FROM sections ORDER BY pos"),
    categories: db.prepare("SELECT id, title FROM categories ORDER BY pos"),
    types: db.prepare("SELECT id, name, category, description FROM types ORDER BY pos"),
    exhibits: db.prepare("SELECT type_id, data FROM exhibits ORDER BY type_id, pos"),
    meta: db.prepare("SELECT value FROM meta WHERE key = ?"),
    kinds: db.prepare("SELECT id, title FROM music_kinds ORDER BY pos"),
    music: db.prepare("SELECT * FROM music ORDER BY pos"),
    musicById: db.prepare("SELECT * FROM music WHERE id = ?")
  };

  const toMusic = (r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    author: r.author,
    authorYears: r.author_years,
    period: r.period,
    region: r.region,
    instrument: r.instrument,
    performer: r.performer,
    recorded: r.recorded,
    // Сыртқы сілтеме (мысалы, Altyn Qor) сол күйі беріледі, жергілікті файл music/ қалтасынан
    audio: !r.audio ? "" : /^https?:\/\//.test(r.audio) ? r.audio : "music/" + r.audio,
    description: JSON.parse(r.description || "[]"),
    source: r.source,
    sourceUrl: r.source_url
  });

  const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, "kk"));

  const routes = {
    health: () => ({ ok: true }),

    sections: () => ({ sections: q.sections.all() }),

    catalog: () => {
      const byType = new Map();
      for (const r of q.exhibits.all()) {
        if (!byType.has(r.type_id)) byType.set(r.type_id, []);
        byType.get(r.type_id).push(JSON.parse(r.data));
      }
      return {
        source: JSON.parse(q.meta.get("catalog_source")?.value || "{}"),
        categories: q.categories.all(),
        types: q.types.all().map((t) => ({ ...t, exhibits: byType.get(t.id) || [] }))
      };
    },

    music: (params) => {
      const all = q.music.all().map(toMusic);
      const words = norm(params.get("q")).split(/\s+/).filter(Boolean);
      const kind = params.get("kind") || "";
      const author = params.get("author") || "";
      const region = params.get("region") || "";
      const items = all.filter((m) => {
        if (kind && m.kind !== kind) return false;
        if (author && m.author !== author) return false;
        if (region && m.region !== region) return false;
        if (!words.length) return true;
        const hay = norm([m.title, m.author, m.period, m.region, m.instrument, m.performer, m.recorded, ...m.description].join(" "));
        return words.every((w) => hay.includes(w));
      });
      return {
        total: all.length,
        items,
        facets: {
          kinds: q.kinds.all().map((k) => ({ ...k, count: all.filter((m) => m.kind === k.id).length })),
          authors: uniq(all.map((m) => m.author)),
          regions: uniq(all.map((m) => m.region))
        }
      };
    },

    musicItem: (id) => {
      const r = q.musicById.get(id);
      return r ? { item: toMusic(r), kinds: q.kinds.all() } : null;
    }
  };

  // null қайтарса, сұрау API-ге жатпайды
  return function handle(url) {
    const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[0] === "health" && parts.length === 1) return { status: 200, body: routes.health() };
    if (parts[0] === "sections" && parts.length === 1) return { status: 200, body: routes.sections() };
    if (parts[0] === "catalog" && parts.length === 1) return { status: 200, body: routes.catalog() };
    if (parts[0] === "music" && parts.length === 1) return { status: 200, body: routes.music(url.searchParams) };
    if (parts[0] === "music" && parts.length === 2) {
      const body = routes.musicItem(parts[1]);
      return body ? { status: 200, body } : { status: 404, body: { error: "Шығарма табылмады" } };
    }
    return { status: 404, body: { error: "Мұндай API жоқ" } };
  };
}

module.exports = { createApi };
