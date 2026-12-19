'use strict';
// In-browser self-tests. Open test.html; nothing is sent anywhere.
(async () => {
  const T = TOTPCARD, out = document.getElementById('results'), sum = document.getElementById('summary');
  let pass = 0, fail = 0;
  function report(name, ok, detail) {
    ok ? pass++ : fail++;
    const li = document.createElement('li'); li.className = ok ? 'ok' : 'bad';
    li.textContent = (ok ? '✓ ' : '✗ ') + name + (ok || detail === undefined ? '' : ' — ' + detail);
    out.append(li);
  }
  async function test(name, fn) {
    try { const r = await fn(); report(name, r === true, r === true ? undefined : String(r)); }
    catch (e) { report(name, false, e && e.stack || e); }
  }
  const eq = (a, b) => a === b || 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b);
  const enc = new TextEncoder();

  // RFC 6238 appendix B
  const keys = { 'SHA-1': '12345678901234567890', 'SHA-256': '12345678901234567890123456789012', 'SHA-512': '1234567890123456789012345678901234567890123456789012345678901234' };
  const vec = [[59, '94287082', '46119246', '90693936'], [1111111109, '07081804', '68084774', '25091201'], [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'], [2000000000, '69279037', '90698825', '38618901'], [20000000000, '65353130', '77737706', '47863826']];
  for (const [t, ...codes] of vec) ['SHA-1', 'SHA-256', 'SHA-512'].forEach((alg, i) =>
    test(`RFC 6238 ${alg} t=${t}`, async () => eq(await T.code({ raw: enc.encode(keys[alg]), alg, digits: 8, period: 30 }, t * 1000), codes[i])));
  await test('6-digit code from base32 secret (RFC 4226 key, t=59)', async () =>
    eq(await T.code({ secret: T.b32enc(enc.encode(keys['SHA-1'])), alg: 'SHA-1', digits: 6, period: 30 }, 59000), '287082'));

  // base32
  await test('base32 round trip, all lengths 0–40', () => {
    for (let n = 0; n <= 40; n++) { const b = crypto.getRandomValues(new Uint8Array(n)); const r = T.b32(T.b32enc(b)); if (r.join() !== b.join()) return 'length ' + n; }
    return true;
  });
  await test('base32 known value', () => eq(T.b32enc(enc.encode('Hello!\xde\xad\xbe\xef'.slice(0, 6))), 'JBSWY3DPEE'));

  // encryption
  const OLD = 'T1.-utTtjL8icx60o3CX-bv-tJFXhHTRNUlXQvSfPfCHkrdwr9eT0f0_IVzu4f9XhtprIrY34w83s8dnk5IRPcFXOjRT7w6Q6ZbuI_Htd0uLRI7UMAPi7vI_IqrwwbwpNpPKJkFO_GfkLhVqF-jDSofbJqnOgS80-JOvtpvnHriQkXdH9IpYr1FSneXAcPiifyVU33XBqOmBSjCLvzdXjzNjOVda3voqQaUrb5x8mH-kQaneC2bhuNuaqQbF8AxAQhXM6SfHis';
  const OLD_TEXT = 'Google: JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP\notpauth://totp/GitHub:me?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub&digits=8\nbackup: 1234-5678 țară';
  const PW = 'correct horse battery staple';
  await test('opens a card written by the original Romanian page', async () => eq(await T.unseal(OLD, PW), OLD_TEXT));
  await test('card text with spaces/newlines and NFC-app noise still opens', async () =>
    eq(await T.unseal('en: ' + OLD.slice(0, 50) + '\n ' + OLD.slice(50) + ' ', '  ' + PW + ' '), OLD_TEXT));
  await test('passphrase is NFC-normalised (é composed vs decomposed)', async () =>
    eq(await T.unseal(await T.seal('x', 'café café café café'), 'café café café café'), 'x'));
  await test('wrong passphrase is rejected', async () => { try { await T.unseal(OLD, PW + '!'); return 'decrypted'; } catch (e) { return eq(e.message, 'pass'); } });
  await test('tampered card is rejected', async () => {
    const bad = OLD.slice(0, 80) + (OLD[80] === 'A' ? 'B' : 'A') + OLD.slice(81);
    try { await T.unseal(bad, PW); return 'decrypted'; } catch (e) { return eq(e.message, 'pass'); }
  });
  await test('garbage is reported as a format error', async () => { try { await T.unseal('hello', PW); return 'decrypted'; } catch (e) { return eq(e.message, 'format'); } });
  await test('seal → unseal round trip, fresh salt and IV each time', async () => {
    const a = await T.seal(OLD_TEXT, PW), b = await T.seal(OLD_TEXT, PW);
    if (a === b) return 'identical ciphertexts';
    return eq(await T.unseal(b, PW), OLD_TEXT);
  });
  await test('isCard', () => T.isCard(OLD) && T.isCard('x ' + OLD) && !T.isCard('T1.abc') && !T.isCard('otpauth://totp/x?secret=AAAA') || 'mismatch');

  // parsing
  await test('parse: plain line, otpauth URI, other text', () => {
    const p = T.parse(OLD_TEXT);
    if (p.accts.length !== 2 || p.other.length !== 1) return JSON.stringify(p);
    const [g, h] = p.accts;
    return eq([g.name, g.secret, h.name, h.digits, h.alg, p.other[0]].join('|'), 'Google|JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP|GitHub (me)|8|SHA-1|backup: 1234-5678 țară');
  });
  await test('parse: lowercase spaced key, unnamed key', () => {
    const p = T.parse('Bank: abcd efgh ijkl mnop\nJBSWY3DPEHPK3PXP');
    return eq(p.accts.map(a => a.name + '=' + a.secret).join(','), 'Bank=ABCDEFGHIJKLMNOP,Account 2=JBSWY3DPEHPK3PXP');
  });
  await test('parse: settings apply to plain keys (RFC 6238 SHA-512 vector)', async () => {
    const key = T.b32enc(enc.encode(keys['SHA-512']));
    const p = T.parse('K: ' + key + '\notpauth://totp/X?secret=JBSWY3DPEHPK3PXP', { alg: 'SHA-512', digits: 8, period: 30 });
    const [k, x] = p.accts;
    return eq([await T.code(k, 59000), k.plain, x.alg, x.digits, x.period, !!x.plain].join('|'), '90693936|true|SHA-1|6|30|false');
  });
  await test('parse: 60 s period changes the counter', async () => {
    const a = T.parse('JBSWY3DPEHPK3PXP', { alg: 'SHA-1', digits: 6, period: 60 }).accts[0];
    const b = T.parse('JBSWY3DPEHPK3PXP').accts[0];
    return eq(await T.code(a, 120000), await T.code(b, 60000));
  });
  await test('parse: rejects HOTP and bad otpauth', () => eq(T.parse('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1\notpauth://totp/x?secret=!!').accts.length, 0));
  await test('compact shortens only default-parameter links', () => eq(T.compact(OLD_TEXT + '\notpauth://totp/Acme:a%40b.c?secret=JBSWY3DPEHPK3PXP&issuer=Acme'),
    'Google: JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP\notpauth://totp/GitHub:me?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub&digits=8\nbackup: 1234-5678 țară\nAcme (a@b.c): JBSWY3DPEHPK3PXP'));
  await test('compact keeps short secrets as links (they would not parse as plain lines)', () => {
    const l = 'otpauth://totp/X?secret=JBSWY3DP&issuer=X'; return eq(T.compact(l), l);
  });
  await test('toUri → fromUri round trip', () => {
    const a = { iss: 'Ex Corp', acct: 'me@ex.com', name: '', secret: 'JBSWY3DPEHPK3PXP', alg: 'SHA-256', digits: 8, period: 60 };
    const b = T.fromUri(T.toUri(a));
    return eq([b.iss, b.acct, b.secret, b.alg, b.digits, b.period, b.name].join('|'), 'Ex Corp|me@ex.com|JBSWY3DPEHPK3PXP|SHA-256|8|60|Ex Corp (me@ex.com)');
  });
  await test('toUri for a plain "Name: KEY" account', () => eq(T.toUri(T.parse('My Bank: JBSWY3DPEHPK3PXP').accts[0]), 'otpauth://totp/My%20Bank?secret=JBSWY3DPEHPK3PXP&issuer=My%20Bank'));

  // Google Authenticator migration
  const vint = n => { const o = []; while (n > 127) { o.push((n & 127) | 128); n >>>= 7; } o.push(n); return o; };
  const fld = (f, v) => typeof v === 'number' ? [...vint(f * 8), ...vint(v)] : [...vint(f * 8 + 2), ...vint(v.length), ...v];
  const str = s => [...enc.encode(s)];
  const otp = (secret, name, issuer, alg, digits, type) => [...fld(1, [...secret]), ...fld(2, str(name)), ...fld(3, str(issuer)), ...fld(4, alg), ...fld(5, digits), ...fld(6, type)];
  const payload = [...fld(1, otp(enc.encode('12345678901234567890'), 'Acme:alice@acme.io', 'Acme', 1, 1, 2)),
    ...fld(1, otp(enc.encode('abcdefghij'), 'bob', 'Ünicode Co', 2, 2, 2)),
    ...fld(1, otp(enc.encode('hotpsecret'), 'carol', 'H', 1, 1, 1)),
    ...fld(2, 1), ...fld(3, 1), ...fld(4, 0), ...fld(5, 12345)];
  const b64 = btoa(String.fromCharCode(...payload));
  const mig = 'otpauth-migration://offline?data=' + encodeURIComponent(b64);
  await test('Google Authenticator export → lines', () => {
    const r = T.scannedToLines(mig);
    if (!r) return 'null';
    return eq(r.lines.join('\n') + '|' + r.skipped,
      'Acme (alice@acme.io): GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\notpauth://totp/%C3%9Cnicode%20Co:bob?secret=MFRGGZDFMZTWQ2LK&issuer=%C3%9Cnicode%20Co&algorithm=SHA256&digits=8|1');
  });
  await test('migration lines parse back into working accounts', async () => {
    const p = T.parse(T.scannedToLines(mig).lines.join('\n'));
    return eq(p.accts.length + ':' + await T.code(p.accts[0], 59000), '2:287082');
  });
  await test('migration with unescaped + in data', () => eq(!!T.fromMigration('otpauth-migration://offline?data=' + b64.replace(/\+/g, ' ')), true));
  await test('broken migration data returns null', () => eq(T.fromMigration('otpauth-migration://offline?data=CgU%3D'), null));
  await test('scannedToLines ignores ordinary URLs', () => eq(T.scannedToLines('https://example.com'), null));

  // QR
  const decodeCanvas = cv => { const g = cv.getContext('2d'), d = g.getImageData(0, 0, cv.width, cv.height); const r = jsQR(d.data, d.width, d.height); return r && r.data; };
  const big = await T.seal('x'.repeat(600), PW);
  for (const [name, text] of [['card text', OLD], ['max-size card text (' + big.length + ' chars)', big], ['otpauth URI with UTF-8 label', T.toUri({ iss: 'Țară', acct: 'ana', secret: 'JBSWY3DPEHPK3PXP', alg: 'SHA-1', digits: 6, period: 30 })]])
    await test('QR make → jsQR decode: ' + name, () => eq(decodeCanvas(QR.canvas(text, 'M', 4)), text));
  await test('QR from image file (PNG blob)', async () => {
    const blob = await new Promise(r => QR.canvas(OLD, 'M', 6).toBlob(r, 'image/png'));
    return eq(await QR.fromFile(blob), OLD);
  });
  await test('QR from inverted (light-on-dark) image', async () => {
    const cv = QR.canvas(OLD, 'M', 5), g = cv.getContext('2d'); g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    return eq(await QR.fromFile(blob), OLD);
  });
  await test('QR svg has quiet zone and modules', () => { const s = QR.svg(OLD); const n = QR.make(OLD).n; return eq(s.getAttribute('viewBox'), '0 0 ' + (n + 8) + ' ' + (n + 8)); });

  await test('decoder never throws on noisy frames (jsQR locator bug is contained)', () => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240; const g = cv.getContext('2d');
    for (let i = 0; i < 40; i++) {
      const d = g.createImageData(320, 240); for (let j = 0; j < d.data.length; j += 4) { const v = Math.random() < 0.5 ? 0 : 255; d.data[j] = d.data[j + 1] = d.data[j + 2] = v; d.data[j + 3] = 255; }
      g.putImageData(d, 0, 0); for (const p of QR.FRAME_PASSES) QR.pass(cv, 320, 240, p);
    }
    return true;
  });
  await test('camera passes read a tilted, noisy, slightly blurred card photo', async () => {
    const text = await T.seal('Google: JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP\nGitHub: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\nBank: MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK', PW);
    const W = 1280, H = 720, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
    g.fillStyle = '#8a857e'; g.fillRect(0, 0, W, H);
    g.save(); g.translate(W / 2, H / 2); g.rotate(0.2); g.transform(1, 0.08, 0.04, 1, 0, 0); g.filter = 'blur(1px)';
    g.drawImage(QR.canvas(text, QR.cardEcl(text), 6), -200, -200, 400, 400); g.restore();
    const d = g.getImageData(0, 0, W, H); for (let i = 0; i < d.data.length; i += 4) { const n = (Math.random() * 2 - 1) * 14; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
    for (let n = 0; n < 8; n++) if (QR.pass(cv, W, H, QR.FRAME_PASSES[n % QR.FRAME_PASSES.length]) === text) return true;
    return 'not decoded in 8 frames';
  });
  await test('card QR uses M when small, L when large', async () =>
    eq(QR.cardEcl(await T.seal('a'.repeat(100), PW)) + QR.cardEcl(big), 'ML'));

  // NFC sizing
  await test('NDEF sizing: 873 chars fit NTAG216, 874 do not', () => eq([T.ndefBytes(873) <= 888, T.ndefBytes(874) <= 888].join(), 'true,false'));

  sum.textContent = fail ? fail + ' failed, ' + pass + ' passed' : 'All ' + pass + ' tests passed';
  sum.className = fail ? 'bad' : 'ok';
  document.title = (fail ? 'FAIL ' : 'PASS ') + pass + '/' + (pass + fail);
})();
