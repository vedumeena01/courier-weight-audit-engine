# WeightGuard India — Independent QA Test Report

**Date:** 2026-12-28  
**Runtime:** Node.js `v24.18.0`, Windows desktop, Chromium built-in browser (`1360×840`)  
**Dataset watermark:** All tests use `SYNTHETIC DATA — DEMONSTRATION ONLY`. Zero real seller shipments were tested.

## 1. Automated Test Suite (`node --test tests/all.test.mjs`)

- **Total test cases executed:** `161`
- **Passed:** `161`
- **Failed:** `0`
- **Skipped / Cancelled:** `0`
- **Duration:** `1,758.05 ms`

### Coverage Areas
1. **Mandatory & boundary calculations (Tests 01–20):** Mandatory `400 g + 30×20×10 cm ÷ 5000 = 1.2 kg → 1.5 kg slab → NO DISCREPANCY`; exact `1 g`, `499 g`, `500 g`, `501 g`, `999 g`, `1000 g`, `1001 g`, `1499.9 g`, `1500 g`, `1500.0000001 g`, `1501 g`; custom min/slab; divisors `4000`, `4500`, `5000`, `6000`; Flyer `≤1000 g` vs `1001 g`; generic non-assumption.
2. **CSV parsing, units, headers & formula safety (Tests 21–42):** RFC 4180 quotes/CRLF/BOM/embedded newlines; malformed quote rejection; leading-zero AWB preservation; duplicate header disambiguation; empty header fallback; strict numeric parser (₹/INR/Rs., commas, rejecting `NaN`/`Infinity`/`N/A`/hex); `g`/`kg`/`gm` detection; triplet dimension conversion (`cm`/`mm`/`m`/`in`); CSV formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`); Indian lakh/crore `formatINR`; PII column detection; Shiprocket/Delhivery auto-mapping (`Applied Wt` / `Charged Wt` aliases added after initial QA catch).
3. **IST deadline, weekend & holiday logic (Tests 43–58):** Independent of OS timezone; ISO & `DD/MM/YYYY`; impossible dates rejected (`2026-02-30`, `32/13/2026`); Sundays, Saturdays, Republic Day holiday jump; explicit panel override; `≤24h`, `≤48h`, `≤5d`, `EXPIRED`, `SUBMITTED`, `ESCALATION_NEEDED`, `UNCERTAIN`; Delhivery `Delivered` requirement (`Undelivered` handled cleanly).
4. **Discrepancy engine, rate cards, multi-SKU & financial rollups (Tests 59–82):** 1000× unit confusion (`MANUAL REVIEW`); multi-package (`MANUAL REVIEW`); multi-SKU without blind dimension summing; `qty > 1` packaging once; missing dimensions (`MEDIUM CONFIDENCE`); missing charged weight (`INSUFFICIENT DATA`); negative weight/charge rejection; rate card + fuel surcharge; rate-card mismatch; missing rate card (`Amount unavailable`); duplicate AWB excluded from financial totals; 6 separated rupee buckets; zero `"fraud"` wording; `expected_cases.json` parity; MAD statistical outlier (advisory `LOW CONFIDENCE`); Pre-Shipment Slab-Trap Calculator; prevention recommendations; RTO detection.
5. **Evidence matcher (Tests 83–94):** File type classification; strict token-boundary matching (`1234` does NOT match `123456` or `91234`); short ID guard (`<3` chars); human-verification gate; Order ID / Shipment ID match; volumetric tape warning; missing proof warning; folder path & case-insensitive match; immutability.
6. **Disputes, templates & lifecycle tracker (Tests 95–104):** All 12 lifecycle states; duplicate/active/expired claim blocker; polite editable draft; blank official template header preservation; draft schema warning; 3,000-row Delhivery bulk limit; formula-injection neutralization in bulk export; tracker JSON round-trip & invalid-state rejection.
7. **XLSX reader, large datasets, privacy & static security (Tests 105–122):** Uncompressed (`store`) & deflated (`deflate-raw`) OOXML `.xlsx` parsing; non-ZIP error handling; full audit of `100`, `1,000`, `5,000`, `10,000` synthetic rows with zero `NaN` totals; formula literal check; PII exclusion; static CSP/XSS/storage/URL scan across `app/` and `dist/offline-app/`; CSV round-trip; `kg` unit override; leading-zero draft retention; input immutability; Shiprocket vs Delhivery deadline distinction.
8. **Synced courier policy rules (Tests 123–126):** Service-specific divisor overrides (`Aramex = 6000`, `FedEx Surface = 4500`, `DTDC Surface = 4750` vs `DTDC Air = 5000`); no blanket Shiprocket flyer exemption for non-Delhivery couriers; direct runtime load of external `app/config/courier-rules.json` (12 holidays, `working_days` / `calendar_days_post_delivery`); conservative Saturday-as-working-day cutoff (`2027-01-29` vs `2027-02-01` Mon–Fri).
9. **Adversarial ZIP review v1.1 hardening (Tests 127–151):** Strict Delhivery blank-template preservation (never overwrites manifested/charged/damage/status/link cols); CSV dead+packaging tare addition; `Closed` claim with `Claim ID` preserved; unique duplicate keys + valid-over-corrupt promotion; `canSubmitClaim` gating + auto-chunked `3,000`-row batches; single-source-of-truth `config/courier-rules.json` parity; separator-aware units (`Weight_kg`/`Weight_gm`); unitless `≤50 g` jewellery `AMBIGUOUS_UNIT` guard; `Dead Weight` auto-map precedence + realistic Delhivery preset; tolerant CSV (`12" Box`, `;`, `\t`); real Indian/Excel date formats + RTO/stale-delivery gates + worst-case calendar cutoff; extended dims & `-₹`/`()`/`/-`/`Dr`/`Cr` parsing; multi-SKU `qty=0` + tare once; `FedEx` blank service + `provider=delhivery` precedence; 12 extra Indian PII headers; folder-token false-hit fix + `O(n+m)` scaling (`20.94 ms` for `5,000 × 1,000`); tracker `overrides:null/[]` rejection; whitespace-formula escape; `NO DISCREPANCY` draft caution; `.xlsx` date serials, `<rPh>` stripping, first-visible-sheet `workbook.xml`; optional COD fee + GST %.
10. **v1.2 pain-point closure suite (Tests 152–161):** Zone mismatch (`PP15`), RTO freight on forward `Delivered` (`PP30`), GST/FSC/ODA surcharge drift (`PP31`), `auditShipments()` `RTO_ON_DELIVERED` escalation, Flat-Zone break-even (`PP24`), 3-hop COD remittance shortfall + unremitted + prepaid skip (`PP28`), duplicate remittance debit detection, verified Shiprocket Tier 1–3 escalation letters + zero fraud wording (`PP07/PP08/PP17`), Delhivery `'Need Help?'` routing, and printable Weight Freeze 6-photo SKU checklist (`PP10/PP35`).

