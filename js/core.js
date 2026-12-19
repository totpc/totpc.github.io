// TOTP Card core: encryption, parsing, TOTP codes. No DOM, no network.
// The T1 format is frozen: cards written by earlier versions must always open.
'use strict';
const TOTPCARD = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const PFX = 'T1', ITER = 600000, AAD = enc.encode('T1');
  const S = globalThis.crypto && globalThis.crypto.subtle;
  const A32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const B32 = /^[A-Z2-7]+$/;
  const ALG = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };
  const b64u = b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const ub64u = t => { t = t.replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '='; return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };
  const normPw = p => p.normalize('NFC').trim();
  const clean = s => s.replace(/[\s=-]/g, '').toUpperCase();

  // ---- encryption (T1) ----
  async function kdf(pw, salt) {
    const base = await S.importKey('raw', enc.encode(normPw(pw)), 'PBKDF2', false, ['deriveKey']);
    return S.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(text, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await kdf(pw, salt), enc.encode(text)));
    const all = new Uint8Array(28 + ct.length); all.set(salt); all.set(iv, 16); all.set(ct, 28);
    return PFX + '.' + b64u(all);
  }
  async function unseal(card, pw) {
    const m = card.replace(/\s+/g, '').match(/T1\.([A-Za-z0-9_-]+)/);
    let all; try { all = m && ub64u(m[1]); } catch { all = null; }
    if (!all || all.length < 45) throw new Error('format');
    const key = await kdf(pw, all.slice(0, 16));
    try { return dec.decode(await S.decrypt({ name: 'AES-GCM', iv: all.slice(16, 28), additionalData: AAD }, key, all.slice(28))); }
    catch { throw new Error('pass'); }
  }
  const isCard = t => /T1\.[A-Za-z0-9_-]{60,}/.test(t.replace(/\s+/g, ''));

  // ---- base32 ----
  function b32(s) {
    let bits = 0, val = 0; const out = [];
    for (const c of s) { val = ((val << 5) | A32.indexOf(c)) & 0xfff; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
    return new Uint8Array(out);
  }
  function b32enc(bytes) {
    let bits = 0, val = 0, out = '';
    for (const x of bytes) { val = ((val << 8) | x) & 0xffff; bits += 8; while (bits >= 5) { out += A32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits) out += A32[(val << (5 - bits)) & 31];
    return out;
  }

  // ---- accounts ----
  function fromUri(l) {
    const m = l.match(/^otpauth:\/\/([^/?]+)\/([^?]*)\??(.*)$/i);
    if (!m || m[1].toLowerCase() !== 'totp') return null;
    let label; try { label = decodeURIComponent(m[2]); } catch { return null; }
    const q = new URLSearchParams(m[3]);
    const secret = clean(q.get('secret') || '');
    const alg = ALG[(q.get('algorithm') || 'SHA1').toUpperCase().replace('-', '')];
    const digits = +(q.get('digits') || 6), period = +(q.get('period') || 30);
    if (secret.length < 8 || !B32.test(secret) || !alg || digits < 6 || digits > 8 || !(period > 0)) return null;
    const i = label.indexOf(':');
    const iss = (q.get('issuer') || (i > 0 ? label.slice(0, i) : '')).trim();
    const acct = (i > 0 ? label.slice(i + 1) : label).trim();
    const name = iss ? (acct && acct !== iss ? iss + ' (' + acct + ')' : iss) : (acct || 'Account');
    return { name, iss, acct, secret, alg, digits, period };
  }
  // def: settings for plain "Name: KEY" lines ({alg, digits, period}); otpauth:// links carry their own.
  const DEF = { alg: 'SHA-1', digits: 6, period: 30 };
  function parse(text, def = DEF) {
    const accts = [], other = [];
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      let a = null;
      if (/^otpauth:/i.test(l)) a = fromUri(l);
      else {
        const i = l.indexOf(':');
        const sec = clean(i > 0 ? l.slice(i + 1) : l);
        if (sec.length >= 16 && B32.test(sec)) {
          const name = (i > 0 ? l.slice(0, i).trim() : '') || 'Account ' + (accts.length + 1);
          a = { name, iss: name, acct: '', secret: sec, alg: def.alg, digits: def.digits, period: def.period, plain: true, line: l };
        }
      }
      a ? accts.push(a) : other.push(l);
    }
    return { accts, other };
  }
  const isDefault = a => a.alg === 'SHA-1' && a.digits === 6 && a.period === 30;
  const shortLine = a => a.name.replace(/:/g, ' ') + ': ' + a.secret;
  function compact(text) {
    return text.split(/\r?\n/).map(raw => {
      const l = raw.trim(); if (!/^otpauth:/i.test(l)) return raw;
      const a = fromUri(l);
      if (!a || !isDefault(a) || a.secret.length < 16) return raw;
      return shortLine(a);
    }).join('\n');
  }
  // Standard key URI, readable by authenticator apps.
  function toUri(a) {
    const e = encodeURIComponent;
    const label = a.iss ? (a.acct && a.acct !== a.iss ? e(a.iss) + ':' + e(a.acct) : e(a.iss)) : e(a.acct || a.name || 'Account');
    let q = 'secret=' + a.secret;
    if (a.iss) q += '&issuer=' + e(a.iss);
    if (a.alg !== 'SHA-1') q += '&algorithm=' + a.alg.replace('-', '');
    if (a.digits !== 6) q += '&digits=' + a.digits;
    if (a.period !== 30) q += '&period=' + a.period;
    return 'otpauth://totp/' + label + '?' + q;
  }

  // ---- Google Authenticator export (otpauth-migration://offline?data=…) ----
  function pb(buf) {
    let i = 0; const out = [];
    const vint = () => { let r = 0, s = 0, b; do { b = buf[i++]; if (b === undefined) throw new Error('pb'); r += (b & 127) * 2 ** s; s += 7; } while (b & 128); return r; };
    while (i < buf.length) {
      const k = vint(), f = Math.floor(k / 8), w = k % 8; let v = null;
      if (w === 0) v = vint();
      else if (w === 2) { const n = vint(); if (i + n > buf.length) throw new Error('pb'); v = buf.subarray(i, i + n); i += n; }
      else if (w === 1) i += 8; else if (w === 5) i += 4; else throw new Error('pb');
      out.push([f, v]);
    }
    return out;
  }
  function fromMigration(uri) {
    const m = uri.trim().match(/^otpauth-migration:\/\/offline\?(?:.*&)?data=([^&]+)/i);
    if (!m) return null;
    let bytes;
    try {
      let t = decodeURIComponent(m[1]).replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
      while (t.length % 4) t += '=';
      bytes = Uint8Array.from(atob(t), c => c.charCodeAt(0));
    } catch { return null; }
    const accts = []; let skipped = 0;
    try {
      for (const [f, v] of pb(bytes)) {
        if (f !== 1 || !(v instanceof Uint8Array)) continue;
        const p = { secret: null, name: '', issuer: '', alg: 0, digits: 0, type: 0 };
        for (const [g, x] of pb(v)) {
          if (g === 1) p.secret = x; else if (g === 2) p.name = dec.decode(x); else if (g === 3) p.issuer = dec.decode(x);
          else if (g === 4) p.alg = x; else if (g === 5) p.digits = x; else if (g === 6) p.type = x;
        }
        const alg = { 0: 'SHA-1', 1: 'SHA-1', 2: 'SHA-256', 3: 'SHA-512' }[p.alg];
        const digits = { 0: 6, 1: 6, 2: 8 }[p.digits];
        if (!p.secret || !p.secret.length || p.type === 1 || !alg || !digits) { skipped++; continue; }
        let iss = p.issuer.trim(), acct = p.name.trim();
        const c = acct.indexOf(':');
        if (c > 0 && (!iss || acct.slice(0, c).trim() === iss)) { iss = iss || acct.slice(0, c).trim(); acct = acct.slice(c + 1).trim(); }
        accts.push({ iss, acct, secret: b32enc(p.secret), alg, digits, period: 30 });
      }
    } catch { return null; }
    return { accts, skipped };
  }
  // Turn a scanned QR into lines for the secrets box. Returns null if it holds no TOTP secret.
  function scannedToLines(text) {
    const t = text.trim();
    if (/^otpauth-migration:/i.test(t)) {
      const r = fromMigration(t); if (!r) return null;
      return { lines: r.accts.map(a => compact(toUri(a))), skipped: r.skipped };
    }
    if (/^otpauth:/i.test(t)) { const a = fromUri(t); return a ? { lines: [compact(t)], skipped: 0 } : null; }
    return null;
  }

  // ---- TOTP (RFC 6238) ----
  async function code(a, t) {
    if (!a.key) a.key = await S.importKey('raw', a.raw || b32(a.secret), { name: 'HMAC', hash: a.alg }, false, ['sign']);
    const c = Math.floor(t / 1000 / a.period), m = new Uint8Array(8), dv = new DataView(m.buffer);
    dv.setUint32(0, Math.floor(c / 4294967296)); dv.setUint32(4, c >>> 0);
    const h = new Uint8Array(await S.sign('HMAC', a.key, m)), o = h[h.length - 1] & 15;
    const n = ((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 10 ** a.digits;
    return String(n).padStart(a.digits, '0');
  }

  // ---- NFC sizing ----
  const cardChars = bytes => 3 + Math.ceil((44 + bytes) * 4 / 3);
  const ndefBytes = n => { const p = 3 + n, M = (p <= 255 ? 4 : 7) + p; return 1 + (M < 255 ? 1 : 3) + M + 1; };
  const CARDS = [['NTAG213', 144], ['NTAG215', 504], ['NTAG216', 888]];

  return { S, seal, unseal, isCard, parse, compact, toUri, fromUri, fromMigration, scannedToLines, b32, b32enc, code,
    cardChars, ndefBytes, CARDS, bytes: s => enc.encode(s).length, normPw };
})();
