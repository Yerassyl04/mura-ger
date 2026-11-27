/*
 * MURA — «Тыңдап тану»: микрофоннан жазу және 11 025 Гц-ке ауыстыру.
 * Саусақ ізі js/fingerprint.js-те есептеледі, серверге тек хештер жіберіледі (POST /api/identify).
 */
(function (root) {
  "use strict";

  // Микрофонды қосу. Қайтарады: { snapshot() → { samples, sr }, seconds(), stop() }
  async function startRecorder(onLevel) {
    const stream = await navigator.mediaDevices.getUserMedia({
      // Шуды басу мен жаңғырықты өшіру музыканы бұзады
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    const Ctx = root.AudioContext || root.webkitAudioContext;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let len = 0, stopped = false;
    proc.onaudioprocess = (ev) => {
      const d = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(d));
      len += d.length;
      if (onLevel) {
        let e = 0;
        for (let i = 0; i < d.length; i++) e += d[i] * d[i];
        onLevel(Math.min(1, Math.sqrt(e / d.length) * 6));
      }
    };
    src.connect(proc);
    proc.connect(ctx.destination);
    const sr = ctx.sampleRate;
    return {
      seconds: () => len / sr,
      snapshot() {
        const out = new Float32Array(len);
        let o = 0;
        for (const c of chunks) { out.set(c, o); o += c.length; }
        return { samples: out, sr };
      },
      stop() {
        if (stopped) return;
        stopped = true;
        proc.disconnect(); src.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
      }
    };
  }

  const HALF = 31;
  const FIR = (() => {
    const fc = 5000 / 22050, h = [];
    let sum = 0;
    for (let n = -HALF; n <= HALF; n++) {
      const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
      const w = 0.54 + 0.46 * Math.cos((Math.PI * n) / HALF);
      h.push(sinc * w);
      sum += sinc * w;
    }
    return Float32Array.from(h, (v) => v / sum);
  })();

  // Кез келген жиіліктен 11 025 Гц-ке: браузердің ресемплері 22 050 Гц-ке, сосын екі есе сирету
  // (кейбір браузерлер OfflineAudioContext-те 22 050 Гц-тен төмен жиілікті қолдамайды)
  async function to11k(samples, sr) {
    const Off = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    const n = Math.ceil((samples.length * 22050) / sr);
    const ctx = new Off(1, n, 22050);
    const buf = ctx.createBuffer(1, samples.length, sr);
    buf.getChannelData(0).set(samples);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(ctx.destination);
    s.start();
    const y = (await ctx.startRendering()).getChannelData(0);
    // 22 050 → 11 025: 5 кГц-тен жоғарысын кесетін FIR сүзгі (63 коэффициент), сосын әр екінші үлгі
    const out = new Float32Array(y.length >> 1);
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      for (let k = 0; k < FIR.length; k++) {
        const j = 2 * i + k - HALF;
        if (j >= 0 && j < y.length) s += FIR[k] * y[j];
      }
      out[i] = s;
    }
    return out;
  }

  root.Listen = { startRecorder, to11k };
})(window);
