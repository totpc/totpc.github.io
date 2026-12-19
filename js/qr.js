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
  function fromSource(src, w, h, max = 1280, attempt = 'attemptBoth') {
    const k = Math.min(1, max / Math.max(w, h)); work.width = Math.round(w * k); work.height = Math.round(h * k);
    wctx.drawImage(src, 0, 0, work.width, work.height);
    const img = wctx.getImageData(0, 0, work.width, work.height);
    const r = jsQR(img.data, img.width, img.height, { inversionAttempts: attempt });
    return r ? r.data : null;
  }
  async function decode(src, w, h, opts = {}) {
    const d = await native();
    if (d) { try { const r = await d.detect(src); if (r.length) return r[0].rawValue; } catch { /* fall back */ } }
    return fromSource(src, w, h, opts.max, opts.attempt);
  }
  async function fromFile(file) {
    const bmp = await createImageBitmap(file);
    try {
      return (await decode(bmp, bmp.width, bmp.height, { max: 1600 })) ||
        fromSource(bmp, bmp.width, bmp.height, 800) || fromSource(bmp, bmp.width, bmp.height, 2400);
    } finally { bmp.close && bmp.close(); }
  }

  // Camera: start(video, onText) resolves once the stream plays; stop() releases it.
  function camera() {
    let stream = null, live = false, t = 0, n = 0;
    async function loop(video, onText) {
      if (!live) return;
      if (video.readyState >= 2 && video.videoWidth) {
        // Every third frame also tries light-on-dark codes (e.g. a phone screen in dark mode).
        const text = await decode(video, video.videoWidth, video.videoHeight, { max: 960, attempt: ++n % 3 ? 'dontInvert' : 'onlyInvert' });
        if (live && text) { stop(); onText(text); return; }
      }
      if (live) t = setTimeout(() => loop(video, onText), 120);
    }
    async function start(video, onText) {
      stop();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      live = true; video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true;
      await video.play();
      loop(video, onText);
    }
    function stop() {
      live = false; clearTimeout(t);
      if (stream) { for (const tr of stream.getTracks()) tr.stop(); stream = null; }
    }
    return { start, stop, get live() { return live; } };
  }
  const canCamera = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && globalThis.isSecureContext !== false;

  return { make, svg, canvas, fromFile, camera, canCamera, fromSource };
})();
