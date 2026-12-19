# TOTP Card

Keep your two-factor (TOTP) secrets encrypted on an NFC card or a printed QR code, and read live codes from them when you need to.

**→ https://totpc.github.io**

Anyone can read the card. Without your passphrase the text is noise.

## Private by design

- **Everything runs on your device.** The page is static HTML and JavaScript. Its Content Security Policy sets `connect-src 'none'`, so the browser itself refuses any network request the page might try to make.
- **No tracking, no storage.** No analytics, cookies, `localStorage`, fonts or third-party scripts. The two QR libraries are vendored in [`vendor/`](vendor/) and served from the same origin.
- **The camera stays local.** Frames are decoded in the page (with the browser's own `BarcodeDetector` where available, otherwise [jsQR](https://github.com/cozmo/jsQR)) and never leave it. The camera turns off as soon as a code is found, the dialog is closed or the tab goes to the background.
- **Short-lived.** Unlocked codes, and secrets typed into **Codes**, are wiped after 3 minutes, or after a minute in the background.
- **Offline.** Download the repository (Code → Download ZIP), unzip it and open `index.html`. It works without a connection. Scanning with the camera needs `https` or `localhost`; scanning from an image file works anywhere.

## How to use

### Just see codes, without a card

Open **Codes** and paste a secret key (`JBSW Y3DP …`), a `Name: KEY` line or an `otpauth://` link, or scan a setup QR. Live codes appear as you type, one per line for several accounts. Pick **Algorithm** (SHA-1/256/512), **Period** (15–120 s) and **Digits** (6–8) if a site uses something other than the usual SHA-1, 30 s, 6 digits; `otpauth://` links bring their own settings. Nothing is encrypted or saved, and the secrets are wiped after 3 minutes. **Put on a card…** moves them to **Create**, writing keys with non-default settings as `otpauth://` links so the settings are kept.

### Create a card

1. Open **Create**.
2. Add your accounts, one per line:
   - `Name: KEY`, using the key a site shows under “Can't scan? Enter the code manually”, or
   - an `otpauth://` link, or
   - **Scan setup QR**: scan the QR a site shows when you turn on 2FA, or the export QR from Google Authenticator (*Transfer accounts → Export*).
   Any other lines, such as backup codes, are kept as plain text.
3. Choose a passphrase of at least 16 characters (5–6 random words is best) and press **Encrypt**.
4. Write the resulting `T1.…` text to an NFC tag as a Text record (e.g. NFC Tools → Write → Add a record → Text). It shows which NTAG sizes it fits. **Make a spare.**
5. Optionally **Save QR image** or **Print backup** for a paper copy of the same encrypted text.

### Read codes

1. Open **Unlock**.
2. Paste the card's text (read it with any NFC app), or **Scan QR** / **QR from image…** for a paper backup.
3. Enter the passphrase. Tap a code to copy it. The QR button next to an account shows a standard `otpauth://` QR for moving that account into an authenticator app.

To change the accounts, unlock, open **Show decrypted text → Edit**, then encrypt again and rewrite the card.

## Format

The card holds `T1.` followed by base64url of:

```
salt (16 bytes) ‖ IV (12 bytes) ‖ AES-GCM ciphertext ‖ tag (16 bytes)
```

- Key: PBKDF2-HMAC-SHA256, 600,000 iterations, 32 bytes, over the passphrase normalised to Unicode NFC, outer whitespace trimmed, UTF-8.
- Cipher: AES-256-GCM with associated data `T1`.
- Plaintext: UTF-8 text, one account per line (`Name: BASE32KEY` or `otpauth://totp/…`).

You don't depend on this page: anything with PBKDF2 and AES-GCM can decrypt a card. For example, in Python with `cryptography`:

```python
import base64, hashlib, unicodedata
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

def unseal(card: str, passphrase: str) -> str:
    b64 = card.strip().split("T1.", 1)[1]
    raw = base64.urlsafe_b64decode(b64 + "=" * (-len(b64) % 4))
    pw = unicodedata.normalize("NFC", passphrase).strip().encode()
    key = hashlib.pbkdf2_hmac("sha256", pw, raw[:16], 600_000, 32)
    return AESGCM(key).decrypt(raw[16:28], raw[28:], b"T1").decode()
```

## Tests

Open [`test.html`](https://totpc.github.io/test.html) (or the local file). It runs in your browser and checks:

- RFC 6238 test vectors for SHA-1, SHA-256 and SHA-512
- that cards written by the earlier version of the page still open
- wrong passphrase, tampering, Unicode normalisation
- parsing of `Name: KEY` lines and `otpauth://` links, and link shortening
- Google Authenticator export (`otpauth-migration://`) import
- QR generation → decoding round trips, from canvas, PNG file and inverted image
- NFC tag size limits

## Files

| Path | What |
| --- | --- |
| `index.html`, `css/style.css` | The page |
| `js/core.js` | Encryption, parsing, TOTP. No DOM, no network |
| `js/qr.js` | QR rendering and scanning |
| `js/app.js` | User interface |
| `test.html`, `js/test.js` | Self-tests |
| `vendor/qrcode.js` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4, MIT |
| `vendor/jsQR.js` | [jsQR](https://github.com/cozmo/jsQR) 1.4.0, Apache-2.0 ([licence](vendor/jsQR.LICENSE)) |

## Limits

- Your passphrase is the only protection: anyone who copies the card can try guesses offline. Use a long, random one.
- A page you open from a website is only as trustworthy as that website at that moment. For the most safety, use a local copy you have checked.
- The more accounts a card holds, the denser its QR. A typical card (a handful of accounts) scans in about a second; for a very full one, hold the phone so the code fills most of the viewfinder, in good light. Large card QRs use error-correction level L instead of M so their modules stay big enough for phone cameras.
- An NTAG216 holds about 870 characters of card text, roughly 12–20 accounts in `Name: KEY` form. Use **Shorten otpauth links**, or split across two cards.
