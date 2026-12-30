# WeightGuard India — Privacy Verification & Limitations

## Verified Controls (Static + Offline Architecture)
1. **Zero remote runtime dependencies:** `tests/all.test.mjs` test `114` scans `app/` and `dist/offline-app/` confirming zero external `http://`/`https://` URLs (only the inert SVG XML namespace `http://www.w3.org/2000/svg`), zero remote fonts, zero CDNs, and zero analytics.
2. **Strict Content-Security-Policy (CSP):** `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';` — zero inline `style=` attributes and zero inline `on*=` handlers.
3. **XSS protection:** Zero `.innerHTML`, `.outerHTML`, `document.write`, `eval`, or `new Function` anywhere in `app/` or `dist/offline-app/`. All user CSV values are inserted via `textContent` / SVG text nodes.
4. **CSV formula-injection protection:** `escapeCsvCell()` prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` (preserving legitimate negative numbers) with a leading single quote `'` before RFC 4180 quoting. Tested explicitly against `=CMD|' /C calc'!A0` in `shipments_100.csv`.
5. **PII minimization:** `identifyPiiColumns()` flags customer name, phone, mobile, email, address, pincode, GSTIN, PAN columns during import and warns the operator. Exported audit summary CSVs explicitly omit those fields.
6. **Zero default persistence:** Static checks confirm zero usage of `localStorage`, `sessionStorage`, or `indexedDB`. Imported data lives only in RAM and disappears on tab reload or clicking **Delete All Local Data**. Tracker state JSON is exported/imported only when the user explicitly clicks the buttons.

## Honest Privacy Limitations
- **Downloaded exports:** Once a user downloads a dispute `.txt`, summary CSV, or tracker JSON file, security depends on the user's own laptop/cloud-drive permissions.
- **Dispute submission:** When a user manually uploads evidence or pastes draft text into Shiprocket/Delhivery portals, those portals' own privacy policies apply.
- **Evidence filenames:** If a seller's packing photo filenames themselves contain customer names/phone numbers, those filenames appear inside the local browser memory view and individual dispute draft unless renamed.
- **Browser extensions:** Malicious third-party browser extensions on a user's machine can inspect local tab DOM regardless of CSP. Recommend using a clean browser profile for financial audits.