### Defects Found & Fixed During QA
1. **Float-epsilon rounding (`roundToBillingSlab`):** `1500.0000001 g` rounded up to `2000 g` under `1e-9` epsilon → widened epsilon to `1e-6 g` (one millionth of a gram).
2. **Short weight aliases (`csv.mjs`):** `Applied Wt` and `Charged Wt` did not auto-map → added explicit short-form aliases (`applied wt`, `declared wt`, `dead wt`, `actual wt`, `charged wt`, `billed wt`).
3. **Negative-weight SKU fallback bug (`engine.mjs`):** Row `000900000012` had negative CSV weights (`-200`) yet silently fell back to SKU master dead weight and reported `HIGH CONFIDENCE` → fixed with `hasInvalidNegativeWeight` flag forcing `INSUFFICIENT DATA`.
4. **Static privacy check regex (`tests/all.test.mjs`):** Matched prose text saying `"No data is persisted to localStorage"` → tightened regex to detect actual storage API access (`localStorage.`, `window.localStorage`, etc.).

## 2. Live Browser E2E Verification (`http://127.0.0.1:8788/index.html`)

- **Console errors:** `0` across all 11 steps.
- **Network requests:** `3` total (`GET /index.html`, `GET /styles.css`, `GET /bundle.js` — all `200 OK`, origin `http://127.0.0.1:8788` only, **`0` external requests**).
- **Verified journey:** Empty state → Load Demo Data (100) with amber watermark → KPI cards (`99` audited, `1` duplicate excluded, `29` High / `30` total findings, `₹2,231.50` reported, `₹2,027.90` est. diff, `₹1,077.50` potentially disputable, `₹96.00` submitted, `₹0.00` approved/recovered, `6` urgent ≤48h, `30` missing proof) → Shipments pagination (`50` rows page 1) → Search `000900000001` (`NO DISCREPANCY`) → Search `000900000002` (`HIGH CONFIDENCE` flyer) → Open Detail Drawer (`1371`-char draft, lifecycle updated `Detected → Reviewed`, saved and confirmed in table) → Import & Map (`34` select mappers, 5-row preview) → Disputes & Export (`32` action items, buttons enabled) → Pre-Ship Calc (`480 + 40 g`, `10×10×5 cm`, `TRAP (+20 g over)`) → Rules & Privacy (`6` providers) → Delete All Local Data (returned cleanly to empty state, watermark hidden).

## 3. Not Yet Tested / Pending
- Real seller-exported CSV/XLSX files from live Shiprocket and Delhivery One accounts (synthetic fixtures only so far).
- Direct `file://` double-click launch on a fresh Windows PC without Python installed (verified `dist/offline-app/bundle.js` uses classic `<script>` with zero ES module CORS calls; manual double-click test on a clean machine remains recommended).
- Live real-folder drag-in with hundreds of camera photos/videos.
- Firefox and Safari browser testing (tested in Chromium only).

---

## v2.0.0 Red-Team Remediation Update (2026-12-30)
- **Unified Suite Command:** `node --test tests/all.test.mjs tests/wild-cases.test.mjs engine-v2/test_engine_v2.mjs tests/redteam-regression.test.mjs`
- **Actual Measured Result:** **`202 / 202 PASS`** (`0` fail, `0` cancelled, `0` skipped, `1,308.38 ms`).
- **Breakdown:** `161` core (`tests/all.test.mjs`, tests `48` & `141` updated honestly for date-only non-guaranteed cutoff & negative `Cr` credit/refund sign) + `19` wild-world (`tests/wild-cases.test.mjs`) + `4` Engine v2.0 (`engine-v2/test_engine_v2.mjs`) + **`18` red-team/cheater regression tests (`tests/redteam-regression.test.mjs`)**.
- **Live Headless Chromium `file://` E2E (`1360×840`):** `0` console errors, `0` page exceptions, `0` external requests, `Engine v2.0.0` sidebar & 7-stage trace drawer verified, `RT-23` COD privacy wipe verified live, `.nav-pill.alert` CSS collision fixed & visually re-inspected.
