/*
 * MURA — қосымшаның негізгі логикасы: маршрутизация, беттер, іздеу, сүзгі, таңдаулылар.
 * Деректер серверден (API) алынады: /api/sections, /api/catalog, /api/music.
 * Сайтты іске қосу: npm start (README.md қараңыз).
 */
(async function () {
  const main = document.getElementById("main");
  const header = document.getElementById("siteHeader");
  let cleanup = null;
  let navToken = 0; // асинхронды бет жүктелгенше басқа бетке өтсе, ескі нәтиже көрсетілмейді

  const api = (url) =>
    fetch(url, { headers: { Accept: "application/json" } }).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    });

  let DATA, M;
  try {
    [DATA, M] = await Promise.all([api("/api/sections"), api("/api/catalog")]);
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="page"><header class="page-head"><div class="container"><h1>Сервер қолжетімсіз</h1><p>Деректер жүктелмеді. Сайтты <code>npm start</code> командасымен іске қосып, http://localhost:8000 мекенжайын ашыңыз.</p></div></header></div>`;
    return;
  }

  /* ---------- Коллекция деректері ---------- */
  const firstSentence = (paras) => {
    const t = (paras && paras[0]) || "";
    const m = t.match(/^(.{40,}?[.!?])(\s|$)/);
    const s = m ? m[1] : t;
    return s.length > 180 ? s.slice(0, 180).replace(/\s+\S*$/, "") + "…" : s;
  };
  const EXHIBITS = M.types.flatMap((t) =>
    t.exhibits.map((e) => ({
      ...e,
      id: String(e.id),
      typeId: t.id,
      typeName: t.name,
      category: t.category,
      short: firstSentence(e.description)
    }))
  );
  const byId = new Map(EXHIBITS.map((e) => [e.id, e]));
  const typeById = new Map(M.types.map((t) => [t.id, t]));
  const catTitle = (id) => (M.categories.find((c) => c.id === id) || {}).title || "";
  const museums = [...new Set(EXHIBITS.map((e) => e.museum).filter(Boolean))].sort((a, b) => a.localeCompare(b, "kk"));
  const photoUrl = (src) => "catalog/" + src;

  /* ---------- Көмекші функциялар ---------- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s || "").toLocaleLowerCase("kk").normalize("NFC").trim();
  // MURA логотипінің белгісі (assets/logo.svg)
  const LOGO_PATH = "M467 50L759 354L1039 50L1329 359L1141 614L1009 476L1100 372L1042 311L887 497L1129 744L1365 500L1365 784L1138 1023L757 636L373 1023L149 784L149 498L381 744L621 496L466 311L409 371L502 476L370 613L186 359Z";
  const oyuIco = (size) => {
    const w = size || 28;
    return `<span class="oyu-ico"><svg viewBox="140 40 1235 995" width="${w}" height="${Math.round(w * 0.8)}" aria-hidden="true"><path fill="#EFB302" d="${LOGO_PATH}"/></svg></span>`;
  };
  const icon = {
    bookmark: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    info: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>'
  };

  function highlight(text, q) {
    const safe = esc(text);
    if (!q) return safe;
    const i = norm(text).indexOf(q);
    if (i < 0) return safe;
    return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("is-show"), 2600);
  }

  /* ---------- Фотоны үлкейтіп көрсету ---------- */
  const lightbox = document.createElement("dialog");
  lightbox.className = "lightbox";
  lightbox.innerHTML = `<figure><img alt=""><figcaption></figcaption></figure><button type="button" class="lightbox__close" aria-label="Жабу">✕</button>`;
  document.body.appendChild(lightbox);
  lightbox.addEventListener("click", (ev) => { if (ev.target === lightbox || ev.target.closest(".lightbox__close")) lightbox.close(); });
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-photo]");
    if (!b) return;
    const img = lightbox.querySelector("img");
    img.src = b.dataset.photo;
    img.alt = b.dataset.caption || "";
    lightbox.querySelector("figcaption").textContent = (b.dataset.caption || "") + " · e-museum.kz";
    if (typeof lightbox.showModal === "function") lightbox.showModal();
  });

  /* ---------- Таңдаулылар (құрылғыда сақталады) ---------- */
  const Fav = {
    key: "mura:favorites",
    mem: [],
    all() {
      try { const v = JSON.parse(localStorage.getItem(this.key)); return Array.isArray(v) ? v : this.mem; }
      catch (e) { return this.mem; }
    },
    has(id) { return this.all().includes(id); },
    toggle(id) {
      const list = this.all();
      const next = list.includes(id) ? list.filter((x) => x !== id) : list.concat(id);
      this.mem = next;
      try { localStorage.setItem(this.key, JSON.stringify(next)); } catch (e) { /* жеке режимде жадта ғана сақталады */ }
      return next.includes(id);
    }
  };

  function updateFavCount(bump) {
    const el = document.getElementById("favCount");
    if (!el) return; // тақырыптағы батырма алынып тасталған
    el.textContent = Fav.all().filter((id) => byId.has(id)).length;
    if (bump) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
  }

  const favButton = (e, inline) => {
    const on = Fav.has(e.id);
    return `<button type="button" class="fav-btn${inline ? " fav-btn--inline" : ""}" data-fav="${e.id}" aria-pressed="${on}" aria-label="${esc(e.title)}: таңдаулыларға ${on ? "сақталған" : "сақтау"}">${icon.bookmark}${inline ? `<span>${on ? "Сақталған" : "Таңдаулыларға сақтау"}</span>` : ""}</button>`;
  };

  const media = (e, cls) =>
    e.photos.length
      ? `<img class="${cls || ""}" src="${esc(photoUrl(e.photos[0]))}" alt="${esc(e.title)}, ${esc(e.museum)}" loading="lazy" decoding="async">`
      : `<span class="media-empty">${oyuIco(40)}<span>Фото жоқ</span></span>`;

  function card(e, q) {
    return `
      <article class="card reveal">
        <a class="card__media card__media--photo" href="#/item/${e.id}" tabindex="-1" aria-hidden="true">${media(e)}</a>
        ${favButton(e)}
        <div class="card__body">
          <p class="card__cat">${esc(e.typeName)}</p>
          <h3 class="card__title"><a href="#/item/${e.id}">${highlight(e.title, q)}</a></h3>
          <p class="card__museum">${[e.museum ? highlight(e.museum, q) : "", esc(e.period || "")].filter(Boolean).join(" · ")}</p>
          <p class="card__text">${highlight(e.short, q)}</p>
          <div class="card__actions"><a class="link-arrow" href="#/item/${e.id}">Толығырақ <span aria-hidden="true">→</span></a></div>
        </div>
      </article>`;
  }

  // Басты беттегі таңдаулы жәдігерлер: әр түрден фотосы бар біреуден
  const featured = () =>
    ["shapan", "saukele", "kimeshek", "kamzol", "takiya", "borik"]
      .map((tid) => EXHIBITS.find((e) => e.typeId === tid && e.photos.length))
      .filter(Boolean);

  /* ---------- Беттер ---------- */
  function pageHome() {
    main.innerHTML = `
      <div class="page">
        <section class="hero" aria-labelledby="heroTitle">
          <div class="hero__art"><img class="hero__img" src="assets/hero.jpg" alt="Киіз үйдің алдында ұлттық киім киген қазақ отбасы, тау етегіндегі жайлау" width="1586" height="992" fetchpriority="high"></div>
          <div class="container hero__content">
            <h1 id="heroTitle">Әр жәдігердің айтар тарихы бар!</h1>
            <p class="hero__lead">Мұра — өткеннің үні, ұрпақтың рухани қазынасы. Ол ата-бабамыздан жеткен сөз бен өнер, салт пен дәстүр, әр оюға өрілген тарих. Мұраны танып-білу өз тамырымызға үңілу.</p>
            <div class="hero__actions">
              <a class="btn btn--accent" href="#/collection">Ұлттық киімдер</a>
              <a class="btn btn--ghost" href="#/an-kui">Ән-күй тыңдау</a>
            </div>
          </div>
        </section>

        <nav class="subnav" aria-label="Бет бөлімдері">
          <div class="container">
            <ul class="subnav__list">
              <li><button data-scroll="#search">Жәдігерлерден іздеу</button></li>
              <li><button data-scroll="#featured">Ұлттық киімдер</button></li>
              <li><button data-scroll="#tryPromo">Киіп көру</button></li>
              <li><button data-scroll="#directions">Мәдениет бағыттары</button></li>
              <li><a href="#/an-kui">Ән-күй</a></li>
              <li><a href="#/about">Жоба туралы</a></li>
            </ul>
          </div>
        </nav>

        <section class="section section--tight search-block" id="search">
          <div class="container">
            <h2>Қазақстан мұражайларындағы жәдігерлерді іздеңіз</h2>
            <form class="searchbar" id="homeSearch" role="search">
              <select id="homeCat" aria-label="Санат">
                <option value="">Барлық санат</option>
                ${M.categories.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}
              </select>
              <input id="homeQ" type="search" placeholder="Атауы, матасы, мұражайы…" aria-label="Іздеу сөзі" autocomplete="off">
              <button type="submit" aria-label="Іздеу">${icon.search}</button>
            </form>
            <div class="quick-tags"><span>Жиі ізделетін:</span>
              ${["шапан", "кимешек", "сәукеле", "барқыт", "тақия"].map((t) => `<a href="#/collection?q=${encodeURIComponent(t)}">${t}</a>`).join("")}
            </div>
          </div>
        </section>

        <section class="section section--alt" id="featured">
          <div class="container">
            <div class="section__head reveal">
              <div><span class="kicker">Мұражайлардан</span><h2>Ұлттық киімдер</h2></div>
              <p>Қазақстанның ${museums.length} мұражайында сақталған түпнұсқа жәдігерлер.</p>
            </div>
            <div class="grid">${featured().map((e) => card(e)).join("")}</div>
            <p style="margin-top:40px"><a class="link-arrow" href="#/collection">Барлық ұлттық киімдер: ${EXHIBITS.length} жәдігер <span aria-hidden="true">→</span></a></p>
          </div>
        </section>

        <section class="section" id="tryPromo">
          <div class="container promo">
            <div class="promo__art promo__art--tryon reveal">
              <img class="promo__photo" src="assets/virtual-try-on.jpg" alt="Қазақтың ұлттық киімі: кестелі барқыт камзол мен тақия" loading="lazy" width="900" height="1200">
            </div>
            <div class="reveal">
              <span class="kicker">Жақында</span>
              <h2>Виртуалды киіп көру</h2>
              <p class="muted">«Ұлттық киімдер» бөлімінде жәдігердің картасын ашып, оны виртуалды түрде киіп көре аласыз. Мүмкіндік әзірленуде.</p>
              <a class="btn btn--ghost" href="#/collection">Ұлттық киімдерге өту</a>
            </div>
          </div>
        </section>

        <section class="section section--alt" id="directions">
          <div class="container">
            <div class="section__head reveal">
              <div><span class="kicker">Платформаның болашағы</span><h2>Мәдениет бағыттары</h2></div>
              <p>MURA кезең-кезеңімен кеңейеді. Қазір ұлттық киім және ән-күй бағыттары ашық. Келесі кезеңдерде зергерлік өнер, ою-өрнек және ұлттық ойындар бағыттары қосылады.</p>
            </div>
            <div class="sections-grid reveal">
              ${DATA.sections.map((s) => s.status === "active"
                ? `<a class="sec-tile" href="${esc(s.href || "#/")}">${oyuIco(32)}<span class="badge badge--on">Ашық</span><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></a>`
                : `<div class="sec-tile sec-tile--soon">${oyuIco(32)}<span class="badge">Жақында</span><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div>`).join("")}
            </div>
          </div>
        </section>
      </div>`;

    main.querySelectorAll("[data-scroll]").forEach((b) =>
      b.addEventListener("click", () => document.querySelector(b.dataset.scroll).scrollIntoView({ behavior: "smooth", block: "start" }))
    );
    document.getElementById("homeSearch").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const q = document.getElementById("homeQ").value.trim();
      const cat = document.getElementById("homeCat").value;
      const p = new URLSearchParams();
      if (q) p.set("q", q);
      if (cat) p.set("cat", cat);
      location.hash = "#/collection" + (p.toString() ? "?" + p : "");
    });
  }

  function pageCollection(query) {
    const PAGE = 24;
    const state = {
      q: query.get("q") || "",
      cat: query.get("cat") || "",
      type: query.get("type") || "",
      museum: query.get("museum") || "",
      fav: query.get("fav") === "1",
      shown: PAGE
    };
    const countCat = (id) => EXHIBITS.filter((e) => !id || e.category === id).length;
    const typeOptions = () =>
      M.types
        .filter((t) => !state.cat || t.category === state.cat)
        .map((t) => `<option value="${t.id}" ${t.id === state.type ? "selected" : ""}>${esc(t.name)} (${t.exhibits.length})</option>`)
        .join("");

    main.innerHTML = `
      <div class="page">
        <header class="page-head page-head--photo page-head--collection">
          <div class="container">
            <nav class="breadcrumbs" aria-label="Жол"><a href="#/">Басты бет</a><span aria-hidden="true">/</span><span>Ұлттық киімдер</span></nav>
            <h1>Ұлттық киімдер</h1>
            <p>Қазақстанның ${museums.length} мұражайында сақталған ${EXHIBITS.length} ұлттық киім жәдігері: фотосы, сипаттамасы және деректері.</p>
          </div>
        </header>
        <section class="section section--tight">
          <div class="container">
            <div class="notice">${icon.info}<p><strong>Дереккөз: <a href="${esc(M.source.url)}" target="_blank" rel="noopener noreferrer">e-museum.kz</a></strong> — Қазақстан музейлерінің мемлекеттік каталогы. Жәдігерлердің фотолары, сипаттамалары мен деректері музейдің рұқсатымен осы порталдан алынды.</p></div>
            <div class="toolbar" role="search">
              <div class="toolbar__row">
                <div class="field">
                  ${icon.search}
                  <input id="q" type="search" placeholder="Іздеу: кимешек, барқыт, XIX ғ…" value="${esc(state.q)}" aria-label="Ұлттық киімдерден іздеу" autocomplete="off">
                  <button class="clear" type="button" id="qClear" aria-label="Іздеуді тазалау" ${state.q ? "" : "hidden"}>✕</button>
                </div>
                <div class="selects">
                  <select class="select" id="fType" aria-label="Киім түрі"><option value="">Барлық киім түрі</option>${typeOptions()}</select>
                  <select class="select" id="fMuseum" aria-label="Мұражай">
                    <option value="">Барлық мұражай</option>
                    ${museums.map((m) => `<option ${m === state.museum ? "selected" : ""}>${esc(m)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <div class="toolbar__row">
                <div class="chips" role="group" aria-label="Санат бойынша сүзгі">
                  <button class="chip" data-cat="" aria-pressed="${!state.cat}">Барлығы<span class="n">${countCat("")}</span></button>
                  ${M.categories.map((c) => `<button class="chip" data-cat="${c.id}" aria-pressed="${state.cat === c.id}">${esc(c.title)}<span class="n">${countCat(c.id)}</span></button>`).join("")}
                  <button class="chip chip--fav" id="favOnly" aria-pressed="${state.fav}">★ Тек таңдаулылар</button>
                </div>
                <span class="result-count" id="resultCount" aria-live="polite"></span>
              </div>
            </div>
            <div id="typeIntro"></div>
            <div class="grid" id="results"></div>
            <div class="more" id="more"></div>
          </div>
        </section>
      </div>`;

    const input = document.getElementById("q");
    const clear = document.getElementById("qClear");
    const results = document.getElementById("results");
    const fType = document.getElementById("fType");
    const fMuseum = document.getElementById("fMuseum");

    function syncUrl() {
      const p = new URLSearchParams();
      ["q", "cat", "type", "museum"].forEach((k) => state[k] && p.set(k, state[k]));
      if (state.fav) p.set("fav", "1");
      history.replaceState(null, "", "#/collection" + (p.toString() ? "?" + p : ""));
    }

    function filtered() {
      const words = norm(state.q).split(/\s+/).filter(Boolean);
      return EXHIBITS.filter((e) => {
        if (state.cat && e.category !== state.cat) return false;
        if (state.type && e.typeId !== state.type) return false;
        if (state.museum && e.museum !== state.museum) return false;
        if (state.fav && !Fav.has(e.id)) return false;
        if (!words.length) return true;
        const hay = norm([e.title, e.typeName, e.museum, e.period, ...e.description, ...e.material, ...e.technique].join(" "));
        return words.every((w) => hay.includes(w));
      });
    }

    function renderList(resetPaging) {
      if (resetPaging) state.shown = PAGE;
      const q = norm(state.q).split(/\s+/)[0] || "";
      const list = filtered();
      const t = state.type && typeById.get(state.type);
      document.getElementById("typeIntro").innerHTML = t
        ? `<div class="type-intro"><span class="kicker">${esc(catTitle(t.category))}</span><h2>${esc(t.name)}</h2><p>${esc(t.description)}</p></div>`
        : "";
      document.getElementById("resultCount").textContent = `${list.length} жәдігер`;
      const more = document.getElementById("more");
      if (!list.length) {
        results.innerHTML = `<div class="empty" style="grid-column:1/-1">${oyuIco(40)}
          <h3>${state.fav ? "Таңдаулылар әзірге бос" : "Ештеңе табылмады"}</h3>
          <p>${state.fav ? "Жәдігер карточкасындағы бетбелгі белгісін басып, ұнағандарын сақтаңыз." : "Басқа сөзбен іздеп көріңіз немесе сүзгіні тазалаңыз."}</p>
          <button class="btn btn--ghost" id="resetFilters">Сүзгіні тазалау</button></div>`;
        more.innerHTML = "";
        document.getElementById("resetFilters").addEventListener("click", resetAll);
        return;
      }
      results.innerHTML = list.slice(0, state.shown).map((e) => card(e, q)).join("");
      observeReveal(results);
      const rest = list.length - state.shown;
      more.innerHTML = rest > 0 ? `<button class="btn btn--ghost" id="showMore">Тағы көрсету (${Math.min(rest, PAGE)} / ${rest})</button>` : "";
      if (rest > 0) document.getElementById("showMore").addEventListener("click", () => { state.shown += PAGE; renderList(false); });
    }

    function resetAll() {
      Object.assign(state, { q: "", cat: "", type: "", museum: "", fav: false });
      input.value = ""; clear.hidden = true; fMuseum.value = "";
      fType.innerHTML = `<option value="">Барлық киім түрі</option>${typeOptions()}`;
      main.querySelectorAll(".chip[data-cat]").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.cat === "")));
      document.getElementById("favOnly").setAttribute("aria-pressed", "false");
      syncUrl(); renderList(true);
    }

    let timer;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.q = input.value.trim(); clear.hidden = !input.value; syncUrl(); renderList(true); }, 150);
    });
    clear.addEventListener("click", () => { input.value = ""; state.q = ""; clear.hidden = true; syncUrl(); renderList(true); input.focus(); });
    fType.addEventListener("change", () => { state.type = fType.value; syncUrl(); renderList(true); });
    fMuseum.addEventListener("change", () => { state.museum = fMuseum.value; syncUrl(); renderList(true); });
    main.querySelectorAll(".chip[data-cat]").forEach((c) =>
      c.addEventListener("click", () => {
        state.cat = c.dataset.cat;
        if (state.type && typeById.get(state.type).category !== state.cat && state.cat) state.type = "";
        fType.innerHTML = `<option value="">Барлық киім түрі</option>${typeOptions()}`;
        main.querySelectorAll(".chip[data-cat]").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
        syncUrl(); renderList(true);
      })
    );
    const favOnly = document.getElementById("favOnly");
    favOnly.addEventListener("click", () => {
      state.fav = !state.fav;
      favOnly.setAttribute("aria-pressed", String(state.fav));
      syncUrl(); renderList(true);
    });
    // «Тек таңдаулылар» режимінде белгіні алып тастағанда тізім жаңарады
    const onFav = () => { if (state.fav) renderList(false); };
    document.addEventListener("mura:fav", onFav);

    renderList(true);
    if (query.get("focus") === "1") setTimeout(() => input.focus(), 50);
    return () => document.removeEventListener("mura:fav", onFav);
  }

  function pageItem(id) {
    const e = byId.get(String(id));
    if (!e) return pageNotFound();
    const t = typeById.get(e.typeId);
    const others = EXHIBITS.filter((x) => x.typeId === e.typeId && x.id !== e.id && x.photos.length).slice(0, 6);
    const fact = (label, v) => (v ? `<div><dt>${label}</dt><dd>${esc(v)}</dd></div>` : "");
    const caption = `${e.title} — ${e.museum}`;
    main.innerHTML = `
      <div class="page item">
        <div class="container">
          <nav class="breadcrumbs" aria-label="Жол"><a href="#/">Басты бет</a><span aria-hidden="true">/</span><a href="#/collection">Ұлттық киімдер</a><span aria-hidden="true">/</span><a href="#/collection?type=${e.typeId}">${esc(e.typeName)}</a><span aria-hidden="true">/</span><span>${esc(e.title)}</span></nav>
          <div class="item__layout">
            <div class="item__media"><div class="item__media-inner">
              ${e.photos.length
                ? `<button type="button" class="item__photo" data-photo="${esc(photoUrl(e.photos[0]))}" data-caption="${esc(caption)}" aria-label="Фотоны үлкейту">${media(e)}</button>
                   ${e.photos.length > 1 ? `<div class="item__thumbs">${e.photos.map((p, i) => `<button type="button" class="item__thumb${i ? "" : " is-active"}" data-src="${esc(photoUrl(p))}" aria-label="${i + 1}-фото"><img src="${esc(photoUrl(p))}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}`
                : `<div class="item__photo item__photo--empty">${media(e)}</div>`}
              <p class="photo-credit">Фото: <a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">e-museum.kz</a>, ${esc(e.museum)}</p>
            </div></div>
            <article>
              <span class="kicker">${esc(catTitle(e.category))} · ${esc(e.typeName)}</span>
              <h1>${esc(e.title)}</h1>
              <p class="item__lead">${esc(e.museum)}</p>
              <dl class="facts">${fact("Кезеңі", e.period)}${fact("Материалы", e.material.join(", "))}${fact("Техникасы", e.technique.join(", "))}${fact("Өлшемі", e.size)}${fact("Түгендеу №", e.inventory)}</dl>
              <div class="item__actions">
                ${favButton(e, true)}
                ${e.photos.length ? `<button type="button" class="btn btn--accent" data-scroll-to="tryon">Виртуалды киіп көру</button>` : ""}
                <a class="btn btn--ghost" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">e-museum.kz-те ашу <span aria-hidden="true">↗</span></a>
              </div>
              ${e.photos.length ? `<section class="prose tryon-block" id="tryon"><h2>${oyuIco(26)}Виртуалды киіп көру</h2>
                <p>Өз фотоңызды жүктеп, «${esc(e.title)}» жәдігерін виртуалды түрде киіп көріңіз. Жасанды интеллект киімді фотоңызға дәл келтіріп орналастырады.</p>
                ${window.MuraTryOn ? `<div data-tryon-root></div>` : `<button type="button" class="btn btn--ghost" disabled>Фото жүктеу</button>
                <p class="photo-credit">Мүмкіндік әзірленуде.</p>`}
              </section>` : ""}
              <section class="prose" id="description"><h2>${oyuIco(26)}Сипаттамасы</h2>${e.description.map((p) => `<p>${esc(p)}</p>`).join("")}</section>
              ${t ? `<section class="prose" id="type"><h2>${oyuIco(26)}${esc(t.name)} туралы</h2><p>${esc(t.description)}</p><p><a class="link-arrow" href="#/collection?type=${t.id}">Барлық ${esc(t.name.toLocaleLowerCase("kk"))} жәдігерлері: ${t.exhibits.length} <span aria-hidden="true">→</span></a></p></section>` : ""}
              <section class="prose" id="sources"><h2>${oyuIco(26)}Дереккөз</h2>
                <ol class="sources"><li><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)} — e-museum.kz</a><span class="note">${esc(e.museum)}${e.inventory ? `, түгендеу № ${esc(e.inventory)}` : ""}. Фото мен сипаттама музейдің рұқсатымен пайдаланылды.</span></li></ol>
              </section>
            </article>
          </div>
        </div>
        ${others.length ? `
        <section class="section">
          <div class="container">
            <div class="section__head reveal"><div><span class="kicker">Ұлттық киімдер</span><h2>Басқа ${esc(e.typeName.toLocaleLowerCase("kk"))} жәдігерлері</h2></div></div>
            <div class="grid">${others.map((x) => card(x)).join("")}</div>
          </div>
        </section>` : ""}
      </div>`;

    // Галереядағы кіші фотоны таңдау
    const mainBtn = main.querySelector(".item__photo[data-photo]");
    main.querySelectorAll(".item__thumb").forEach((b) =>
      b.addEventListener("click", () => {
        mainBtn.dataset.photo = b.dataset.src;
        mainBtn.querySelector("img").src = b.dataset.src;
        main.querySelectorAll(".item__thumb").forEach((x) => x.classList.toggle("is-active", x === b));
      })
    );
    // Виртуалды киіп көру жеке бет емес: ол әр киімнің бетінде (#tryon бөлімі). ИИ моделі сол жерге қосылады.
    const tryBtn = main.querySelector("[data-scroll-to='tryon']");
    if (tryBtn) tryBtn.addEventListener("click", () => document.getElementById("tryon").scrollIntoView({ behavior: "smooth", block: "start" }));
    document.title = `${e.title} — MURA`;
    // Виртуалды киіп көру (js/tryon-studio.js): беттен кеткенде камера өшіріледі
    const tryRoot = main.querySelector("[data-tryon-root]");
    if (tryRoot) return window.MuraTryOn.mount(tryRoot, e);
  }

  /* ---------- Ән-күй ---------- */

  // Тізімдегі «Тыңдау» батырмалары үшін ортақ бір ойнатқыш
  const Player = {
    audio: new Audio(),
    id: "",
    // start: қай секундтан бастау («Тыңдап тану» тапқан жерден)
    toggle(id, src, start) {
      if (this.id === id && !this.audio.paused) { this.audio.pause(); return; }
      if (this.id !== id) {
        this.audio.src = src;
        this.id = id;
        if (start > 0) this.audio.addEventListener("loadedmetadata", () => { this.audio.currentTime = start; }, { once: true });
      }
      document.querySelectorAll("audio").forEach((a) => a.pause());
      this.audio.play().catch(() => toast("Аудионы ойнату мүмкін болмады"));
    },
    stop() {
      this.audio.pause();
      this.id = "";
      this.sync();
    },
    sync() {
      document.querySelectorAll("[data-play]").forEach((b) => {
        const on = b.dataset.play === this.id && !this.audio.paused;
        b.setAttribute("aria-pressed", String(on));
        b.innerHTML = on ? icon.pause : icon.play;
      });
    }
  };
  ["play", "pause", "ended"].forEach((ev) => Player.audio.addEventListener(ev, () => Player.sync()));
  Player.audio.addEventListener("error", () => { if (Player.id) toast("Аудио файл табылмады"); Player.stop(); });
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-play]");
    if (b) Player.toggle(b.dataset.play, b.dataset.src, Number(b.dataset.start) || 0);
  });

  const kindTitle = (kinds, id) => (kinds.find((k) => k.id === id) || {}).title || "";

  // aside: оң жақтағы белгінің орнына басқа HTML (мысалы, ұқсастық пайызы)
  function trackRow(m, kinds, q, aside) {
    const meta = [
      m.author ? highlight(m.author, q) : "",
      m.region ? highlight(m.region, q) : "",
      m.performer ? "орындаушы: " + highlight(m.performer, q) : "",
      m.recorded ? esc(m.recorded) + " ж." : esc(m.period || "")
    ].filter(Boolean).join(" · ");
    const play = m.audio
      ? `<button type="button" class="track__play" data-play="${esc(m.id)}" data-src="${esc(m.audio)}" aria-pressed="false" aria-label="Тыңдау: ${esc(m.title)}">${icon.play}</button>`
      : `<button type="button" class="track__play" disabled aria-label="${esc(m.title)}: аудио жазба әлі қосылмаған">${icon.play}</button>`;
    return `
      <li class="track">
        ${play}
        <div class="track__main">
          <a class="track__title" href="#/an-kui/${encodeURIComponent(m.id)}">${highlight(m.title, q)}</a>
          <p class="track__meta">${meta}</p>
        </div>
        ${aside || `<span class="track__tag">${esc(kindTitle(kinds, m.kind))}</span>`}
      </li>`;
  }

  const simAside = (pct, label) => `
    <span class="sim" title="${label}: ${pct}%" aria-label="Ұқсастығы ${pct} пайыз">
      <span class="sim__bar" aria-hidden="true"><span style="width:${Math.min(100, pct)}%"></span></span>
      <span class="sim__pct">${pct}%</span>
    </span>`;

  // «Тыңдап тану»: күй ойнап тұрғанда микрофон арқылы табу (Shazam тәсілі, js/fingerprint.js).
  // Аудио серверге жіберілмейді: браузер саусақ ізінің хештерін есептеп, тек соларды жібереді.
  const LISTEN_MAX = 13;                // ең ұзақ тыңдау, секунд
  const LISTEN_CHECKS = [4, 7, 10, 13]; // осы секундтарда сервер сұралады; сенімді табылса, тоқтайды
  const micIco = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  async function identifyRecording(r) {
    const { samples, sr } = r.snapshot();
    const q = FP.queryLandmarks(await Listen.to11k(samples, sr));
    const res = await fetch("/api/identify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ h: Array.from(q.hashes), t: Array.from(q.times) })
    });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  // panel: «Тыңдап тану» блогы. getKinds: шығарма түрлері (trackRow үшін)
  function listenSearch(panel, isAlive, getKinds) {
    let rec = null, timer = null, gen = 0, stopReq = false;
    const hint = `<p class="muted small hum__hint">Күй ойнап тұрған жерде (колонка, теледидар, телефон) батырманы басыңыз: ${LISTEN_MAX} секундқа дейін тыңдаймын. Жазба серверге жіберілмейді, браузер тек дыбыстың саусақ ізін есептейді.</p>`;
    const head = `<div class="hum__head"><h2 class="hum__title">${micIco} Тыңдап тану</h2><button type="button" class="clear hum__close" data-hum="close" aria-label="Жабу">✕</button></div>`;
    const view = (body) => { if (isAlive()) panel.innerHTML = head + body; };
    const again = (label, accent) => `<div class="hum__actions"><button type="button" class="btn ${accent ? "btn--accent" : "btn--ghost"}" data-hum="start">● ${label}</button></div>`;
    const idle = (msg) => view(`${msg ? `<p class="hum__msg">${msg}</p>` : hint}${again("Тыңдауды бастау", true)}`);
    const halt = () => { clearInterval(timer); timer = null; if (rec) { rec.stop(); rec = null; } };
    // Табылған жазба: ойнату батырмасы күйдің дәл сол жерінен бастайды
    const row = (m) => trackRow(m, getKinds(), "", `<span class="hum__at" title="Жазбадағы орны">${fmtTime(m.offsetSec)}</span>`)
      .replace("data-play=", `data-start="${m.offsetSec}" data-play=`);

    async function start() {
      const my = ++gen;
      stopReq = false;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        idle("Микрофон тек https немесе localhost арқылы ашылғанда жұмыс істейді.");
        return;
      }
      let r;
      try {
        r = await Listen.startRecorder((v) => { const el = document.getElementById("humLevel"); if (el) el.style.width = Math.round(v * 100) + "%"; });
      } catch (err) {
        if (my === gen) idle(err && err.name === "NotAllowedError" ? "Микрофонға рұқсат берілмеді. Браузердің мекенжай жолағынан рұқсат беріңіз." : "Микрофон табылмады немесе қосылмады.");
        return;
      }
      if (my !== gen) { r.stop(); return; }
      rec = r;
      view(`<p class="hum__msg">Тыңдап тұрмын… <span class="hum__sec" id="humSec">0 / ${LISTEN_MAX} с</span></p>
        <div class="hum__level" aria-hidden="true"><span id="humLevel"></span></div>
        <button type="button" class="btn btn--ghost" data-hum="stop">■ Тоқтату</button>`);
      let next = 0, busy = false, last = null, lastAt = 0;
      const ask = async (s) => {
        busy = true;
        try { last = await identifyRecording(r); } catch (e) { last = { error: String(e.message || e) }; }
        lastAt = s;
        busy = false;
      };
      await new Promise((resolve) => {
        timer = setInterval(async () => {
          if (my !== gen) return resolve();
          if (busy) return;
          const s = r.seconds();
          const el = document.getElementById("humSec");
          if (el) el.textContent = `${Math.min(LISTEN_MAX, Math.floor(s))} / ${LISTEN_MAX} с`;
          if (stopReq) {
            if (s >= 3 && s - lastAt > 1) await ask(s);
            return resolve();
          }
          if (next < LISTEN_CHECKS.length && s >= LISTEN_CHECKS[next]) {
            next++;
            await ask(s);
            if ((last && last.confident) || next >= LISTEN_CHECKS.length || (last && last.error)) resolve();
          }
        }, 200);
      });
      halt();
      if (my !== gen || !isAlive()) return;
      if (!last) { idle("Тым қысқа жазба. Кемінде 3 секунд тыңдатыңыз."); return; }
      if (last.error) { idle(last.error === "503" ? "«Тыңдап тану» индексі әлі жасалмаған." : "Сервер жауап бермеді. Серверді тексеріңіз."); return; }
      const res = last.results || [];
      if (last.confident) {
        view(`<p class="hum__msg">Табылды:</p><ol class="tracks hum__results">${row(res[0])}</ol>${again("Қайта тыңдау")}`);
      } else if (res.length && res[0].score >= 10) {
        view(`<p class="hum__msg">Сенімді табылмады. Мүмкін, мына жазбалардың бірі:</p>
          <ol class="tracks hum__results">${res.slice(0, 3).map(row).join("")}</ol>${again("Қайта тыңдау")}`);
      } else {
        idle("Табылмады. Бұл күй жинақта болмауы мүмкін немесе шу көп. Дыбыс көзіне жақындап, қайталап көріңіз.");
        return;
      }
      Player.sync();
    }

    panel.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-hum]");
      if (!b) return;
      if (b.dataset.hum === "start") start();
      else if (b.dataset.hum === "stop") { stopReq = true; b.disabled = true; }
      else if (b.dataset.hum === "close") { gen++; halt(); panel.hidden = true; }
    });
    return {
      open: () => { panel.hidden = false; if (!rec) idle(); panel.scrollIntoView({ block: "nearest", behavior: "smooth" }); },
      destroy: () => { gen++; halt(); }
    };
  }

  function pageMusic(query) {
    const token = navToken;
    const PAGE = 40;
    let shown = PAGE;
    let lastItems = [];
    const state = {
      q: query.get("q") || "",
      kind: query.get("kind") || "",
      author: query.get("author") || "",
      region: query.get("region") || "",
      from: Number(query.get("from")) || null,
      to: Number(query.get("to")) || null
    };
    main.innerHTML = `
      <div class="page">
        <header class="page-head page-head--photo page-head--music">
          <div class="container">
            <nav class="breadcrumbs" aria-label="Жол"><a href="#/">Басты бет</a><span aria-hidden="true">/</span><span>Ән-күй</span></nav>
            <h1>Ән-күй</h1>
            <p>Қазақтың ән және күй мұрасы: шығарманың авторы, кезеңі, аймағы және тарихы.</p>
          </div>
        </header>
        <section class="section section--tight">
          <div class="container">
            <div class="toolbar" role="search">
              <div class="toolbar__row">
                <div class="field">
                  ${icon.search}
                  <input id="mq" type="search" placeholder="Іздеу: Құрманғазы, шертпе, Сарыарқа…" value="${esc(state.q)}" aria-label="Ән-күйден іздеу" autocomplete="off">
                  <button class="clear" type="button" id="mqClear" aria-label="Іздеуді тазалау" ${state.q ? "" : "hidden"}>✕</button>
                </div>
                <div class="selects">
                  <select class="select" id="mAuthor" aria-label="Авторы"><option value="">Барлық автор</option></select>
                  <select class="select" id="mRegion" aria-label="Аймағы"><option value="">Барлық аймақ</option></select>
                </div>
                <button type="button" class="btn btn--ghost hum-btn" id="humBtn" title="Күй ойнап тұрса, тыңдап атауын табамын">${micIco} Тыңдап тану</button>
              </div>
              <div class="toolbar__row">
                <div class="chips" id="mKinds" role="group" aria-label="Түрі бойынша сүзгі"></div>
                <span class="result-count" id="mCount" aria-live="polite"></span>
              </div>
            </div>
            <section class="hum" id="humPanel" aria-label="Тыңдап тану" aria-live="polite" hidden></section>
            <section class="atlas" aria-label="Аймақтар картасы және уақыт сызығы">
              <div class="atlas__map" id="atlasMap"><p class="muted small">Карта жүктелуде…</p></div>
              <div class="atlas__time">
                <div class="atlas__time-head">
                  <h2 class="atlas__title">Жазылған жылы</h2>
                  <span class="atlas__range-label" id="rangeLabel" aria-live="polite"></span>
                </div>
                <div class="hist" id="hist" aria-hidden="true"></div>
                <div class="range" id="range">
                  <input type="range" id="rFrom" step="10" aria-label="Басталу жылы">
                  <input type="range" id="rTo" step="10" aria-label="Аяқталу жылы">
                </div>
                <div class="range__ends"><span id="rMin"></span><button type="button" class="link-btn" id="rReset" hidden>Барлық уақыт</button><span id="rMax"></span></div>
              </div>
              <p class="atlas__note" id="atlasNote"></p>
            </section>
            <ol class="tracks" id="tracks"><li class="tracks__status">Жүктелуде…</li></ol>
            <div class="more" id="mMore"></div>
            <p class="photo-credit" style="margin-top:32px">Аудио жазбалар: <a href="https://altynqor.com/audios/57" target="_blank" rel="noopener noreferrer">Altyn Qor</a>, Қазақ телевизиясы мен радиосының алтын қоры.</p>
          </div>
        </section>
      </div>`;

    const input = document.getElementById("mq");
    const clear = document.getElementById("mqClear");
    const fAuthor = document.getElementById("mAuthor");
    const fRegion = document.getElementById("mRegion");
    const kindsEl = document.getElementById("mKinds");
    const tracks = document.getElementById("tracks");
    let kinds = [];
    let facetsReady = false;
    let req = 0;

    function params() {
      const p = new URLSearchParams();
      ["q", "kind", "author", "region"].forEach((k) => state[k] && p.set(k, state[k]));
      if (state.from) p.set("from", state.from);
      if (state.to) p.set("to", state.to);
      return p;
    }

    function syncUrl() {
      const p = params();
      history.replaceState(null, "", "#/an-kui" + (p.toString() ? "?" + p : ""));
    }

    // ---------- Карта және уақыт сызығы ----------
    const mapEl = document.getElementById("atlasMap");
    const histEl = document.getElementById("hist");
    const rFrom = document.getElementById("rFrom");
    const rTo = document.getElementById("rTo");
    const rangeLabel = document.getElementById("rangeLabel");
    const rReset = document.getElementById("rReset");
    let regions = [];
    let timeline = null;
    let mapReady = false;

    async function drawMap() {
      let geo;
      try { geo = await loadKzMap(); } catch { mapEl.innerHTML = `<p class="muted small">Карта жүктелмеді.</p>`; return; }
      if (token !== navToken) return;
      const [, , w, h] = geo.viewBox.split(" ").map(Number);
      mapEl.innerHTML = `
        <svg viewBox="${geo.viewBox}" role="img" aria-label="Қазақстан аймақтары">
          ${geo.regions.map((r) => `<path class="rg" data-macro="${r.macro}" d="${r.d}"><title>${esc(r.name)}</title></path>`).join("")}
        </svg>
        ${Object.entries(geo.centers).map(([id, [x, y]]) => `
          <button type="button" class="atlas__label" data-macro="${id}" aria-pressed="false" style="left:${(x / w) * 100}%;top:${(y / h) * 100}%">
            <span class="atlas__name"></span><span class="atlas__n">0</span>
          </button>`).join("")}`;
      mapEl.addEventListener("click", (ev) => {
        const t = ev.target.closest("[data-macro]");
        if (!t) return;
        const r = regions.find((x) => x.id === t.dataset.macro);
        if (!r) return;
        state.region = state.region === r.title ? "" : r.title;
        fRegion.value = state.region;
        update();
      });
      mapReady = true;
      paintMap();
    }

    function paintMap() {
      if (!mapReady || !regions.length) return;
      const active = (regions.find((r) => r.title === state.region) || {}).id || "";
      mapEl.classList.toggle("has-active", !!active);
      const svg = mapEl.querySelector("svg");
      mapEl.querySelectorAll(".rg").forEach((p) => {
        const on = p.dataset.macro === active;
        p.classList.toggle("is-active", on);
        if (on) svg.appendChild(p); // белсенді аймақтың шекарасы көршілерінің үстінде тұрсын
      });
      mapEl.querySelectorAll(".atlas__label").forEach((b) => {
        const r = regions.find((x) => x.id === b.dataset.macro) || { short: "", count: 0 };
        b.querySelector(".atlas__name").textContent = r.short;
        b.querySelector(".atlas__n").textContent = r.count;
        b.classList.toggle("is-empty", !r.count);
        b.setAttribute("aria-pressed", String(b.dataset.macro === active));
        b.setAttribute("aria-label", `${r.title}: ${r.count} шығарма`);
      });
    }

    // Сырғытпа онжылдықтың басталу жылымен жұмыс істейді: lo..hi = [1840, 1860] → 1840–1869
    const lastDecade = () => timeline.max - 10;
    const curFrom = () => (state.from == null ? timeline.min : Math.floor(state.from / 10) * 10);
    const curTo = () => (state.to == null ? lastDecade() : Math.floor(state.to / 10) * 10);

    function paintTime() {
      if (!timeline) return;
      const max = Math.max(1, ...timeline.bins.map((b) => b.count));
      const lo = curFrom(), hi = curTo();
      histEl.innerHTML = timeline.bins.map((b) => {
        const on = b.from >= lo && b.from <= hi;
        return `<button type="button" class="hist__bar${on ? " is-on" : ""}" data-decade="${b.from}" tabindex="-1" title="${b.from}–${b.from + 9}: ${b.count}">
          <span style="height:${b.count ? Math.max(4, (b.count / max) * 100) : 0}%"></span></button>`;
      }).join("");
      for (const r of [rFrom, rTo]) { r.min = timeline.min; r.max = lastDecade(); }
      rFrom.value = lo; rTo.value = hi;
      const pct = (v) => String((v - timeline.min) / (lastDecade() - timeline.min));
      const rangeEl = document.getElementById("range");
      rangeEl.style.setProperty("--lo", pct(lo));
      rangeEl.style.setProperty("--hi", pct(hi));
      rangeEl.style.setProperty("--n", timeline.bins.length);
      document.getElementById("rMin").textContent = timeline.min;
      document.getElementById("rMax").textContent = timeline.max;
      const all = state.from == null && state.to == null;
      rangeLabel.textContent = all ? "Барлық уақыт" : `${lo}–${hi + 9} жж.`;
      rReset.hidden = all;
    }

    function setRange(lo, hi) {
      if (lo > hi) [lo, hi] = [hi, lo];
      state.from = lo <= timeline.min ? null : lo;
      state.to = hi >= lastDecade() ? null : hi + 9;
      paintTime();
    }

    let rangeTimer;
    const onRange = (ev) => {
      let lo = Number(rFrom.value), hi = Number(rTo.value);
      if (lo > hi) { if (ev.target === rFrom) lo = hi; else hi = lo; }
      setRange(lo, hi);
      clearTimeout(rangeTimer);
      rangeTimer = setTimeout(update, 180);
    };
    rFrom.addEventListener("input", onRange);
    rTo.addEventListener("input", onRange);
    histEl.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-decade]");
      if (!b) return;
      const d = Number(b.dataset.decade);
      if (curFrom() === d && curTo() === d) setRange(timeline.min, lastDecade());
      else setRange(d, d);
      update();
    });
    rReset.addEventListener("click", () => { setRange(timeline.min, lastDecade()); update(); });

    function renderAtlas(res) {
      regions = res.regions || [];
      timeline = res.timeline || null;
      paintMap();
      paintTime();
      const notes = [];
      if (res.noRegion) notes.push(`аймағы белгісіз: ${res.noRegion}`);
      if (timeline && timeline.undated) notes.push(`жазылған жылы белгісіз: ${timeline.undated}`);
      document.getElementById("atlasNote").innerHTML =
        `Аймақ көбіне автор бойынша анықталды${notes.length ? " (" + notes.join(", ") + ")" : ""}. ` +
        `Карта: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>, ODbL. Қазіргі облыстар (Абай, Жетісу, Ұлытау облыстарымен).`;
    }

    function setKindChips() {
      kindsEl.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.kind === state.kind)));
    }

    function buildFacets(res) {
      kinds = res.facets.kinds.filter((k) => k.count); // бос түрлер (мысалы, «Ән 0») көрсетілмейді
      fAuthor.insertAdjacentHTML("beforeend", res.facets.authors.map((a) => `<option ${a === state.author ? "selected" : ""}>${esc(a)}</option>`).join(""));
      fRegion.insertAdjacentHTML("beforeend", res.facets.regions.map((a) => `<option ${a === state.region ? "selected" : ""}>${esc(a)}</option>`).join(""));
      kindsEl.innerHTML =
        `<button class="chip" data-kind="">Барлығы<span class="n">${res.total}</span></button>` +
        kinds.map((k) => `<button class="chip" data-kind="${esc(k.id)}">${esc(k.title)}<span class="n">${k.count}</span></button>`).join("");
      setKindChips();
      kindsEl.querySelectorAll(".chip").forEach((c) =>
        c.addEventListener("click", () => { state.kind = c.dataset.kind; setKindChips(); update(); })
      );
    }

    async function load() {
      const my = ++req;
      const p = params();
      let res;
      try {
        res = await api("/api/music?" + p);
      } catch (err) {
        if (my === req && token === navToken) tracks.innerHTML = `<li class="tracks__status">Деректер жүктелмеді. Серверді тексеріңіз.</li>`;
        return;
      }
      if (my !== req || token !== navToken) return;
      if (!facetsReady) { facetsReady = true; buildFacets(res); }
      renderAtlas(res);
      document.getElementById("mCount").textContent = `${res.items.length} шығарма`;
      lastItems = res.items;
      shown = PAGE;
      renderTracks();
    }

    function renderTracks() {
      const more = document.getElementById("mMore");
      const q = norm(state.q).split(/\s+/)[0] || "";
      if (!lastItems.length) {
        tracks.innerHTML = `<li class="empty">${oyuIco(40)}<h3>Ештеңе табылмады</h3><p>Басқа сөзбен іздеп көріңіз немесе сүзгіні тазалаңыз.</p><button class="btn btn--ghost" id="mReset">Сүзгіні тазалау</button></li>`;
        more.innerHTML = "";
        document.getElementById("mReset").addEventListener("click", resetAll);
        return;
      }
      tracks.innerHTML = lastItems.slice(0, shown).map((m) => trackRow(m, kinds, q)).join("");
      const rest = lastItems.length - shown;
      more.innerHTML = rest > 0 ? `<button class="btn btn--ghost" id="mShowMore">Тағы көрсету (${Math.min(rest, PAGE)} / ${rest})</button>` : "";
      if (rest > 0) document.getElementById("mShowMore").addEventListener("click", () => { shown += PAGE; renderTracks(); });
      Player.sync();
    }

    function update() { syncUrl(); load(); }

    function resetAll() {
      Object.assign(state, { q: "", kind: "", author: "", region: "", from: null, to: null });
      input.value = ""; clear.hidden = true; fAuthor.value = ""; fRegion.value = "";
      setKindChips();
      update();
    }

    let timer;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.q = input.value.trim(); clear.hidden = !input.value; update(); }, 200);
    });
    clear.addEventListener("click", () => { input.value = ""; state.q = ""; clear.hidden = true; update(); input.focus(); });
    fAuthor.addEventListener("change", () => { state.author = fAuthor.value; update(); });
    fRegion.addEventListener("change", () => { state.region = fRegion.value; update(); });

    const hum = listenSearch(document.getElementById("humPanel"), () => token === navToken, () => kinds);
    document.getElementById("humBtn").addEventListener("click", hum.open);

    drawMap();
    load();
    return () => { clearTimeout(timer); clearTimeout(rangeTimer); hum.destroy(); };
  }

  let kzMap = null;
  const loadKzMap = () =>
    (kzMap ||= fetch("assets/kz-regions.json").then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).catch((e) => { kzMap = null; throw e; }));

  async function pageMusicItem(id) {
    const token = navToken;
    main.innerHTML = `<div class="page item"><div class="container"><p class="muted">Жүктелуде…</p></div></div>`;
    let res;
    try {
      res = await api("/api/music/" + encodeURIComponent(id));
    } catch (err) {
      if (token === navToken) pageNotFound();
      return;
    }
    if (token !== navToken) return;
    const m = res.item;
    const kind = kindTitle(res.kinds, m.kind);
    const fact = (label, v) => (v ? `<div><dt>${label}</dt><dd>${esc(v)}</dd></div>` : "");
    const source = m.source
      ? `<ol class="sources"><li>${m.sourceUrl ? `<a href="${esc(m.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(m.source)}</a>` : esc(m.source)}</li></ol>`
      : `<p class="muted">Дереккөз әлі көрсетілмеген.</p>`;

    main.innerHTML = `
      <div class="page item">
        <div class="container">
          <nav class="breadcrumbs" aria-label="Жол"><a href="#/">Басты бет</a><span aria-hidden="true">/</span><a href="#/an-kui">Ән-күй</a><span aria-hidden="true">/</span><span>${esc(m.title)}</span></nav>
          <div class="item__layout">
            <div class="item__media"><div class="item__media-inner">
              <div class="music-cover">
                ${oyuIco(88)}
                <span class="music-cover__kind">${esc(kind)}</span>
                <span class="music-cover__title">${esc(m.title)}</span>
                <span class="music-cover__author">${esc(m.author)}</span>
              </div>
              ${m.audio
                ? `<audio class="music-audio" controls preload="metadata" src="${esc(m.audio)}"></audio>`
                : `<p class="photo-credit">Бұл шығарманың аудио жазбасы әлі қосылмаған.</p>`}
              ${m.performer ? `<p class="photo-credit">Орындаған: ${esc(m.performer)}${m.recorded ? `, ${esc(m.recorded)} ж.` : ""}${m.sourceUrl ? ` · <a href="${esc(m.sourceUrl)}" target="_blank" rel="noopener noreferrer">${/altynqor/.test(m.sourceUrl) ? "Altyn Qor" : "Дереккөз"}</a>` : ""}</p>` : ""}
            </div></div>
            <article>
              <span class="kicker">Ән-күй · ${esc(kind)}</span>
              <h1>${esc(m.title)}</h1>
              <p class="item__lead">${esc(m.author)}${m.authorYears ? ` (${esc(m.authorYears)})` : ""}</p>
              <dl class="facts">${fact("Түрі", kind)}${fact("Авторы", m.author)}${fact("Кезеңі", m.period)}${fact("Аймағы", m.region)}${fact("Аспабы", m.instrument)}${fact("Орындаушы", m.performer)}${fact("Жазылған жылы", m.recorded)}</dl>
              ${m.description.length ? `<section class="prose"><h2>${oyuIco(26)}Шығарма туралы</h2>${m.description.map((p) => `<p>${esc(p)}</p>`).join("")}</section>` : ""}
              <section class="prose"><h2>${oyuIco(26)}Дереккөз</h2>${source}</section>
              <p><a class="link-arrow" href="#/an-kui">Барлық ән-күй <span aria-hidden="true">→</span></a></p>
            </article>
          </div>
        </div>
        ${res.similar && res.similar.length ? `
        <section class="section" id="similar">
          <div class="container">
            <div class="section__head"><div><span class="kicker">Дыбысы бойынша</span><h2>Ұқсас күйлер</h2>
              <p class="muted small similar__hint">Тембр, лад және ырғақ бойынша салыстырылды. Пайыз — дыбысының ұқсастығы.</p></div></div>
            <ol class="tracks">${res.similar.map((x) => trackRow(x, res.kinds, "", simAside(x.similarity, "Дыбысының ұқсастығы"))).join("")}</ol>
          </div>
        </section>` : ""}
        <section class="section" id="moreByAuthor" hidden>
          <div class="container">
            <div class="section__head"><div><span class="kicker">Ән-күй</span><h2>${esc(m.author)}: басқа шығармалары</h2></div></div>
            <ol class="tracks" id="moreTracks"></ol>
          </div>
        </section>
      </div>`;
    document.title = `${m.title} — MURA`;

    const native = main.querySelector(".music-audio");
    if (native) native.addEventListener("play", () => Player.stop());

    if (!m.author) return;
    try {
      const more = await api("/api/music?author=" + encodeURIComponent(m.author));
      if (token !== navToken) return;
      const list = more.items.filter((x) => x.id !== m.id);
      if (!list.length) return;
      document.getElementById("moreTracks").innerHTML = list.map((x) => trackRow(x, res.kinds, "")).join("");
      document.getElementById("moreByAuthor").hidden = false;
    } catch (err) { /* қосымша блок, көрсетпесе де болады */ }
  }

  function pageAbout() {
    main.innerHTML = `
      <div class="page">
        <header class="page-head page-head--photo page-head--about">
          <div class="container">
            <nav class="breadcrumbs" aria-label="Жол"><a href="#/">Басты бет</a><span aria-hidden="true">/</span><span>Жоба туралы</span></nav>
            <h1>Жоба туралы</h1>
            <p>«Мұра» — ата-бабадан қалған асыл қазына. MURA платформасы қазақ мәдениетін жастарға түсінікті, заманауи әрі сенімді түрде жеткізуді мақсат етеді.</p>
          </div>
        </header>
        <section class="section">
          <div class="container">
            <div class="about-grid">
              <div class="about-card reveal"><h3>Мақсаты</h3><p>Ұлттық мұраны мұражай сөресінен шығарып, кез келген құрылғыда қолжетімді ету: әр нысанның тарихы, мағынасы және бүгінгі өмірдегі орны.</p></div>
              <div class="about-card reveal"><h3>Сенімділік</h3><p>Коллекциядағы барлық жәдігер — Қазақстан мұражайларында сақталған түпнұсқалар. Фотолар мен сипаттамалар e-museum.kz порталынан музейдің рұқсатымен алынды.</p></div>
              <div class="about-card reveal"><h3>Құпиялылық</h3><p>Платформа жеке деректерді жинамайды. Таңдаулылар тек сіздің құрылғыңызда сақталады.</p></div>
            </div>
          </div>
        </section>
        <section class="section section--alt">
          <div class="container">
            <div class="section__head reveal"><div><span class="kicker">Даму жоспары</span><h2>Кезеңдер</h2></div><p>Платформа бағыттар бойынша құрылған: жаңа бөлім қосу үшін тек деректер файлына жаңа бағыт пен нысандарды енгізу жеткілікті.</p></div>
            <ol class="roadmap reveal">
              ${DATA.sections.map((s, i) => `<li><span class="num">0${i + 1}</span><div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div><span class="badge ${s.status === "active" ? "badge--on" : ""}">${s.status === "active" ? "Іске қосылды" : "Жоспарда"}</span></li>`).join("")}
            </ol>
          </div>
        </section>
      </div>`;
  }

  function pageNotFound() {
    main.innerHTML = `<div class="page"><header class="page-head"><div class="container"><h1>Бет табылмады</h1><p>Сілтеме қате болуы мүмкін.</p><a class="btn btn--accent" href="#/">Басты бетке оралу</a></div></header></div>`;
  }

  /* ---------- Пайда болу анимациясы ---------- */
  let revealIO;
  function observeReveal(scope) {
    if (!("IntersectionObserver" in window)) {
      scope.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-in"));
      return;
    }
    revealIO = revealIO || new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("is-in"); revealIO.unobserve(en.target); } });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    scope.querySelectorAll(".reveal:not(.is-in)").forEach((el, i) => {
      el.style.transitionDelay = Math.min(i % 4, 3) * 70 + "ms";
      revealIO.observe(el);
    });
  }

  /* ---------- Маршрутизация ---------- */
  function parse() {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, qs] = h.split("?");
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
    return { name: parts[0] || "", param: parts[1], query: new URLSearchParams(qs || "") };
  }

  function route() {
    if (cleanup) { try { cleanup(); } catch (err) {} cleanup = null; }
    navToken++;
    Player.stop();
    const r = parse();
    // Ескі «Мұражай каталогы» сілтемелері коллекцияға бағытталады
    if (r.name === "try-on") { location.replace("#/collection"); return; }
    if (r.name === "catalog") { location.replace("#/collection" + (r.query.toString() ? "?" + r.query : "")); return; }
    closeMenu();
    if (lightbox.open) lightbox.close();
    document.title = "MURA — қазақ мәдениетінің цифрлық коллекциясы";
    const pages = {
      "": () => pageHome(),
      collection: () => pageCollection(r.query),
      item: () => pageItem(r.param),
      "an-kui": () => (r.param ? void pageMusicItem(r.param) : pageMusic(r.query)),
      about: () => pageAbout()
    };
    cleanup = (pages[r.name] || pageNotFound)() || null;
    document.querySelectorAll("[data-nav]").forEach((a) => {
      const on = a.dataset.nav === r.name || (r.name === "item" && a.dataset.nav === "collection");
      a.classList.toggle("is-active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const html = document.documentElement;
    html.style.scrollBehavior = "auto";
    window.scrollTo(0, 0);
    html.style.scrollBehavior = "";
    onScroll();
    observeReveal(main);
    main.focus({ preventScroll: true });
  }

  /* ---------- Тақырып жолағы, мәзір ---------- */
  const toggle = document.getElementById("menuToggle");
  const nav = document.getElementById("mainNav");
  function closeMenu() {
    nav.classList.remove("is-open");
    header.classList.remove("menu-open");
    toggle.setAttribute("aria-expanded", "false");
    document.body.style.overflow = "";
  }
  toggle.addEventListener("click", () => {
    const open = !nav.classList.contains("is-open");
    nav.classList.toggle("is-open", open);
    header.classList.toggle("menu-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Мәзірді жабу" : "Мәзірді ашу");
    document.body.style.overflow = open ? "hidden" : "";
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMenu(); });

  function onScroll() {
    const onHero = parse().name === "" && window.scrollY < window.innerHeight * 0.6;
    header.classList.toggle("is-solid", !onHero);
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  // Таңдаулылар батырмасы — бүкіл беттегі ортақ өңдеуші
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-fav]");
    if (!b) return;
    ev.preventDefault();
    const id = b.dataset.fav;
    const e = byId.get(id);
    if (!e) return;
    const on = Fav.toggle(id);
    document.querySelectorAll(`[data-fav="${id}"]`).forEach((el) => {
      el.setAttribute("aria-pressed", String(on));
      el.setAttribute("aria-label", `${e.title}: таңдаулыларға ${on ? "сақталған" : "сақтау"}`);
      const span = el.querySelector("span");
      if (span) span.textContent = on ? "Сақталған" : "Таңдаулыларға сақтау";
    });
    updateFavCount(true);
    toast(on ? `«${e.title}» таңдаулыларға сақталды` : `«${e.title}» таңдаулылардан алынды`);
    document.dispatchEvent(new CustomEvent("mura:fav", { detail: { id, on } }));
  });

  document.querySelector(".skip-link").addEventListener("click", (ev) => { ev.preventDefault(); main.focus(); });
  window.addEventListener("hashchange", route);
  updateFavCount();
  route();
})();
