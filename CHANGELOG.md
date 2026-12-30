# Changelog

All notable changes to **WeightGuard (`courier-weight-audit-engine`)** are documented here.

## [2.1.0] — 2026-12-30
### Added
- Guided demo in 5 steps: the result, a fair charge, a wrong charge, what to do first, and the finished dispute. It works offline, and arrow keys or a slide clicker move it.
- Each shipment explains its decision in 7 plain steps, with the full record as JSON.
- "Try another divisor" on Rules & Privacy shows how the loaded file would change, without changing the result.
- `tests/guided-demo.test.mjs` with 9 tests, 225 in total.
- `npm run browsers` walks through the app in Chrome, Edge and Firefox at desktop and phone width. GitHub Actions runs it on every push.

### Fixed
- After an update, a browser could run the old script with the new page for up to 10 minutes. The script and style addresses now change with their content.
- Windows and Linux builds now give the same `bundle.js`.
- Choosing a new file clears the result of the previous one, so two files are never mixed on screen.
- A fair charge no longer shows a dispute amount or a red "Missing" proof badge. The amount held by the courier is still in the shipment details, and proof reads "Not needed".
- Deadline counts on the dashboard and in the command line tool no longer include fair charges. In the demo data all 6 "urgent" parcels were fair.
- Shipments and the dispute queue now start with claims that can be filed today, most urgent first. Closed windows no longer come before open ones.
- Result, deadline and amount come right after the AWB, so they stay visible on small screens.
- The monitoring advice asks the courier to re-measure parcels. It no longer suggests moving to another courier.
- Added `tests/fair-charge.test.mjs` with 14 tests.

### Changed
- New look for the app: a start screen, one result with the three most urgent disputes, and a shipment view that compares scale weight, size weight, fair slab and billed weight. Other figures are under "More numbers".
- Disputes come before the export tools. "Delete All Local Data" moved to Rules & Privacy.
- A fair charge has no dispute letter unless a claim is already open.
- Two wrong charges in the demo data now have a deadline printed in the file, so the demo has urgent cases.
- The product page now speaks to couriers as well as sellers, and describes a pilot in place of seller prices.
- New README graphics, a `docs/README.md` index, and a working contact link on the product page.
- Moved `reports/` and `research/` into `docs/`, and the engine plan to `docs/ENGINE_PLAN.md`.

## [2.0.0] — 2026-12-30 (Red-Team Hardened Release)
### Added
- **Engine v2.0.0 7-Stage Traceable Pipeline** (`engine-v2/pipeline.mjs`), Researcher CLI (`engine-v2/wg-cli.mjs`), and labeled synthetic ablation harness (`engine-v2/eval/run_eval.mjs`).
- **18-Test Red-Team Regression Suite** (`tests/redteam-regression.test.mjs`) locking every defect reproduced during the hostile jury, tester, cheater, and local server audit (`docs/reports/RED_TEAM_JURY_FAILURE_AUDIT.md`).
- GitHub Actions CI matrix (Ubuntu + Windows, Node 22/24, Python 3.12) and GitHub Pages live demo workflow.
- Hardened `launch_weightguard.py` loopback server (`Host` allowlist, asset allowlist, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, HTTP `CSP`).
- UTF-16LE/BE BOM detection and clear error message for invalid UTF-8 / Windows-1252 CSVs.

### Fixed
- **Privacy (`RT-23`):** `"Delete All Local Data"` now wipes COD reconciliation tables, file inputs, DOM output, and disables export button.
- **Accounting (`RT-03`, `RT-04`, `RT-05`):** Trailing `Cr` credit notes parse negative instead of positive charges; rate cards map `cod_fee_inr` and parse `%` FSC/GST strings; GST/FSC drift checks use pre-tax base freight instead of tax-inclusive totals.
- **COD Reconciler (`RT-06`):** Single-counted `RTO_ON_DELIVERED` shortfall, dual AWB/Order-ID lookup, `"Return Delivered"` exclusion, multi-line AWB deduplication, negative `remitted` reversal handling, and standalone negative fee clamping.
- **Parsers & XLSX (`RT-07`–`RT-11`, `RT-15a–d`, `RT-16`):** Hard PII priority over logistics exemptions, zero-width formula bypass (`\u200b=`), banner-row skipping, comma/`lb`/`oz`/mixed-unit dimensions, ambiguous `DD/MM` vs `MM/DD` warnings, non-guaranteed date-only panel deadlines, XML namespaces, Mac `date1904`, escaped custom Excel formats, duplicate ZIP rejection, streaming zip-bomb guard, and `512`-col / `50k`-row caps.
- **Tracker, Evidence & Exports (`RT-01b`, `RT-02`, `RT-12`–`RT-14`):** Null-prototype tracker state rejecting `__proto__`/`constructor`/`prototype`, forged recovery sanity checks, dynamic `Claim Type` labels, `Client Weight`/`Correct Weight` template aliases, `0`-byte/`.exe` evidence blocking, and `AWB...` prefix matching.
- **UI Polish:** Fixed `.nav-pill.alert` CSS collision inflating sidebar urgent-count badge.

## [1.3.0] — 2026-12-29
- Added `validation-loop/` wild test-case fixtures (`34` public-source reconstructions) and `19` wild-world regression tests (`180/180` pass).

## [1.2.0] — 2026-12-28
- Added Zone Mismatch (`PP15`), RTO-on-Delivered (`PP30`), FSC/ODA/GST Surcharge Drift (`PP31`), 3-Hop COD Remittance Reconciler (`PP28`), Flat-Zone Break-Even Comparator (`PP24`), Tier 1–3 escalation letters, and printable Weight Freeze 6-photo checklist (`161/161` pass).

## [1.0.0] — 2026-12-28
- Initial 9-module offline-first browser workspace, versioned `config/courier-rules.json`, synthetic datasets (`100`–`10,000` rows), and Windows launcher.
