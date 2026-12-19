// QR make + scan, entirely on this device. Uses the vendored qrcode-generator and jsQR.
// The camera picture never leaves the page: frames are drawn to an off-screen canvas and decoded here.
'use strict';
const QR = (() => {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const QUIET = 4;

  function make(text, ecl = 'M') {
    const q = qrcode(0, ecl); q.addData(text, 'Byte'); q.make();
    const n = q.getModuleCount();
    return { n, dark: (r, c) => q.isDark(r, c) };
  }
  function svg(text, ecl) {
    const m = make(text, ecl), size = m.n + QUIET * 2, NS = 'http://www.w3.org/2000/svg';
    let d = '';
    for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) if (m.dark(r, c)) d += 'M' + (c + QUIET) + ' ' + (r + QUIET) + 'h1v1h-1z';
    const el = document.createElementNS(NS, 'svg');
    el.setAttribute('viewBox', '0 0 ' + size + ' ' + size); el.setAttribute('shape-rendering', 'crispEdges');
    el.setAttribute('role', 'img');
    const bg = document.createElementNS(NS, 'rect'); bg.setAttribute('width', size); bg.setAttribute('height', size); bg.setAttribute('fill', '#fff');
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', '#000');
    el.append(bg, p);
    return el;
  }
  function canvas(text, ecl, scale = 8) {
    const m = make(text, ecl), size = (m.n + QUIET * 2) * scale;
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.fillStyle = '#000';
    for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) if (m.dark(r, c)) g.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale);
    return cv;
  }

  // ---- scanning ----
  let detector = null;
  async function native() {
    if (detector !== null) return detector || null;
    detector = false;
    try {
      if ('BarcodeDetector' in globalThis && (await BarcodeDetector.getSupportedFormats()).includes('qr_code'))
        detector = new BarcodeDetector({ formats: ['qr_code'] });
    } catch { detector = false; }
    return detector || null;
  }
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  // One jsQR pass. crop < 1 takes a centred square (the viewfinder area); max caps the longest side;
  // pre is a slight blur that tames sensor noise, which jsQR's binariser is sensitive to at full resolution.
  function pass(src, w, h, { crop = 1, max = 1280, pre = 0, attempt = 'dontInvert' } = {}) {
    let sx = 0, sy = 0, sw = w, sh = h;
    if (crop < 1) { sw = sh = Math.round(Math.min(w, h) * crop); sx = Math.round((w - sw) / 2); sy = Math.round((h - sh) / 2); }
    const k = Math.min(1, max / Math.max(sw, sh));
    work.width = Math.max(1, Math.round(sw * k)); work.height = Math.max(1, Math.round(sh * k));
    wctx.filter = pre ? 'blur(' + pre + 'px)' : 'none';
    wctx.drawImage(src, sx, sy, sw, sh, 0, 0, work.width, work.height);
    wctx.filter = 'none';
    const img = wctx.getImageData(0, 0, work.width, work.height);
    // jsQR throws on some noisy frames (a bug in its finder-pattern locator); treat that as "not found".
    let r = null; try { r = jsQR(img.data, img.width, img.height, { inversionAttempts: attempt }); } catch { r = null; }
    return r ? r.data : null;
  }
  // Camera frames rotate through these, so a hard code gets several kinds of attempt within a second.
  const FRAME_PASSES = [
    { crop: 0.9, max: 1200, pre: 0.5 },
    { crop: 1, max: 960 },
    { crop: 0.9, max: 1200, pre: 0.9 },
    { crop: 1, max: 1600, pre: 0.6 },
  ];
  // An image file gets all of them at once (time matters less than success).
  const FILE_PASSES = [
    { crop: 1, max: 1600, pre: 0.5 }, { crop: 1, max: 960 }, { crop: 1, max: 1200, pre: 0.8 },
    { crop: 0.9, max: 1400, pre: 0.6 }, { crop: 1, max: 2400, pre: 1 }, { crop: 1, max: 1600 }, { crop: 1, max: 640 },
  ];
  async function nativeDetect(src) {
    const d = await native(); if (!d) return null;
    try { const r = await d.detect(src); return r.length ? r[0].rawValue : null; } catch { return null; }
  }
  async function fromFile(file) {
    const bmp = await createImageBitmap(file);
    try {
      const n = await nativeDetect(bmp); if (n) return n;
      for (const p of FILE_PASSES) { const t = pass(bmp, bmp.width, bmp.height, { ...p, attempt: 'attemptBoth' }); if (t) return t; }
      return null;
    } finally { bmp.close && bmp.close(); }
  }
  // Decode one camera frame; n is the frame number, used to pick the pass.
  async function frame(src, w, h, n) {
    if (n % 2 === 0) { const t = await nativeDetect(src); if (t) return t; }
    // Every fifth frame looks for light-on-dark codes (e.g. a phone screen in dark mode).
    return pass(src, w, h, { ...FRAME_PASSES[n % FRAME_PASSES.length], attempt: n % 5 === 4 ? 'onlyInvert' : 'dontInvert' });
  }

  // Camera: start(video, onText) resolves once the stream plays; stop() releases it.
  function camera() {
    let stream = null, live = false, t = 0, n = 0;
    async function loop(video, onText) {
      if (!live) return;
      let text = null;
      try { if (video.readyState >= 2 && video.videoWidth) text = await frame(video, video.videoWidth, video.videoHeight, n++); }
      catch { text = null; } // a bad frame must never stop the scanner
      if (live && text) { stop(); onText(text); return; }
      if (live) t = setTimeout(() => loop(video, onText), 60);
    }
    async function start(video, onText) {
      stop();
      const want = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } };
      try { stream = await navigator.mediaDevices.getUserMedia({ video: want, audio: false }); }
      catch (e) { if (e && e.name === 'OverconstrainedError') stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); else throw e; }
      live = true; video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true;
      await video.play();
      // Ask for continuous autofocus where the browser supports it; ignored elsewhere.
      try { const tr = stream.getVideoTracks()[0], c = tr.getCapabilities && tr.getCapabilities();
        if (c && c.focusMode && c.focusMode.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* optional */ }
      loop(video, onText);
    }
    function stop() {
      live = false; clearTimeout(t);
      if (stream) { for (const tr of stream.getTracks()) tr.stop(); stream = null; }
    }
    return { start, stop, get live() { return live; } };
  }
  // Card backups: error correction M while the code stays moderate; past that, L keeps the modules
  // large enough for phone cameras to read (measured: about twice the success rate for a full card).
  const cardEcl = text => make(text, 'M').n > 81 ? 'L' : 'M';
  const canCamera = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && globalThis.isSecureContext !== false;

  return { make, svg, canvas, fromFile, camera, canCamera, cardEcl, pass, frame, FRAME_PASSES };
})();
