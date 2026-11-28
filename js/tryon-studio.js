/*
 * MURA — виртуалды киіп көру (жәдігер бетіндегі #tryon бөлімі).
 *
 * Екі режим:
 *   1) «Фото арқылы» — қолданушы өз фотосын жүктейді, жәдігердің фонсыз бейнесі
 *      (catalog/cutouts/, tools/cut_garments.py жасайды) фотоның үстіне салынады.
 *      MediaPipe Pose дене нүктелерін тауып, киімді иыққа / басқа / белге өзі орналастырады,
 *      қолданушы сүйреп, өлшемін, бұрышын, мөлдірлігін түзете алады.
 *   2) «Камера арқылы» — веб-камерадағы бейне, киім адамның қозғалысына нақты уақытта ілеседі.
 *
 * Фото мен бейне тек браузерде өңделеді: серверге ештеңе жіберілмейді.
 * MediaPipe кітапханасы мен моделі CDN-нен жүктеледі; жүктелмесе, қолмен орналастыру жұмыс істей береді.
 */
(function () {
  "use strict";

  const MP_VERSION = "0.10.14";
  const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
  const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
  const POSE_MODEL_FULL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

  // Дене нүктелері (MediaPipe Pose)
  const P = { nose: 0, eyeL: 2, eyeR: 5, earL: 7, earR: 8, shL: 11, shR: 12, hipL: 23, hipR: 24, ankL: 27, ankR: 28 };

  /*
   * Орналастыру тәсілдері (kind).
   *   ref — киім бейнесіндегі тірек нүкте (0..1), ол денедегі нысана нүктеге сәйкестендіріледі;
   *   k   — киім енінің дене өлшеміне қатынасы;
   *   def — дене табылмағандағы әдепкі орны (кенептің үлесімен): x, y (тірек нүкте), w (ені).
   */
  const KINDS = {
    head: { ref: [0.5, 0.9], k: 1.5, def: { x: 0.5, y: 0.3, w: 0.32 } },    // бас киім: төменгі жиегі маңдайға
    // кимешек: жазық фотода бет ойығы ашық емес, сондықтан бетті жаппау үшін иектен төмен,
    // кеуде мен иыққа түсетіндей орналасады
    face: { ref: [0.5, 0.0], k: 2.6, def: { x: 0.5, y: 0.3, w: 0.6 } },
    brow: { ref: [0.5, 0.5], k: 1.3, def: { x: 0.5, y: 0.2, w: 0.3 } },     // маңдайлық: маңдайға
    cape: { ref: [0.5, 0.04], k: 2.0, def: { x: 0.5, y: 0.3, w: 0.6 } },    // жаулық, шәлі: иыққа жабылады
    torso: { ref: [0.5, 0.0], k: 1.45, def: { x: 0.5, y: 0.22, w: 0.6 } },  // сырт / негізгі киім: жаға мойынға
    waist: { ref: [0.5, 0.5], k: 1.15, def: { x: 0.5, y: 0.6, w: 0.5 } },   // белбеу: ортасы белге
    legs: { ref: [0.5, 0.0], k: 2.0, def: { x: 0.5, y: 0.5, w: 0.45 } },    // шалбар, белдемше: белден төмен
    feet: { ref: [0.5, 1.0], k: 1.9, def: { x: 0.5, y: 0.96, w: 0.4 } }     // аяқ киім: табаны жерге
  };
  // Санат бойынша тәсіл; кейбір киім түрлері (typeId) бөлек
  const BY_CATEGORY = { bas: "head", syrt: "torso", negizgi: "torso", belbeu: "waist", ayaq: "feet" };
  const BY_TYPE = {
    kimeshek: "face", zhauliq: "cape", mandailyq: "brow",
    saukele: { kind: "head", k: 1.35 },
    shalbar: "legs", beldemshe: "legs"
  };
  function ruleFor(exhibit) {
    const t = BY_TYPE[exhibit.typeId];
    const kind = (t && (t.kind || t)) || BY_CATEGORY[exhibit.category] || "torso";
    return { kind, ...KINDS[kind], ...(t && t.k ? { k: t.k } : {}) };
  }

  /* ---------- MediaPipe: бір рет, қажет болғанда ғана жүктеледі ---------- */
  // Фото үшін дәлірек «full» моделі, камера үшін жылдам «lite» моделі
  let visionPromise = null;
  const posePromises = {};
  function loadVision() {
    if (!visionPromise) {
      visionPromise = (async () => {
        const vision = await import(`${MP_URL}/vision_bundle.mjs`);
        const files = await vision.FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
        return { vision, files };
      })();
      visionPromise.catch(() => { visionPromise = null; });
    }
    return visionPromise;
  }
  function loadPose(mode) {
    if (!posePromises[mode]) {
      posePromises[mode] = (async () => {
        const { vision, files } = await loadVision();
        const make = (delegate) => vision.PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: mode === "IMAGE" ? POSE_MODEL_FULL : POSE_MODEL, delegate },
          runningMode: mode,
          numPoses: 1,
          minPoseDetectionConfidence: 0.3,
          minPosePresenceConfidence: 0.3,
          minTrackingConfidence: 0.5
        });
        try { return await make("GPU"); } catch (e) { return make("CPU"); }
      })();
      posePromises[mode].catch(() => { delete posePromises[mode]; });
    }
    return posePromises[mode];
  }

  /* ---------- Фонсыз киім бейнелерінің тізімі ---------- */
  let cutIndex = null;
  function loadCutIndex() {
    if (!cutIndex) {
      cutIndex = fetch("catalog/cutouts/index.json")
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return cutIndex;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  // Киімнің «тұлға» ені (0..1): бейненің 60–90% биіктігіндегі ең тар жол.
  // Жеңдер әдетте бұл жерге жетпейді, сондықтан бұл киімнің өз енін көрсетеді.
  function measureGarment(img) {
    const W = 160, H = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * W));
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, W, H);
    const data = x.getImageData(0, 0, W, H).data;
    const rowWidth = (y) => {
      let l = -1, r = -1;
      for (let i = 0; i < W; i++) {
        if (data[(y * W + i) * 4 + 3] > 40) { if (l < 0) l = i; r = i; }
      }
      return l < 0 ? 0 : (r - l + 1) / W;
    };
    let torso = 1;
    for (let f = 0.6; f <= 0.9; f += 0.05) {
      const w = rowWidth(Math.min(H - 1, Math.round(H * f)));
      if (w > 0.05) torso = Math.min(torso, w);
    }
    // Белдік ені (шалбар, белдемше үшін): жоғарыдан 4% төмендегі жол
    const top = rowWidth(Math.min(H - 1, Math.round(H * 0.04))) || 0.6;
    return { torso: Math.min(1, Math.max(0.3, torso)), top: Math.min(1, Math.max(0.2, top)) };
  }

  const fmtPct = (v) => Math.round(v * 100) + "%";

  // ЖИ арқылы киіп көру қай жәдігерге болатынын сервер айтады (vton_engine/categories.json):
  // киім, бас киім (сәукеле, тақия, бөрік, кимешек ...) және аяқ киім (етік, мәсі)
  let aiHealth = null;
  function loadAiHealth() {
    if (!aiHealth) {
      aiHealth = fetch("api/tryon/health").then((r) => (r.ok ? r.json() : { enabled: false })).catch(() => ({ enabled: false }));
    }
    return aiHealth;
  }

  /* ---------- Бөлімді құру ---------- */
  function mount(root, exhibit) {
    const rule = ruleFor(exhibit);

    root.classList.add("tos");
    root.innerHTML = `
      <div class="tos__tabs" role="tablist" aria-label="Виртуалды киіп көру">
        <button type="button" role="tab" class="tos__tab" data-mode="photo" aria-selected="true">Фото арқылы</button>
        <button type="button" role="tab" class="tos__tab" data-mode="camera" aria-selected="false">Камера арқылы</button>
      </div>
      <div class="tos__stage" data-empty="true">
        <canvas class="tos__canvas" width="900" height="1200" aria-label="Киіп көру сахнасы" role="img"></canvas>
        <video class="tos__video" playsinline muted hidden></video>
        <div class="tos__empty" data-for="photo">
          <p>Фотоны осында сүйреп әкеліңіз немесе «Фото жүктеу» батырмасын басыңыз</p>
          <label class="btn btn--accent">Фото жүктеу<input type="file" accept="image/*" class="tos__file" hidden></label>
        </div>
        <div class="tos__empty" data-for="camera" hidden>
          <p>Камераға қарап тұрыңыз: киім денеңізге өзі ілесіп отырады.</p>
          <button type="button" class="btn btn--accent" data-act="cam-on">Камераны қосу</button>
        </div>
        <p class="tos__status" role="status" aria-live="polite"></p>
      </div>
      <div class="tos__views" hidden><span class="tos__label">Киімнің көрінісі</span><div class="tos__views-list"></div></div>
      <div class="tos__controls">
        <label class="tos__range"><span>Өлшемі</span><input type="range" min="40" max="220" value="100" data-k="scale"><output>100%</output></label>
        <label class="tos__range"><span>Бұрышы</span><input type="range" min="-45" max="45" value="0" data-k="rot"><output>0°</output></label>
        <label class="tos__range"><span>Мөлдірлігі</span><input type="range" min="20" max="100" value="100" data-k="alpha"><output>100%</output></label>
      </div>
      <div class="tos__actions">
        <button type="button" class="btn btn--ghost btn--sm" data-act="fit">Автоматты орналастыру</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="reset">Бастапқы қалпы</button>
        <button type="button" class="btn btn--accent btn--sm" data-act="ai" data-only="photo" hidden disabled>ЖИ арқылы киіп көру</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="ai-back" hidden>Қабаттастыруға оралу</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="save">Суретті сақтау</button>
        <label class="btn btn--ghost btn--sm" data-only="photo">Басқа фото<input type="file" accept="image/*" class="tos__file" hidden></label>
        <button type="button" class="btn btn--accent btn--sm" data-act="snap" data-only="camera" hidden>Суретке түсіру</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="cam-off" data-only="camera" hidden>Камераны өшіру</button>
        <button type="button" class="btn btn--accent btn--sm" data-act="ai-download" hidden>Нәтижені жүктеу</button>
      </div>
      <progress class="tos__progress" max="100" value="0" hidden aria-label="ЖИ нәтижесі дайындалуда"></progress>
      <label class="tos__compare" hidden><span>Кейін</span><input type="range" min="0" max="100" value="100" data-compare aria-label="Дейін / Кейін"><span>Дейін</span></label>
      <p class="tos__hint">Киімді жылжыту үшін сүйреңіз, өлшемін өзгерту үшін тышқан дөңгелегін айналдырыңыз.</p>
      <p class="tos__hint">Фото мен бейне тек сіздің браузеріңізде өңделеді, серверге жіберілмейді.</p>
      <p class="tos__hint" data-ai-note hidden>«ЖИ арқылы киіп көру» батырмасын басқанда ғана фото MURA серверінің өз ЖИ движогына жіберіледі, басқа сервистерге берілмейді және сақталмайды. Нәтиже (1728 px-тен үлкен) 2–3 минутта дайын болады.</p>`;

    const $ = (s) => root.querySelector(s);
    const canvas = $(".tos__canvas");
    const ctx = canvas.getContext("2d");
    const stage = $(".tos__stage");
    const video = $(".tos__video");
    const status = $(".tos__status");
    // ЖИ режимі: сервер қосулы және киім түрі FASHN-ге сай болса ғана көрінеді
    const aiBtn = $('[data-act="ai"]');
    const aiBack = $('[data-act="ai-back"]');
    const aiDownload = $('[data-act="ai-download"]');
    const progress = $(".tos__progress");
    const compare = $(".tos__compare");
    let aiOn = false;
    loadAiHealth().then((h) => {
      if (!st.alive || !h.enabled || !(h.exhibits || []).includes(String(exhibit.id))) return;
      aiOn = true;
      $("[data-ai-note]").hidden = false;
      syncAiBtn();
    });
    const ranges = {};
    root.querySelectorAll(".tos__range input").forEach((inp) => { ranges[inp.dataset.k] = inp; });

    const st = {
      mode: "photo",
      photo: null,           // жүктелген фото (Image)
      photoUrl: "",
      garment: null,         // киім бейнесі (Image)
      measure: { torso: 0.8, top: 0.6 },
      anchor: null,          // дене бойынша: { x, y, w, rot } кенеп пикселімен
      smooth: null,          // камерадағы тегістелген anchor
      adj: { dx: 0, dy: 0, k: 1, rot: 0, alpha: 1 },
      stream: null,
      raf: 0,
      alive: true,
      lastVideoTime: -1,
      aiResult: null,        // ЖИ нәтижесі (Image): болса, кенепте тек ол көрсетіледі
      aiBusy: false
    };

    const setStatus = (t) => { status.textContent = t || ""; };

    /* ----- Киім бейнесін таңдау ----- */
    async function pickGarment(photoPath) {
      const index = await loadCutIndex();
      const key = photoPath.replace(/^images\//, "").replace(/\.jpg$/i, "");
      // Фонсыз бейне жоқ болса, түпнұсқа фотоны (фонымен) салмаймыз: ол адамның бетін жауып қалады
      if (!index[key]) {
        st.garment = null;
        draw();
        setStatus("Бұл фото үшін киіп көру бейнесі әлі дайын емес.");
        return;
      }
      try {
        const img = await loadImage(`catalog/cutouts/${key}.webp`);
        if (!st.alive) return;
        st.garment = img;
        st.garmentKey = key;
        st.measure = measureGarment(img);
        syncAiBtn();
        root.querySelectorAll(".tos__view").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.photo === photoPath)));
        draw();
      } catch (e) { setStatus("Киім бейнесі жүктелмеді."); }
    }

    async function buildViews() {
      const index = await loadCutIndex();
      const keyOf = (p) => p.replace(/^images\//, "").replace(/\.jpg$/i, "");
      const list = exhibit.photos.filter((p) => index[keyOf(p)]);
      if (list.length < 2) return;
      const box = $(".tos__views-list");
      box.innerHTML = list.map((p, i) => {
        return `<button type="button" class="tos__view" data-photo="${p}" aria-pressed="${i === 0}" aria-label="${i + 1}-фото"><img src="catalog/cutouts/${keyOf(p)}.webp" alt="" loading="lazy"></button>`;
      }).join("");
      box.addEventListener("click", (ev) => {
        const b = ev.target.closest(".tos__view");
        if (b) pickGarment(b.dataset.photo);
      });
      $(".tos__views").hidden = false;
    }

    /* ----- Дене нүктелерінен киімнің орны ----- */
    function anchorFromPose(lms, W, H, mirror) {
      if (!lms) return null;
      const pt = (i) => {
        const p = lms[i];
        return p ? { x: (mirror ? 1 - p.x : p.x) * W, y: p.y * H, v: p.visibility == null ? 1 : p.visibility } : null;
      };
      const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      // Сызықтың бұрышы (сол жақ нүктеден оң жаққа), кенепте көлденең болса 0
      const angle = (a, b) => { const l = a.x < b.x ? a : b, r = a.x < b.x ? b : a; return Math.atan2(r.y - l.y, r.x - l.x); };
      const up = (rot) => ({ x: Math.sin(rot), y: -Math.cos(rot) });

      const K = rule.kind;
      if (K === "head" || K === "face" || K === "brow") {
        const eL = pt(P.earL), eR = pt(P.earR), yL = pt(P.eyeL), yR = pt(P.eyeR), nose = pt(P.nose);
        if (!eL || !eR || !yL || !yR || !nose) return null;
        const headW = dist(eL, eR);
        if (headW < 8) return null;
        const rot = angle(eL, eR);
        const u = up(rot);
        const eyes = mid(yL, yR);
        if (K === "face") {
          // Иек: мұрыннан төмен, көз бен мұрынның арақашықтығының ~1,9 еселігінде
          const d = Math.hypot(nose.x - eyes.x, nose.y - eyes.y) || headW * 0.25;
          const h = -1.9 * d; // up() бағытына қарсы, яғни төмен
          return { x: nose.x + u.x * h, y: nose.y + u.y * h, w: headW * rule.k, rot };
        }
        // Маңдай: көз сызығынан сәл жоғары
        const h = (K === "brow" ? 0.3 : 0.42) * headW;
        return { x: eyes.x + u.x * h, y: eyes.y + u.y * h, w: headW * rule.k, rot };
      }

      const sL = pt(P.shL), sR = pt(P.shR);
      if (!sL || !sR || Math.min(sL.v, sR.v) < 0.3) return null;
      const shW = dist(sL, sR);
      if (shW < 10) return null;
      const rot = angle(sL, sR);
      const u = up(rot);
      const sh = mid(sL, sR);
      const neckPt = { x: sh.x + u.x * 0.2 * shW, y: sh.y + u.y * 0.2 * shW };

      if (K === "waist" || K === "legs") {
        const hL = pt(P.hipL), hR = pt(P.hipR);
        const hipsOk = hL && hR && Math.min(hL.v, hR.v) > 0.3;
        // Жамбас көрінбесе (фото белге дейін), иықтан шамамен есептейміз
        const hips = hipsOk ? mid(hL, hR) : { x: sh.x - u.x * shW * 1.3, y: sh.y - u.y * shW * 1.3 };
        const hipW = hipsOk ? Math.max(dist(hL, hR), shW * 0.6) : shW * 0.75;
        // Бел: иық пен жамбастың арасының 3/4 бөлігі
        const waist = { x: sh.x + (hips.x - sh.x) * 0.75, y: sh.y + (hips.y - sh.y) * 0.75 };
        if (K === "waist") return { x: waist.x, y: waist.y, w: shW * rule.k, rot };
        return { x: waist.x, y: waist.y, w: (hipW * rule.k) / st.measure.top, rot };
      }
      if (K === "feet") {
        const aL = pt(P.ankL), aR = pt(P.ankR);
        if (!aL || !aR || Math.min(aL.v, aR.v) < 0.3) return null;
        const a = mid(aL, aR);
        return { x: a.x, y: a.y + shW * 0.12, w: Math.max(dist(aL, aR) * rule.k, shW * 0.9), rot: 0 };
      }
      if (K === "cape") return { x: neckPt.x, y: neckPt.y, w: shW * rule.k, rot };
      // Сырт / негізгі киім: жаға мойынның түбіне; киімнің тұлға ені иық нүктелерінің арасынан кеңірек
      // (иық нүктелері буын ортасы, ал дененің сыртқы ені шамамен 1,3 есе үлкен, киім одан да кең)
      return { x: neckPt.x, y: neckPt.y, w: (shW * rule.k) / st.measure.torso, rot };
    }

    function defaultAnchor(W, H) {
      const d = rule.def;
      // Кенеп тым жалпақ болса (камера 16:9), киім ені биіктікке қарай шектеледі
      return { x: d.x * W, y: d.y * H, w: d.w * Math.min(W, H * 0.75), rot: 0 };
    }

    /* ----- Сурет салу ----- */
    function drawPlaceholder(W, H) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#2e2b28");
      g.addColorStop(1, "#181716");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#4a4642";
      const cx = W / 2;
      ctx.beginPath();
      ctx.ellipse(cx, H * 0.2, W * 0.08, W * 0.095, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(cx - W * 0.035, H * 0.25, W * 0.07, H * 0.06);
      ctx.beginPath();
      ctx.moveTo(cx - W * 0.05, H * 0.29);
      ctx.quadraticCurveTo(cx - W * 0.2, H * 0.29, cx - W * 0.2, H * 0.36);
      ctx.lineTo(cx - W * 0.22, H);
      ctx.lineTo(cx + W * 0.22, H);
      ctx.lineTo(cx + W * 0.2, H * 0.36);
      ctx.quadraticCurveTo(cx + W * 0.2, H * 0.29, cx + W * 0.05, H * 0.29);
      ctx.closePath();
      ctx.fill();
    }

    function currentPlacement(W, H) {
      const a = (st.mode === "camera" ? st.smooth : st.anchor) || defaultAnchor(W, H);
      const w = a.w * st.adj.k;
      return {
        x: a.x + st.adj.dx * W,
        y: a.y + st.adj.dy * H,
        w,
        rot: a.rot + (st.adj.rot * Math.PI) / 180
      };
    }

    function drawGarment(W, H) {
      if (!st.garment) return;
      const g = st.garment;
      const p = currentPlacement(W, H);
      const h = p.w * (g.naturalHeight / g.naturalWidth);
      ctx.save();
      ctx.globalAlpha = st.adj.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.shadowColor = "rgba(0,0,0,.35)";
      ctx.shadowBlur = Math.max(4, W * 0.012);
      ctx.shadowOffsetY = Math.max(2, W * 0.004);
      ctx.drawImage(g, -rule.ref[0] * p.w, -rule.ref[1] * h, p.w, h);
      ctx.restore();
    }

    function draw() {
      if (st.mode === "camera" && st.stream) return; // камера қосулы: сурет кадр сайын салынады
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      if (st.mode === "photo" && st.aiResult) {
        ctx.drawImage(st.aiResult, 0, 0, W, H);
        if (st.compare < 1 && st.photo) {
          // «Дейін»: түпнұсқа фото оң жақта (нәтиже жоғарыдан кеңейтілген болса, төменге тураланады)
          const s = W / st.photo.naturalWidth, ph = st.photo.naturalHeight * s, cx = Math.round(W * st.compare);
          ctx.save();
          ctx.beginPath();
          ctx.rect(cx, 0, W - cx, H);
          ctx.clip();
          ctx.fillStyle = "#181716";
          ctx.fillRect(cx, 0, W - cx, H);
          ctx.drawImage(st.photo, 0, H - ph, W, ph);
          ctx.restore();
          ctx.fillStyle = "#f5e11b";
          ctx.fillRect(cx - Math.max(1, W / 600), 0, Math.max(2, W / 300), H);
        }
        return;
      }
      if (st.mode === "photo" && st.photo) ctx.drawImage(st.photo, 0, 0, W, H);
      else drawPlaceholder(W, H);
      drawGarment(W, H);
    }

    /* ----- Фото режимі ----- */
    async function usePhoto(file) {
      if (!file || !/^image\//.test(file.type)) return;
      if (st.photoUrl) URL.revokeObjectURL(st.photoUrl);
      st.photoUrl = URL.createObjectURL(file);
      let img;
      try { img = await loadImage(st.photoUrl); } catch (e) { setStatus("Фото ашылмады."); return; }
      if (!st.alive) return;
      st.photo = img;
      clearAi();
      const max = 1400;
      const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.round(img.naturalWidth * r);
      canvas.height = Math.round(img.naturalHeight * r);
      stage.dataset.empty = "false";
      st.anchor = null;
      resetAdj();
      draw();
      syncAiBtn();
      autoFit();
    }

    async function autoFit() {
      resetAdj();
      if (st.mode === "camera") { st.smooth = null; return; }
      if (!st.photo) { st.anchor = null; draw(); return; }
      setStatus("Дене нүктелері анықталуда…");
      try {
        const lm = await loadPose("IMAGE");
        if (!st.alive || st.mode !== "photo") return;
        const res = lm.detect(canvasForDetect());
        const a = anchorFromPose(res.landmarks && res.landmarks[0], canvas.width, canvas.height, false);
        st.anchor = a;
        setStatus(a ? "Киім денеге орналастырылды. Қажет болса, сүйреп түзетіңіз." : "Адам табылмады: киімді қолмен орналастырыңыз.");
      } catch (e) {
        console.warn("MediaPipe:", e);
        st.anchor = null;
        setStatus("Модель жүктелмеді: киімді қолмен орналастырыңыз.");
      }
      draw();
    }

    // Анықтау үшін фото өзі (кенептегі киімсіз нұсқасы)
    function canvasForDetect() {
      const c = document.createElement("canvas");
      c.width = canvas.width; c.height = canvas.height;
      c.getContext("2d").drawImage(st.photo, 0, 0, c.width, c.height);
      return c;
    }

    /* ----- Камера режимі ----- */
    async function startCamera() {
      if (st.stream) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setStatus("Камера қолжетімсіз немесе рұқсат берілмеді."); return; }
      try {
        st.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) {
        setStatus("Камера қолжетімсіз немесе рұқсат берілмеді.");
        return;
      }
      if (!st.alive || st.mode !== "camera") { stopCamera(); return; }
      video.srcObject = st.stream;
      await video.play().catch(() => {});
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      stage.dataset.empty = "false";
      $('[data-act="cam-off"]').hidden = false;
      $('[data-act="snap"]').hidden = false;
      st.smooth = null;
      setStatus("Дене нүктелері анықталуда…");
      let lm = null;
      loadPose("VIDEO")
        .then((l) => { if (st.alive) { lm = l; setStatus(""); } })
        .catch((e) => { console.warn("MediaPipe:", e); setStatus("Модель жүктелмеді: киімді қолмен орналастырыңыз."); });

      const loop = () => {
        if (!st.stream || !st.alive) return;
        const W = canvas.width, H = canvas.height;
        ctx.save();
        ctx.translate(W, 0);
        ctx.scale(-1, 1); // айна сияқты
        ctx.drawImage(video, 0, 0, W, H);
        ctx.restore();
        if (lm && video.currentTime !== st.lastVideoTime) {
          st.lastVideoTime = video.currentTime;
          try {
            const res = lm.detectForVideo(video, performance.now());
            const a = anchorFromPose(res.landmarks && res.landmarks[0], W, H, true);
            if (a) {
              // Дірілдемеуі үшін тегістеу
              const s = st.smooth, k = 0.35;
              st.smooth = s
                ? { x: s.x + (a.x - s.x) * k, y: s.y + (a.y - s.y) * k, w: s.w + (a.w - s.w) * k, rot: s.rot + (a.rot - s.rot) * k }
                : a;
            }
          } catch (e) { /* бір кадр өткізілсе, оқасы жоқ */ }
        }
        drawGarment(W, H);
        st.raf = requestAnimationFrame(loop);
      };
      st.raf = requestAnimationFrame(loop);
    }

    function stopCamera() {
      cancelAnimationFrame(st.raf);
      st.raf = 0;
      if (st.stream) st.stream.getTracks().forEach((t) => t.stop());
      st.stream = null;
      video.srcObject = null;
      const off = $('[data-act="cam-off"]');
      if (off) off.hidden = true;
      const sn = $('[data-act="snap"]');
      if (sn) sn.hidden = true;
      if (st.mode === "camera") { stage.dataset.empty = "true"; canvas.width = 900; canvas.height = 1200; st.smooth = null; draw(); }
    }

    function setMode(mode) {
      if (st.mode === mode) return;
      st.mode = mode;
      root.querySelectorAll(".tos__tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
      root.querySelectorAll(".tos__empty").forEach((el) => { el.hidden = el.dataset.for !== mode; });
      root.querySelectorAll("[data-only]").forEach((el) => { el.hidden = el.dataset.only !== mode || ((el.dataset.act === "cam-off" || el.dataset.act === "snap") && !st.stream); });
      syncAiBtn();
      setStatus("");
      resetAdj();
      if (mode === "photo") {
        stopCamera();
        if (st.photo) {
          const r = Math.min(1, 1400 / Math.max(st.photo.naturalWidth, st.photo.naturalHeight));
          canvas.width = Math.round(st.photo.naturalWidth * r);
          canvas.height = Math.round(st.photo.naturalHeight * r);
        } else { canvas.width = 900; canvas.height = 1200; }
        stage.dataset.empty = String(!st.photo);
        draw();
      } else {
        stage.dataset.empty = "true";
        canvas.width = 900; canvas.height = 1200;
        draw();
      }
    }

    /* ----- Реттеу ----- */
    function syncRanges() {
      ranges.scale.value = Math.round(st.adj.k * 100);
      ranges.rot.value = Math.round(st.adj.rot);
      ranges.alpha.value = Math.round(st.adj.alpha * 100);
      ranges.scale.nextElementSibling.textContent = fmtPct(st.adj.k);
      ranges.rot.nextElementSibling.textContent = Math.round(st.adj.rot) + "°";
      ranges.alpha.nextElementSibling.textContent = fmtPct(st.adj.alpha);
    }
    function resetAdj() {
      st.adj = { dx: 0, dy: 0, k: 1, rot: 0, alpha: 1 };
      syncRanges();
    }
    Object.values(ranges).forEach((inp) => inp.addEventListener("input", () => {
      const v = Number(inp.value);
      if (inp.dataset.k === "scale") st.adj.k = v / 100;
      if (inp.dataset.k === "rot") st.adj.rot = v;
      if (inp.dataset.k === "alpha") st.adj.alpha = v / 100;
      syncRanges();
      draw();
    }));

    // Сүйреу (тышқан/саусақ) және екі саусақпен үлкейту
    const pointers = new Map();
    let pinch = null;
    const toCanvas = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { x: ((ev.clientX - r.left) / r.width) * canvas.width, y: ((ev.clientY - r.top) / r.height) * canvas.height };
    };
    canvas.addEventListener("pointerdown", (ev) => {
      if (!st.garment || st.aiResult) return;
      canvas.setPointerCapture(ev.pointerId);
      pointers.set(ev.pointerId, toCanvas(ev));
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: st.adj.k };
      }
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!pointers.has(ev.pointerId)) return;
      const prev = pointers.get(ev.pointerId);
      const cur = toCanvas(ev);
      pointers.set(ev.pointerId, cur);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        st.adj.k = Math.min(2.2, Math.max(0.4, pinch.k * (d / Math.max(1, pinch.d))));
      } else if (pointers.size === 1) {
        st.adj.dx += (cur.x - prev.x) / canvas.width;
        st.adj.dy += (cur.y - prev.y) / canvas.height;
      }
      syncRanges();
      draw();
    });
    const endPointer = (ev) => { pointers.delete(ev.pointerId); if (pointers.size < 2) pinch = null; };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("wheel", (ev) => {
      // Фото не камера жоқ кезде бетті айналдыруға кедергі жасамау
      if (!st.garment || stage.dataset.empty === "true") return;
      ev.preventDefault();
      st.adj.k = Math.min(2.2, Math.max(0.4, st.adj.k * (ev.deltaY < 0 ? 1.05 : 1 / 1.05)));
      syncRanges();
      draw();
    }, { passive: false });

    // Фото жүктеу: батырма және сүйреп әкелу
    root.querySelectorAll(".tos__file").forEach((inp) => inp.addEventListener("change", () => {
      if (st.mode !== "photo") setMode("photo");
      usePhoto(inp.files && inp.files[0]);
      inp.value = "";
    }));
    stage.addEventListener("dragover", (ev) => { if (st.mode === "photo") { ev.preventDefault(); stage.classList.add("is-drop"); } });
    stage.addEventListener("dragleave", () => stage.classList.remove("is-drop"));
    stage.addEventListener("drop", (ev) => {
      if (st.mode !== "photo") return;
      ev.preventDefault();
      stage.classList.remove("is-drop");
      usePhoto(ev.dataTransfer.files && ev.dataTransfer.files[0]);
    });

    root.addEventListener("click", (ev) => {
      const tab = ev.target.closest(".tos__tab");
      if (tab) return setMode(tab.dataset.mode);
      const b = ev.target.closest("[data-act]");
      if (!b) return;
      const act = b.dataset.act;
      if (act === "fit") autoFit();
      if (act === "reset") { resetAdj(); draw(); }
      if (act === "cam-on") startCamera();
      if (act === "cam-off") stopCamera();
      if (act === "save") save();
      if (act === "ai") runAi();
      if (act === "ai-back") { clearAi(); fitCanvasToPhoto(); draw(); }
      if (act === "ai-download") downloadAi();
      if (act === "snap") snap();
    });

    function save() {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `mura-${exhibit.id}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }, "image/png");
    }

    /* ----- Іске қосу ----- */
    draw();
    // Фонсыз бейнесі бар бірінші фото таңдалады
    loadCutIndex().then((index) => {
      const first = exhibit.photos.find((p) => index[p.replace(/^images\//, "").replace(/\.jpg$/i, "")]) || exhibit.photos[0];
      if (first) pickGarment(first);
    });
    buildViews();

    /* ----- ЖИ арқылы киіп көру (server/tryon.js → FASHN VTON 1.5) ----- */
    function syncAiBtn() {
      if (!aiOn) { aiBtn.hidden = true; return; }
      aiBtn.hidden = st.mode !== "photo";
      aiBtn.disabled = !st.photo || !st.garment || st.aiBusy;
    }
    function fitCanvasToPhoto() {
      if (!st.photo) return;
      const r = Math.min(1, 1400 / Math.max(st.photo.naturalWidth, st.photo.naturalHeight));
      canvas.width = Math.round(st.photo.naturalWidth * r);
      canvas.height = Math.round(st.photo.naturalHeight * r);
    }
    function clearAi() {
      st.aiResult = null;
      st.aiUrl = "";
      st.compare = 1;
      aiBack.hidden = true;
      aiDownload.hidden = true;
      compare.hidden = true;
      compare.querySelector("input").value = 100;
      syncAiBtn();
    }
    compare.querySelector("input").addEventListener("input", (ev) => {
      st.compare = Number(ev.target.value) / 100;
      draw();
    });
    // Камерадағы кадрды (айнадағыдай) фото ретінде алу: содан кейін ЖИ арқылы киіп көруге болады
    function snap() {
      if (!st.stream || !video.videoWidth) return;
      const c = document.createElement("canvas");
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      const x = c.getContext("2d");
      x.translate(c.width, 0);
      x.scale(-1, 1);
      x.drawImage(video, 0, 0);
      c.toBlob((b) => {
        if (!b) return;
        setMode("photo");
        usePhoto(new File([b], "camera.jpg", { type: "image/jpeg" }));
      }, "image/jpeg", 0.95);
    }
    async function downloadAi() {
      if (!st.aiUrl) return;
      const b = await fetch(st.aiUrl).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
      if (!b) return setStatus("Нәтиже серверде сақталмаған: қайта жасап көріңіз.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `mura-${exhibit.id}-tryon.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    // Сурет → JPEG dataURL (киім ақ фонда: FASHN «flat-lay» фотоны осылай күтеді)
    function toJpeg(img, maxSide, white, pad) {
      const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
      const r = Math.min(1, maxSide / Math.max(w0, h0));
      const w = Math.round(w0 * r), h = Math.round(h0 * r), p = pad ? Math.round(Math.max(w, h) * 0.06) : 0;
      const c = document.createElement("canvas");
      c.width = w + 2 * p; c.height = h + 2 * p;
      const x = c.getContext("2d");
      if (white) { x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); }
      x.drawImage(img, p, p, w, h);
      return c.toDataURL("image/jpeg", 0.95);
    }
    async function runAi() {
      if (!st.photo || !st.garment || st.aiBusy) return;
      st.aiBusy = true;
      syncAiBtn();
      const t0 = Date.now();
      progress.hidden = false;
      const tick = () => {
        const sec = Math.round((Date.now() - t0) / 1000);
        progress.value = Math.min(95, (sec / 150) * 100); // шамамен: әдетте 2–3 минут
        setStatus(`ЖИ киімді кигізуде… ${sec} с (әдетте 2–3 минут)`);
      };
      tick();
      try {
        const r = await fetch("api/tryon", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Движок 2400 px-ке дейінгі фотоны қабылдайды; киімді сервер экспонат id бойынша өзі алады
          body: JSON.stringify({ person: toJpeg(st.photo, 2400, false, false), exhibitId: exhibit.id, photoKey: st.garmentKey })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.id) throw new Error(j.error || "start");
        let s = { status: "queued" };
        while (st.alive && s.status !== "completed" && s.status !== "failed") {
          await new Promise((ok) => setTimeout(ok, 3000));
          if (!st.alive) return;
          tick();
          const q = await fetch(`api/tryon/jobs/${j.id}`);
          s = await q.json().catch(() => ({ status: "failed" }));
          if (!q.ok) throw new Error(s.error || "status");
          if (Date.now() - t0 > 12 * 60 * 1000) throw new Error("timeout");
        }
        if (!st.alive) return;
        if (s.status !== "completed") throw new Error(s.error || "failed");
        st.aiUrl = `api/tryon/jobs/${j.id}/result`;
        const img = await loadImage(st.aiUrl);
        if (!st.alive) return;
        st.aiResult = img;
        // Нәтиже кішірейтілмейді: «Суретті сақтау» толық өлшемді (2400 px-ке дейін) файл береді
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        aiBack.hidden = false;
        aiDownload.hidden = false;
        compare.hidden = false;
        st.compare = 1;
        setStatus("Дайын! Бұл — ЖИ жасаған сурет: киім пішіні мен өрнегі түпнұсқадан сәл өзгеше болуы мүмкін.");
        draw();
      } catch (e) {
        const m = String(e && e.message);
        setStatus(m === "pose" ? "Фотода бет пен дене (аяқ киім үшін — табан) толық көрінуі керек: басқа фото таңдаңыз."
          : m === "busy" || m === "limit" || m === "queue" ? "Сұраныс тым көп: біраз күтіп, қайталап көріңіз."
          : "ЖИ сервері қазір қолжетімсіз: жылдам қабаттастыруды пайдаланыңыз.");
      } finally {
        progress.hidden = true;
        st.aiBusy = false;
        syncAiBtn();
      }
    }

    // Беттен кеткенде камера мен жадты босату
    return function cleanup() {
      st.alive = false;
      stopCamera();
      if (st.photoUrl) URL.revokeObjectURL(st.photoUrl);
    };
  }

  window.MuraTryOn = { mount };
})();
