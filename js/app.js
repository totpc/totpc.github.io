'use strict';
{
  const T = TOTPCARD, $ = id => document.getElementById(id);
  const LOCK_MS = 180000, R = 16, C = 2 * Math.PI * R;
  let state = null, timer = 0;

  const say = (el, text, kind) => { el.textContent = text; el.className = 'msg' + (kind ? ' ' + kind : ''); };
  const flash = (btn, text) => { const o = btn.dataset.o || (btn.dataset.o = btn.textContent); btn.textContent = text; setTimeout(() => { btn.textContent = o; }, 1500); };
  async function copy(text, btn, fallbackEl) {
    try { await navigator.clipboard.writeText(text); flash(btn, 'Copied'); }
    catch { if (fallbackEl) { fallbackEl.focus(); fallbackEl.select(); } flash(btn, 'Copy manually'); }
  }
  const group = c => c.length === 8 ? c.slice(0, 4) + ' ' + c.slice(4) : c.slice(0, 3) + ' ' + c.slice(3);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  function fitList(ul, chars) {
    ul.replaceChildren(...T.CARDS.map(([n, cap]) => {
      const li = document.createElement('li'), ok = T.ndefBytes(chars) <= cap;
      li.className = ok ? 'yes' : 'no'; li.textContent = n + (ok ? ' ✓' : ' ✗'); return li;
    }));
    return T.CARDS.some(([, cap]) => T.ndefBytes(chars) <= cap);
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

  // ---- tabs ----
  const TABS = ['Q', 'D', 'E'];
  function tab(which) {
    for (const k of TABS) { const on = k === which; $('t' + k).setAttribute('aria-selected', on); $('t' + k).tabIndex = on ? 0 : -1; $('p' + k).hidden = !on; }
  }
  for (const k of TABS) $('t' + k).addEventListener('click', () => tab(k));
  document.querySelector('.seg').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = TABS.findIndex(k => $('t' + k).getAttribute('aria-selected') === 'true');
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]; tab(next); $('t' + next).focus();
  });
  const mmss = ms => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  // ---- live code list, shared by Unlock and Codes ----
  const QR_ICON = 'M3 3h8v8H3zm2 2v4h4V5zm8-2h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zm8-2h3v3h-3zm3 3h2v2h-2zm2-3h3v3h-3zm-5 5h3v3h-3zm5 0h3v3h-3z';
  function renderList(ul, accts) {
    ul.replaceChildren(...accts.map(a => {
      const li = document.createElement('li'), nm = document.createElement('div'), acts = document.createElement('div');
      const btn = document.createElement('button'), ring = document.createElement('div'), sec = document.createElement('span');
      const sv = svgEl('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' });
      const fg = svgEl('circle', { class: 'fg', cx: 20, cy: 20, r: R, 'stroke-dasharray': C.toFixed(2) });
      sv.append(svgEl('circle', { class: 'bg', cx: 20, cy: 20, r: R }), fg); ring.className = 'ring'; ring.append(sv, sec);
      ring.title = 'Seconds until the code changes';
      const q = document.createElement('button'); q.className = 'ghost qrbtn'; q.title = 'Show QR to add this account to an authenticator app';
      q.setAttribute('aria-label', 'QR for ' + a.name); const qs = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }); qs.append(svgEl('path', { d: QR_ICON })); q.append(qs);
      q.addEventListener('click', () => openExport(a));
      nm.className = 'nm'; nm.textContent = a.name; btn.className = 'cd'; btn.title = 'Tap to copy';
      btn.addEventListener('click', () => copy(btn.textContent.replace(/\s/g, ''), btn));
      acts.className = 'acts'; acts.append(ring, q); li.append(nm, acts, btn);
      a.el = { btn, sec, fg, ring }; return li;
    }));
  }
  // Refresh codes and rings. alive() says whether this list is still shown (it may be wiped while a code is computed).
  async function updateList(accts, now, alive) {
    for (const a of accts) {
      const c = Math.floor(now / 1000 / a.period);
      if (a.last !== c) { a.last = c; const v = group(await T.code(a, now)); if (!alive()) return; a.el.btn.textContent = v; a.el.btn.setAttribute('aria-label', a.name + ' code ' + v + ', tap to copy'); }
      const rem = a.period - (now / 1000) % a.period;
      a.el.fg.style.strokeDashoffset = (C * (1 - rem / a.period)).toFixed(2);
      a.el.ring.classList.toggle('low', rem < 6);
      a.el.sec.textContent = Math.ceil(rem);
    }
  }

  // ---- unlock ----
  function lock(msg) {
    clearInterval(timer); state = null;
    $('codes').replaceChildren(); $('txt').textContent = ''; $('otherTxt').textContent = '';
    $('txtBox').open = false; $('out').hidden = true; $('dPw').value = '';
    closeExport();
    say($('dMsg'), msg || '', '');
  }
  async function tick() {
    if (!state) return;
    const now = Date.now(), left = state.lockAt - now;
    if (left <= 0) return lock('Locked automatically after 3 minutes.');
    $('lockIn').textContent = 'Locks in ' + mmss(left);
    const st = state; await updateList(st.accts, now, () => state === st);
  }
  function show(text) {
    const p = T.parse(text);
    state = { ...p, text, lockAt: Date.now() + LOCK_MS };
    renderList($('codes'), p.accts);
    $('other').hidden = !p.other.length; $('otherTxt').textContent = p.other.join('\n');
    $('txt').textContent = text; $('out').hidden = false;
    say($('dMsg'), p.accts.length ? '' : 'No TOTP accounts recognised. The text is below.', '');
    clearInterval(timer); timer = setInterval(tick, 1000); tick();
  }
  $('dGo').addEventListener('click', async () => {
    const card = $('dIn').value, pw = $('dPw').value;
    if (!card.trim()) return say($('dMsg'), 'Paste or scan the card text.', 'err');
    if (!pw) return say($('dMsg'), 'Enter the passphrase.', 'err');
    const b = $('dGo'); b.disabled = true; say($('dMsg'), 'Checking passphrase…', '');
    try { const text = await T.unseal(card, pw); $('dPw').value = ''; show(text); }
    catch (e) { lock(); say($('dMsg'), e.message === 'format' ? "This doesn't look like card text. It should start with T1." : 'Wrong passphrase, or the card text is incomplete.', 'err'); }
    finally { b.disabled = false; }
  });
  $('dPw').addEventListener('keydown', e => { if (e.key === 'Enter') $('dGo').click(); });
  $('lock').addEventListener('click', () => lock('Locked.'));
  $('copyTxt').addEventListener('click', e => state && copy(state.text, e.currentTarget));
  $('edit').addEventListener('click', () => {
    if (!state) return;
    $('eIn').value = state.text; lock(''); tab('E'); live(); $('eIn').focus();
  });

  // ---- codes from a bare secret (no card, no passphrase) ----
  let quick = null, qTimer = 0, qDebounce = 0;
  function qClear(msg) {
    clearInterval(qTimer); clearTimeout(qDebounce); quick = null;
    $('qCodes').replaceChildren(); $('qOut').hidden = true; $('qIn').value = ''; closeExport();
    say($('qMsg'), msg || '', '');
  }
  async function qTick() {
    if (!quick) return;
    const now = Date.now(), left = quick.clearAt - now;
    if (left <= 0) return qClear('Cleared automatically after 3 minutes.');
    $('qLockIn').textContent = 'Clears in ' + mmss(left);
    const st = quick; await updateList(st.accts, now, () => quick === st);
  }
  function qRender() {
    const text = $('qIn').value;
    clearInterval(qTimer); quick = null; closeExport();
    if (!text.trim()) { $('qCodes').replaceChildren(); $('qOut').hidden = true; say($('qMsg'), ''); return; }
    const p = T.parse(text, qDef());
    quick = { accts: p.accts, clearAt: Date.now() + LOCK_MS };
    renderList($('qCodes'), p.accts); $('qOut').hidden = !p.accts.length;
    say($('qMsg'), p.other.length ? plural(p.other.length, 'line is', 'lines are') + ' not a valid secret (letters A–Z and digits 2–7, at least 16).' : '', p.other.length ? 'err' : '');
    if (p.accts.length) { qTimer = setInterval(qTick, 1000); qTick(); }
  }
  const qDef = () => ({ alg: $('qAlg').value, digits: +$('qDig').value, period: +$('qPer').value });
  $('qIn').addEventListener('input', () => { clearTimeout(qDebounce); qDebounce = setTimeout(qRender, 250); });
  for (const id of ['qAlg', 'qPer', 'qDig']) $(id).addEventListener('change', qRender);
  $('qClear').addEventListener('click', () => qClear('Cleared.'));
  $('qSave').addEventListener('click', () => {
    let text = $('qIn').value.trim(); if (!text) return;
    // Non-default settings must travel with the key: write those keys as otpauth:// links.
    const d = qDef();
    if (d.alg !== 'SHA-1' || d.digits !== 6 || d.period !== 30) {
      const conv = new Map(T.parse(text, d).accts.filter(a => a.plain).map(a => [a.line, T.toUri(a)]));
      text = text.split(/\r?\n/).map(l => conv.get(l.trim()) || l).join('\n');
    }
    const cur = $('eIn').value.replace(/\s+$/, '');
    $('eIn').value = (cur ? cur + '\n' : '') + text; qClear(''); tab('E'); clearResult(); live(); $('ePw').focus();
    say($('eMsg'), 'Secrets moved here. Choose a passphrase and encrypt.', 'ok');
  });

  // account → authenticator app
  function openExport(a) {
    $('expQr').replaceChildren(QR.svg(T.toUri(a), 'M')); $('expName').textContent = a.name;
    $('exp').showModal();
  }
  function closeExport() { $('expQr').replaceChildren(); $('expName').textContent = ''; if ($('exp').open) $('exp').close(); }
  $('expClose').addEventListener('click', closeExport);
  $('exp').addEventListener('close', () => { $('expQr').replaceChildren(); $('expName').textContent = ''; });

  // ---- create ----
  function live() {
    const text = $('eIn').value.trim();
    if (!text) { $('eInfo').textContent = ''; $('fitLive').replaceChildren(); return; }
    const p = T.parse(text), chars = T.cardChars(T.bytes(text));
    $('eInfo').textContent = plural(p.accts.length, 'TOTP account', 'TOTP accounts') +
      (p.other.length ? ', ' + plural(p.other.length, 'line of text', 'lines of text') : '') + ' · ≈ ' + chars + ' characters on the card';
    fitList($('fitLive'), chars);
  }
  function clearResult() { $('eOut').hidden = true; $('ct').value = ''; $('ctQr').replaceChildren(); $('sheetQr').replaceChildren(); $('sheetTxt').textContent = ''; }
  $('eIn').addEventListener('input', () => { live(); clearResult(); });
  $('compact').addEventListener('click', () => { $('eIn').value = T.compact($('eIn').value); live(); });
  $('eGo').addEventListener('click', async () => {
    const text = $('eIn').value.trim(), pw = $('ePw').value, m = $('eMsg');
    clearResult();
    if (!text) return say(m, 'Add at least one secret.', 'err');
    if (T.normPw(pw).length < 16) return say(m, 'The passphrase needs at least 16 characters.', 'err');
    if (T.normPw(pw) !== T.normPw($('ePw2').value)) return say(m, "The passphrases don't match.", 'err');
    const b = $('eGo'); b.disabled = true; say(m, 'Encrypting and verifying…', '');
    try {
      const ct = await T.seal(text, pw);
      if (await T.unseal(ct, pw) !== text) throw new Error('verify');
      const fits = fitList($('fitOut'), ct.length);
      $('ct').value = ct; $('ctQr').replaceChildren(QR.svg(ct, QR.cardEcl(ct))); $('eOut').hidden = false;
      $('eIn').value = ''; $('ePw').value = ''; $('ePw2').value = ''; live();
      say(m, fits ? 'Done. Verified: the text decrypts correctly. Secrets and passphrase were cleared from the page.'
        : 'Encrypted, but too long for one card (' + ct.length + ' characters, about 873 max on NTAG216). The QR backup still works. To use a card, shorten the otpauth links or split accounts across two cards.', fits ? 'ok' : 'err');
    } catch { say(m, 'Encryption failed. Nothing was saved.', 'err'); }
    finally { b.disabled = false; }
  });
  $('copyCt').addEventListener('click', e => copy($('ct').value, e.currentTarget, $('ct')));
  $('dlQr').addEventListener('click', () => {
    const ct = $('ct').value; if (!ct) return;
    QR.canvas(ct, QR.cardEcl(ct), 8).toBlob(blob => {
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = 'totp-card-backup.png'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/png');
  });
  $('printQr').addEventListener('click', () => {
    const ct = $('ct').value; if (!ct) return;
    $('sheetQr').replaceChildren(QR.svg(ct, QR.cardEcl(ct))); $('sheetTxt').textContent = ct;
    $('sheetDate').textContent = 'Written ' + new Date().toISOString().slice(0, 10);
    document.body.classList.add('printing'); window.print();
  });
  addEventListener('afterprint', () => { document.body.classList.remove('printing'); $('sheetQr').replaceChildren(); $('sheetTxt').textContent = ''; });

  // ---- scanning ----
  const cam = QR.camera();
  let target = 'unlock';
  function handleScan(text) {
    if (T.isCard(text)) {
      const t = text.replace(/\s+/g, '').match(/T1\.[A-Za-z0-9_-]+/)[0];
      lock(''); $('dIn').value = t; tab('D'); say($('dMsg'), 'Card text scanned. Enter the passphrase.', 'ok'); $('dPw').focus();
      return true;
    }
    const r = T.scannedToLines(text);
    if (r && r.lines.length && target === 'quick') {
      const cur = $('qIn').value.replace(/\s+$/, '');
      $('qIn').value = (cur ? cur + '\n' : '') + r.lines.join('\n'); tab('Q'); qRender();
      if (r.skipped) say($('qMsg'), r.skipped + ' skipped: not TOTP.', 'err');
      return true;
    }
    if (r && r.lines.length) {
      const cur = $('eIn').value.replace(/\s+$/, '');
      $('eIn').value = (cur ? cur + '\n' : '') + r.lines.join('\n'); tab('E'); clearResult(); live();
      say($('eMsg'), 'Added ' + plural(r.lines.length, 'account', 'accounts') + ' from the QR' + (r.skipped ? ' (' + r.skipped + ' skipped: not TOTP)' : '') + '.', 'ok');
      return true;
    }
    if (r && r.skipped) { say(msgFor(), 'That QR only holds counter-based (HOTP) or unsupported accounts.', 'err'); return false; }
    say(msgFor(),
      target === 'unlock' ? "That QR isn't a TOTP Card backup (it should start with T1.)." : "That QR doesn't hold a TOTP secret (otpauth://).", 'err');
    return false;
  }
  const msgFor = () => $({ unlock: 'dMsg', create: 'eMsg', quick: 'qMsg' }[target]);
  async function openScanner() {
    say(msgFor(), '');
    if (!QR.canCamera()) return pickFile();
    $('scan').showModal(); say($('scanMsg'), 'Starting camera…', '');
    try {
      await cam.start($('video'), text => { $('scan').close(); handleScan(text); });
      if (cam.live) say($('scanMsg'), 'Point the camera at the QR code and let it fill most of the square.', '');
    } catch (e) {
      say($('scanMsg'), e && e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in the browser, or use an image.' : 'No camera available. Use an image instead.', 'err');
    }
  }
  function pickFile() { $('file').value = ''; $('file').click(); }
  for (const b of document.querySelectorAll('[data-scan]')) b.addEventListener('click', () => { target = b.dataset.scan; openScanner(); });
  for (const b of document.querySelectorAll('[data-file]')) b.addEventListener('click', () => { target = b.dataset.file; pickFile(); });
  $('scan').addEventListener('close', () => { cam.stop(); $('video').srcObject = null; });
  $('scanClose').addEventListener('click', () => $('scan').close());
  $('scanFile').addEventListener('click', () => { $('scan').close(); pickFile(); });
  $('file').addEventListener('change', async () => {
    const f = $('file').files[0]; if (!f) return;
    const m = msgFor();
    say(m, 'Reading QR…', '');
    try {
      const text = await QR.fromFile(f);
      if (!text) say(m, 'No QR code found in that image. Try a sharper, closer picture.', 'err');
      else handleScan(text);
    } catch { say(m, "Couldn't open that image.", 'err'); }
    finally { $('file').value = ''; }
  });

  // Lock when the page is hidden for a while (tab switched, phone locked).
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); cam.stop(); if ($('scan').open) $('scan').close(); }
    else if (Date.now() - hiddenAt > 60000) {
      if (state) lock('Locked while the page was in the background.');
      if (quick) qClear('Cleared while the page was in the background.');
    }
  });

  if (!T.S) { $('nocrypto').hidden = false; $('dGo').disabled = $('eGo').disabled = true; }
}
