/*
 * MURA — виртуалды киіп көру (сызбалық үлгі).
 * Фото тек браузерде, <canvas> ішінде өңделеді: ешқандай желілік сұраныс жіберілмейді.
 * Киім SVG бейнесі фотоның үстіне қабат ретінде салынады; өлшемін, орнын,
 * бұрышын және мөлдірлігін қолданушы өзі реттейді.
 */
(function () {
  const ASPECT = 500 / 400; // киім бейнесінің биіктігі / ені

  function loadSvg(svg) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }

  function drawPlaceholder(ctx, W, H) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#2e2b28");
    bg.addColorStop(1, "#181716");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // тұлға сұлбасы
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
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.font = `500 ${Math.round(W * 0.028)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("Үлгі сұлба · өз фотоңызды жүктеңіз", cx, H - W * 0.04);
  }

  function mount(root, opts) {
    const items = opts.items;
    const canvas = root.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const stage = root.querySelector(".stage");
    const fileInput = root.querySelector("#photoInput");
    const els = {
      scale: root.querySelector("#rScale"),
      rot: root.querySelector("#rRot"),
      alpha: root.querySelector("#rAlpha"),
      scaleOut: root.querySelector("#oScale"),
      rotOut: root.querySelector("#oRot"),
      alphaOut: root.querySelector("#oAlpha"),
      download: root.querySelector("#btnDownload"),
      removePhoto: root.querySelector("#btnRemove")
    };

    const state = { photo: null, photoUrl: null, garmentId: null, img: null, x: 0.5, y: 0.6, scale: 0.9, rot: 0, alpha: 1 };
    const cache = {};
    let raf = 0;

    function sizeCanvas() {
      if (state.photo) {
        const max = 1400;
        const r = Math.min(1, max / Math.max(state.photo.naturalWidth, state.photo.naturalHeight));
        canvas.width = Math.round(state.photo.naturalWidth * r);
        canvas.height = Math.round(state.photo.naturalHeight * r);
      } else {
        canvas.width = 900;
        canvas.height = 1200;
      }
    }

    function draw() {
      raf = 0;
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      if (state.photo) ctx.drawImage(state.photo, 0, 0, W, H);
      else drawPlaceholder(ctx, W, H);
      if (state.img) {
        const w = state.scale * Math.min(W, H * 0.9);
        const h = w * ASPECT;
        ctx.save();
        ctx.globalAlpha = state.alpha;
        ctx.translate(state.x * W, state.y * H);
        ctx.rotate((state.rot * Math.PI) / 180);
        ctx.shadowColor = "rgba(0,0,0,.35)";
        ctx.shadowBlur = W * 0.015;
        ctx.drawImage(state.img, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };

    function syncOutputs() {
      els.scale.value = Math.round(state.scale * 100);
      els.rot.value = state.rot;
      els.alpha.value = Math.round(state.alpha * 100);
      els.scaleOut.textContent = Math.round(state.scale * 100) + "%";
      els.rotOut.textContent = state.rot + "°";
      els.alphaOut.textContent = Math.round(state.alpha * 100) + "%";
    }

    function applyDefaults() {
      const it = items.find((i) => i.id === state.garmentId);
      const d = (it && it.tryon) || { x: 0.5, y: 0.6, scale: 0.9 };
      state.x = d.x; state.y = d.y; state.scale = d.scale; state.rot = 0; state.alpha = 1;
      syncOutputs();
    }

    async function selectGarment(id) {
      state.garmentId = id;
      root.querySelectorAll(".garment-opt").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === id)));
      if (!cache[id]) cache[id] = await loadSvg(window.MURA_ART.render(id));
      state.img = cache[id];
      applyDefaults();
      schedule();
      if (opts.onSelect) opts.onSelect(id);
    }

    function setPhoto(file) {
      if (!file || !file.type || !file.type.startsWith("image/")) {
        opts.toast && opts.toast("Сурет файлын таңдаңыз (JPG, PNG, WEBP)");
        return;
      }
      if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
      const url = URL.createObjectURL(file); // жергілікті сілтеме — файл құрылғыдан шықпайды
      const img = new Image();
      img.onload = () => {
        state.photo = img;
        state.photoUrl = url;
        sizeCanvas();
        schedule();
        els.download.disabled = false;
        els.removePhoto.hidden = false;
        opts.toast && opts.toast("Фото жүктелді. Киімді сүйреп орналастырыңыз");
      };
      img.onerror = () => opts.toast && opts.toast("Бұл суретті ашу мүмкін болмады");
      img.src = url;
    }

    function removePhoto() {
      if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
      state.photo = null;
      state.photoUrl = null;
      fileInput.value = "";
      sizeCanvas();
      schedule();
      els.download.disabled = true;
      els.removePhoto.hidden = true;
    }

    // --- Басқару элементтері ---
    fileInput.addEventListener("change", () => setPhoto(fileInput.files[0]));
    els.removePhoto.addEventListener("click", removePhoto);
    root.querySelectorAll(".garment-opt").forEach((b) => b.addEventListener("click", () => selectGarment(b.dataset.id)));
    els.scale.addEventListener("input", () => { state.scale = els.scale.value / 100; syncOutputs(); schedule(); });
    els.rot.addEventListener("input", () => { state.rot = Number(els.rot.value); syncOutputs(); schedule(); });
    els.alpha.addEventListener("input", () => { state.alpha = els.alpha.value / 100; syncOutputs(); schedule(); });
    root.querySelector("#btnReset").addEventListener("click", () => { applyDefaults(); schedule(); });

    const nudge = (dx, dy) => { state.x += dx; state.y += dy; schedule(); };
    root.querySelectorAll(".nudge button").forEach((b) =>
      b.addEventListener("click", () => {
        const s = 0.01;
        ({ up: () => nudge(0, -s), down: () => nudge(0, s), left: () => nudge(-s, 0), right: () => nudge(s, 0) })[b.dataset.dir]();
      })
    );

    els.download.addEventListener("click", () => {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `mura-${state.garmentId || "kiim"}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }, "image/png");
    });

    // --- Сүйреу (тінтуір мен сенсор) және екі саусақпен үлкейту ---
    const pointers = new Map();
    let last = null, pinch0 = null;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.classList.add("is-dragging");
      last = { x: e.clientX, y: e.clientY };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), s: state.scale };
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const rect = canvas.getBoundingClientRect();
      if (pointers.size === 2 && pinch0) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        state.scale = Math.min(2.5, Math.max(0.2, pinch0.s * (d / pinch0.d)));
        syncOutputs();
      } else if (last) {
        state.x += (e.clientX - last.x) / rect.width;
        state.y += (e.clientY - last.y) / rect.height;
        last = { x: e.clientX, y: e.clientY };
      }
      schedule();
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch0 = null;
      if (pointers.size === 0) { last = null; canvas.classList.remove("is-dragging"); }
      else { const p = [...pointers.values()][0]; last = { x: p.x, y: p.y }; }
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      state.scale = Math.min(2.5, Math.max(0.2, state.scale * (e.deltaY < 0 ? 1.05 : 0.95)));
      syncOutputs();
      schedule();
    }, { passive: false });
    canvas.addEventListener("keydown", (e) => {
      const s = e.shiftKey ? 0.04 : 0.01;
      const map = { ArrowUp: [0, -s], ArrowDown: [0, s], ArrowLeft: [-s, 0], ArrowRight: [s, 0] };
      if (map[e.key]) { e.preventDefault(); nudge(...map[e.key]); }
      if (e.key === "+" || e.key === "=") { state.scale = Math.min(2.5, state.scale * 1.05); syncOutputs(); schedule(); }
      if (e.key === "-") { state.scale = Math.max(0.2, state.scale * 0.95); syncOutputs(); schedule(); }
    });

    // --- Суретті сахнаға тастау ---
    ["dragenter", "dragover"].forEach((t) => stage.addEventListener(t, (e) => { e.preventDefault(); stage.classList.add("is-drop"); }));
    ["dragleave", "drop"].forEach((t) => stage.addEventListener(t, (e) => { e.preventDefault(); stage.classList.remove("is-drop"); }));
    stage.addEventListener("drop", (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) setPhoto(f); });

    sizeCanvas();
    selectGarment(opts.initial || items[0].id);

    // Беттен кеткенде жадыдағы фотоны босату
    return function destroy() {
      if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
      if (raf) cancelAnimationFrame(raf);
    };
  }

  window.MURA_TRYON = { mount };
})();
