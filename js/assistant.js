/*
 * MURA — ЖИ көмекшісі (оң жақ төменгі бұрыштағы чат).
 * Сервер: POST /api/assistant (server/assistant.js). API кілті браузерге ешқашан келмейді.
 * Қауіпсіздік: жауап тек мәтін ретінде салынады (innerHTML жоқ), сілтемелер тек сервер берген
 * дереккөздерден (#/ беттері немесе тексерілген сайттар), сыртқы сілтемелер noopener noreferrer.
 */
(function () {
  "use strict";

  const MAX_CHARS = 800;
  const history = []; // { role, content } — тек осы бетте, сақталмайды
  let busy = false;

  const icon = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A2.5 2.5 0 0 1 3 13.5v-8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 6.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor"/></svg>';

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // Қолданушы қазір қай бетте: «мына шапан» дегенде сол жәдігер туралы сұрайды
  function pageContext() {
    const h = location.hash.replace(/^#\/?/, "").split("?")[0].split("/").map(decodeURIComponent);
    if (h[0] === "item" && h[1]) return { type: "exhibit", id: h[1] };
    if (h[0] === "an-kui" && h[1]) return { type: "music", id: h[1] };
    return null;
  }

  function suggestions() {
    const p = pageContext();
    if (p && p.type === "exhibit") return ["Бұл жәдігер туралы айтып бер", "Мұны кім, қай кезде киген?", "Бұл киім неден тігілген?"];
    if (p && p.type === "music") return ["Бұл күйдің тарихы қандай?", "Бұл күйдің авторы кім?"];
    return ["Сайтта не істеуге болады?", "Сәукеле деген не?", "Шапанды кім, қашан киген?", "Құрманғазы кім?"];
  }

  // ---------------------------------------------------------------- DOM
  const fab = el("button", "ai-fab");
  fab.type = "button";
  fab.innerHTML = icon;
  fab.setAttribute("aria-label", "ЖИ көмекшісі");
  fab.setAttribute("aria-expanded", "false");
  fab.setAttribute("aria-controls", "aiPanel");

  const panel = el("section", "ai-panel");
  panel.id = "aiPanel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "MURA көмекшісі");
  panel.innerHTML = `
    <header class="ai-head">
      <div><h2 class="ai-title">MURA көмекшісі <span class="ai-badge">ЖИ</span></h2>
      <p class="ai-sub">Дереккөздер: MURA коллекциясы, e-museum.kz, Altyn Qor, e-history.kz, Уикипедия және интернет</p></div>
      <button type="button" class="ai-close" aria-label="Жабу">✕</button>
    </header>
    <div class="ai-log" aria-live="polite"></div>
    <div class="ai-suggest"></div>
    <form class="ai-form">
      <textarea class="ai-input" rows="1" maxlength="${MAX_CHARS}" placeholder="Сұрағыңызды жазыңыз…" aria-label="Сұрақ"></textarea>
      <button type="submit" class="ai-send" aria-label="Жіберу"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
    </form>
    <p class="ai-foot">ЖИ қателесуі мүмкін: дереккөздерді тексеріңіз. Әңгіме сақталмайды.</p>`;
  document.body.append(fab, panel);

  const log = panel.querySelector(".ai-log");
  const sug = panel.querySelector(".ai-suggest");
  const form = panel.querySelector(".ai-form");
  const input = panel.querySelector(".ai-input");
  const send = panel.querySelector(".ai-send");

  function renderSuggestions() {
    sug.replaceChildren();
    if (history.length) return;
    for (const s of suggestions()) {
      const b = el("button", "ai-chip", s);
      b.type = "button";
      b.addEventListener("click", () => ask(b.textContent.trim() || s)); // аударылған мәтінмен
      sug.append(b);
    }
  }

  function open(on) {
    panel.hidden = !on;
    fab.setAttribute("aria-expanded", String(on));
    fab.classList.toggle("is-open", on);
    if (on) {
      if (!log.childElementCount) {
        log.append(el("p", "ai-msg ai-msg--bot", "Сәлем! Ұлттық киім, күй мен ән, қазақ мәдениеті туралы сұраңыз. Жауапқа тексерілген дереккөздердің сілтемесін қосамын."));
      }
      renderSuggestions();
      input.focus();
    } else fab.focus();
  }

  fab.addEventListener("click", () => open(panel.hidden));
  panel.querySelector(".ai-close").addEventListener("click", () => open(false));
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") open(false); });
  window.addEventListener("hashchange", () => { if (!panel.hidden) renderSuggestions(); });

  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) ask(q);
  });

  // ---------------------------------------------------------------- жауапты салу (тек мәтін)
  const isSafeUrl = (u) => {
    if (!u) return false;
    if (/^#\//.test(u)) return true;
    try { return new URL(u).protocol === "https:"; } catch { return false; }
  };

  function linkFor(s) {
    const a = el("a");
    if (s.page && isSafeUrl(s.page)) a.href = s.page;
    else if (s.external && isSafeUrl(s.external)) { a.href = s.external; a.target = "_blank"; a.rel = "noopener noreferrer"; }
    return a;
  }

  // **қалың** және [n] сілтемелерін қауіпсіз түрде салу
  function inline(parent, text, byN) {
    const re = /\*\*([^*]+)\*\*|\[(\d{1,2})\]/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.append(text.slice(last, m.index));
      if (m[1]) parent.append(el("strong", null, m[1]));
      else {
        const s = byN.get(Number(m[2]));
        if (s) {
          const a = linkFor(s);
          a.className = "ai-cite";
          a.textContent = m[2];
          a.title = s.title;
          parent.append(a);
        }
      }
      last = re.lastIndex;
    }
    if (last < text.length) parent.append(text.slice(last));
  }

  function renderAnswer(box, answer, sources) {
    const byN = new Map(sources.map((s) => [s.n, s]));
    let list = null;
    for (const raw of answer.split("\n")) {
      const line = raw.trim();
      if (!line) { list = null; continue; }
      const li = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        if (!list) { list = el("ul", "ai-list"); box.append(list); }
        const item = el("li");
        inline(item, li[1], byN);
        list.append(item);
      } else {
        list = null;
        const p = el("p");
        inline(p, line.replace(/^#+\s*/, ""), byN);
        box.append(p);
      }
    }
    renderSources(box, sources);
  }

  function renderSources(box, sources) {
    if (!sources.length) return;
    const wrap = el("div", "ai-sources");
    wrap.append(el("p", "ai-sources__title", "Дереккөздер"));
    const ol = el("ol");
    for (const s of sources) {
      const li = el("li");
      li.append(el("span", "ai-sources__n", String(s.n)));
      const a = linkFor(s);
      a.textContent = s.title;
      li.append(a, el("span", "ai-sources__site", " · " + s.site));
      if (s.page && s.external && isSafeUrl(s.external)) {
        const ext = el("a", "ai-sources__ext", "↗");
        ext.href = s.external; ext.target = "_blank"; ext.rel = "noopener noreferrer";
        ext.title = s.site;
        li.append(ext);
      }
      ol.append(li);
    }
    wrap.append(ol);
    box.append(wrap);
  }

  // ---------------------------------------------------------------- сұрау
  async function ask(q) {
    if (busy) return;
    q = q.slice(0, MAX_CHARS);
    busy = true;
    send.disabled = true;
    input.value = "";
    input.style.height = "auto";
    log.append(el("p", "ai-msg ai-msg--user", q));
    history.push({ role: "user", content: q });
    renderSuggestions();
    const box = el("div", "ai-msg ai-msg--bot ai-msg--wait");
    box.append(el("span", "ai-dots", "Іздеп жатырмын…"));
    log.append(box);
    log.scrollTop = log.scrollHeight;

    let res, data;
    try {
      res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        // lang: сайт қай тілде ашық тұрса, ЖИ сол тілде жауап береді
        body: JSON.stringify({ messages: history.slice(-12), page: pageContext(), lang: (window.MuraI18n && window.MuraI18n.lang) || "kk" })
      });
      data = await res.json();
    } catch { res = null; }
    box.replaceChildren();
    box.classList.remove("ai-msg--wait");

    if (res && res.ok && data && data.answer) {
      renderAnswer(box, data.answer, data.sources || []);
      history.push({ role: "assistant", content: data.answer });
    } else if (res && res.ok && data && data.notice === "no-key") {
      box.append(el("p", null, (data.sources || []).length
        ? "ЖИ әзірге қосылмаған (серверде API кілті жоқ). Тексерілген дереккөздерден табылғаны:"
        : "ЖИ әзірге қосылмаған (серверде API кілті жоқ), дереккөз де табылмады."));
      renderSources(box, data.sources || []);
      history.pop();
    } else {
      box.classList.add("ai-msg--error");
      box.append(el("p", null, res && res.status === 429
        ? "Сұраныс тым көп. Бір минуттан кейін қайталаңыз."
        : "Жауап алу мүмкін болмады. Кейінірек қайталаңыз."));
      history.pop();
    }
    log.scrollTop = log.scrollHeight;
    busy = false;
    send.disabled = false;
    input.focus();
  }
})();
