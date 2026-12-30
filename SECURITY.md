# Security & Privacy Policy

## Local-First Threat Model
WeightGuard is engineered so sensitive seller logistics data **never leaves the user's device**:
- **Zero backend, zero cloud upload, zero telemetry, zero external CDN/fonts.**
- **Zero default persistence:** Imported CSV/XLSX files, SKU masters, rate cards, COD payouts, and matched evidence indexes stay strictly in browser RAM and clear on reload or when clicking **Delete All Local Data**.
- **Strict Content Security Policy (CSP):** `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';` (both HTML `<meta>` and `launch_weightguard.py` HTTP header).

## Built-In Protections
- **DOM XSS immunity:** Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or `new Function` in `app/ui.mjs`.
- **CSV formula injection guard:** `escapeCsvCell` neutralizes `=`, `+`, `-`, `@`, `\t`, `\r`, and hidden leading zero-width/control characters (`\u200b`–`\u200f`, `\ufeff`, etc.) while keeping plain negative numbers numeric.
- **XLSX parser DoS guards:** Streaming `DecompressionStream` byte counter cancels potential zip bombs mid-stream, rejects duplicate ZIP entries, enforces `15 MB` file / `30 MB` entry / `60 MB` cumulative caps, and enforces `512` columns × `50,000` rows limits.
- **Tracker state integrity:** `importTrackerState` uses `Object.create(null)`, rejects `__proto__`/`constructor`/`prototype` keys, and blocks forged `recoveredInr` on non-recovered states or amounts exceeding `approvedInr`.
- **Evidence safety:** Extension allowlist blocks disguised executables (e.g., `123_scale.jpg.exe`) and flags `0`-byte empty files.
- **Hardened local server (`dist/offline-app/launch_weightguard.py`):** Binds `127.0.0.1:0` only, validates exact `Host` header (`403` on mismatch), allowlists only `/`, `/index.html`, `/bundle.js`, `/styles.css`, suppresses server version leaks, and sends `nosniff`, `DENY`, `no-store`, and `CSP` headers.

## Known Limitations
- Local browser tools cannot protect against compromised OS endpoints or malicious browser extensions.
- Exported tracker JSON is local and unsigned (integrity checks flag implausible values, not cryptographic authenticity).
- See [docs/reports/RED_TEAM_JURY_FAILURE_AUDIT.md](docs/reports/RED_TEAM_JURY_FAILURE_AUDIT.md) for the complete adversarial audit record.

## Reporting a Vulnerability
Please open a GitHub Security Advisory via the repository's **Security → Report a vulnerability** tab (do **not** attach real seller data or customer PII to public issues).
