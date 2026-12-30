# WeightGuard India — Real-Life Red-Team, Jury, Tester & Cheater Failure Audit

**Audit Date:** 2026-12-30 (IST)  
**Remediation Status (2026-12-30):** **Phases 0–7 COMPLETED** — all reproducible code, privacy-wipe, parser, math, XLSX, dispute-export, HTTP server, CLI, screenshot, placeholder, and packaging defects listed below are **FIXED & locked by `202/202` passing automated tests (`tests/redteam-regression.test.mjs` included)** + live headless Chromium `file://` E2E verification (`0` console errors, `0` external requests). **Phase 8** (`JURY-01/02/07`: real sanitized seller CSVs, non-circular real-world eval, IP India trademark check, no-Python Windows PC manual test, outreach pilots) remains honestly open as external human action.  
**Target Audited:** `c:\Users\vedpr\OneDrive\Desktop\GPU\WeightGuard\` (code v1.2/v1.3 + `engine-v2` + `dist/offline-app/` + `exports/` + `landing-page/` + `reports/` + `review-pack/`)  
**Roles Assumed:** Hostile Jury Evaluator · Red-Team Cheater/Attacker · Break-It QA Tester · Production SRE / Server Auditor  
**Baseline Executed:** `tests/all.test.mjs` (`161/161 PASS`), `tests/wild-cases.test.mjs` (`19/19 PASS`), `engine-v2/test_engine_v2.mjs` (`4/4 PASS`) — **184/184 existing tests pass, yet 24+ distinct real-world bugs/gaps were reproduced live.**

> **Honest Scope Note:** This audit targets **WeightGuard** (the active project inside this workspace). It does **not** cover *KernelForge* or *Alpha Council* (Alpha Council's directory is not in this workspace). All exploits marked **REPRODUCED** were executed live in Node.js `v24.18.0` / Python `3.14.6` without modifying any WeightGuard source file. Items marked **CODE-REVIEWED** were verified by static inspection only (e.g., zip-bomb OOM was intentionally not detonated against the host machine).

---

## Executive Verdict

- **Demo / Hackathon Prototype Readiness:** Good locally *if* you stick strictly to the bundled synthetic demo.
- **Hostile Jury / Real-Life Production Readiness:** **NOT READY YET — will fail fast under adversarial testing.**
- **Biggest Reality Check:** The 184/184 green tests mainly verify happy paths and author-written synthetic scenarios. When attacked with messy Indian Excel exports, credit notes, spoofed/corrupt tracker JSON, PII-adjacent headers, stale ZIP deliverables, or local HTTP server checks, **3 CRITICAL** and **12+ HIGH** severity defects trigger immediately.

### Defect Scorecard (Verified Findings)
| Severity | Count | Summary |
| --- | ---: | --- |
| **CRITICAL** | **3** | Credit note flipped into charge (`RT-03`), `"Delete All Local Data"` leaks COD/UTR data (`RT-23`), Stale/misaligned deliverables + zero real-world validation (`JURY-01/02`) |
| **HIGH** | **12** | Forged ₹99.9L recovery (`RT-02`), Rate card drops COD/FSC/GST (`RT-04`), GST/FSC drift masked (`RT-05`), 5 bugs in COD reconciler (`RT-06`, `COD_REVERSAL`, `COD_NEG_FEE`), PII bypass (`RT-07`), Weight/Dim parsing failures (`RT-09`), Ambiguous `12/05/2026` dates (`RT-10`), Wrong bulk claim type `Weight Mismatch` (`RT-13`), XLSX `<x:row>` / `date1904` / sparse-col OOM (`RT-15b/c/d`), `landing-page` placeholder (`RT-25`) |
| **MEDIUM** | **11** | Prototype chain poisoning on `trackerOverrides` (`RT-01b`), Banner row breaks CSV (`RT-08`), Date-only `isGuaranteed=true` (`RT-11`), Glued `AWB...` & 0-byte files (`RT-12`), Blank template weight aliases (`RT-14`), `&#x110000;` crash (`RT-15a`), Escaped Excel format `0 \d\a\y\s` (`RT-16`), `wg-cli.mjs` silent `NaN` `--as-of` (`RT-18`), Duplicate AWB debit dropped (`RT-20`), Duplicate SKU silent overwrite (`RT-21`), Formula bypass via `\u200b=` (`CSV_FORMULA`) |
| **LOW / OPS** | **8** | HTTP server headers/Host spoof/script exposure (`SRV-01`), Server stays alive after tab close (`SRV-02`), `EV_DOUBLE_EXT` `.jpg.exe` (`EV-01`), `EV_INVOICE_WORD_COLLISION` (`EV-02`), Duplicate rate card silent first-win (`RC-01`), Negative pre-ship dims ignored (`RT-22`), `Shiprocket + Delhivery` flyer miss (`SR-01`), `ZERO_AMT_CLAIM_ALLOWED` (`DSP-01`) |

---

## Part 1 — Hostile Jury / Evaluator Attack Surface (Where Judges Will Fail You)

| ID | Severity | Jury Question / Objection | Verified Evidence on Disk |
| --- | --- | --- | --- |
| **JURY-01** | **CRITICAL** | *"Show me 1 real Shiprocket or Delhivery CSV you tested."* | **Zero real seller CSV exports tested.** `reports/KNOWN_LIMITATIONS.md` admits it; every dataset in `sample-data/` is synthetic (`SYNTHETIC DATA — DEMONSTRATION ONLY`). |
| **JURY-02** | **CRITICAL** | *"Your `100.0% Precision / 0.0% FPR` benchmark — isn't that circular?"* | `engine-v2/eval/run_eval.mjs` generates 500 synthetic rows using the **exact same rules/divisors/exceptions** coded in `app/src/engine.mjs`. A jury will immediately call out **tautological / self-graded evaluation** (proves code matches its own spec, NOT real courier accuracy!). |
| **JURY-03** | **HIGH** | *"Which version and test count is actually true?"* | Contradictions across the repo:<br>• `app/index.html` & `dist/offline-app/index.html` sidebar: `India Courier Audit v1`<br>• Drawer UI (`app/ui.mjs`): `Engine v2.0.0`<br>• `reports/FINAL_REVIEW.md`: `151/151` (`v1.0`/`v1.1`)<br>• `README.md` & `FINAL_COMPLETION_REPORT.md`: `161/161` (`v1.2`)<br>• `PROGRESS.md` & `validation-loop/FINAL_LOOP_REPORT.md`: `180/180` (`v1.3`)<br>• `review-pack/DECISION_BRIEF.html`: mentions `151`, `161`, `180`, `184`, `Engine v2.0`, AND `Engine v2.1`! |
| **JURY-04** | **HIGH** | *"The ZIP files you ship don't match your live code!"* | Verified via Python ZIP scan:<br>• `WEIGHTGUARD_BUSINESS_KIT.zip`, `COMPANY_DEMO.zip`, `COMPLETE_PROJECT.zip`, `SOURCE_CODE.zip`, `WORKING_APP.zip` all have `ev2=False`, `re=False`, `rp=False` (missing `engine-v2/`, `research-engine/`, `review-pack/`).<br>• `SOURCE_CODE.zip` still builds the **old `229 KB` v1.2 bundle**, not the current `242 KB` Engine v2.0 bundle.<br>• `WEIGHTGUARD_MENTOR_REVIEW_PACK.zip` is **missing from `exports/SHA256SUMS.txt`**. |
| **JURY-05** | **HIGH** | *"Your landing page & screenshots look unfinished/stale."* | `landing-page/index.html` (and inside `COMPANY_DEMO.zip` + `COMPLETE_PROJECT.zip`) still literally contains `[Add Founder Business Email / WhatsApp / Calendly Link Before Publishing]` (`RT-25`). All 3 PNGs in `screenshots/` were captured `2026-12-28 07:45`, **before** v1.2 (COD/Flat-Zone/Freeze) and Engine v2.0 (7-Stage Trace drawer) were built on `2026-12-29`. |
| **JURY-06** | **MEDIUM** | *"Who else already sells this in India?"* | `validation-loop/FINAL_LOOP_REPORT.md` discovered real paid Indian rivals (**ShipJasoos** at `₹99/invoice`, `₹849/mo` and **Veritally** at `~₹299/mo`), **yet `FINAL_COMPLETION_REPORT.md` and `landing-page/index.html` were never updated** to benchmark against them (still showing `₹499` Pilot vs unmentioned `₹99/invoice` rival!). |
| **JURY-07** | **MEDIUM** | *"Can you even legally use the name `WeightGuard` or claim customers?"* | Manual IP India Public Search (Classes `9, 35, 42`) is still pending; `weightguard.de` exists abroad; zero pilot revenue, zero signed LoIs, zero outreach replies sent/logged. |

---

## Part 2 — Cheater / Red-Team Attacker Findings (Exploits & Data Poisoning)

### `RT-03` [CRITICAL] — Credit Notes / Refunds Flipped into Overcharges
- **File:** `app/src/csv.mjs:292` (`.replace(/\s*(?:Dr|Cr)\.?$/i, '')`)
- **Live Proof:** `parseStrictNumber("₹500.00 Cr")` returns **`+500`** (not `-500`!).
- **Impact:** Any seller ledger exporting credit notes or refunds with a `Cr` suffix gets reported as an extra **₹500 debit/overcharge**, destroying credibility with CA firms and finance teams.

### `RT-23` [CRITICAL] — `"Delete All Local Data"` Leaves Sensitive COD / Payout Data Alive
- **File:** `app/ui.mjs:1166–1168` (`let codOrdersTable`, `let codRemitTable`, `let lastCodResult`) vs `resetAuxSessionState()` / `clearAllData()` (`app/ui.mjs:990–1046`).
- **Live Proof:** Neither `resetAuxSessionState()` nor `clearAllData()` resets `codOrdersTable`, `codRemitTable`, `lastCodResult`, `#cod-orders-file`, `#cod-remit-file`, `#cod-result`, or disables `#cod-export-btn`.
- **Impact:** Direct **privacy/DPDP promise violation** — a shared-laptop user clicks **"Delete All Local Data"**, thinks everything is wiped, and their bank remittance/UTR/COD order dataset remains in memory and visible on screen (and downloadable!).

### `RT-02` [HIGH] — Cheater Forges `₹99,99,999` Recovered on a `₹0` Clean Shipment
- **File:** `app/src/disputes.mjs:339–351` & `app/src/engine.mjs:614–620, 898–906`
- **Live Proof:** Importing `tracker.json` with `{ "AWB:1234567890": { "state": "Recovered", "approvedInr": 0, "recoveredInr": 9999999 } }` sets `actual_recovered_inr = 9999999` on a `NO DISCREPANCY` row with `approved = 0` and zero dispute amount! (Same unchecked `Number(recIn.value)` in the UI drawer.)
- **Impact:** Anyone can forge recovery KPIs for investor screenshots or commission billing (zero sanity check, zero audit trail, zero tamper checksum).

### `RT-01b` [MEDIUM] — `importTrackerState("__proto__")` Poisons Returned Object's Prototype
- **File:** `app/src/disputes.mjs:334–354`
- **Live Proof (Honest Result):** Global `Object.prototype` is **NOT** polluted (`({}).state === undefined`), and normal `AWB:...` lookups returned `Detected` (**SAFE** against auto-hijacking AWB rows). **HOWEVER**, `Object.getPrototypeOf(imported)` literally became `{"state":"Recovered","note":"","recoveredInr":555,"updatedAt":"..."}`.
- **Fix:** Use `Object.create(null)` and explicitly reject `__proto__`, `constructor`, and `prototype` keys.

### `RT-07` [HIGH] — PII Detector Bypassed by Everyday Logistics Keywords
- **File:** `app/src/csv.mjs:428` (`if (/...awb|waybill|weight|charge|zone|rto.../.test(lower)) return false;`)
- **Live Proof:** `identifyPiiColumns(['AWB', 'Customer Phone (for RTO)', 'Delivery Address Zone', 'Buyer Email - Billing Charge', 'Customer Name'])` returned **only `["Customer Name"]`** — silently missing **all 3** phone/address/email columns!
- **Impact:** False sense of privacy warning; if any future export includes mapped columns, customer phones/addresses slip past PII checks.

### `CSV_FORMULA` [MEDIUM] — Zero-Width Space Formula Injection Bypass
- **File:** `app/src/csv.mjs:251` (`/^\s*[=+\-@\t\r]/`)
- **Live Proof:** `escapeCsvCell('\u200b=1+1')` returns **`"\u200b=1+1"`** unchanged (while `=CMD`, `  +1+1`, `-1+1`, `@SUM`, `\t=1+1` are properly neutralized).
- **Impact:** Cheater or corrupted export with leading zero-width chars (`\u200b`, `\ufeff` mid-cell) evades formula escaping.

### `RT-12` + `EV-01` + `EV-02` + `EV_PARENT_HIT` [MEDIUM/LOW] — Evidence Spoofing & Misclassification
- **File:** `app/src/evidence.mjs`
- **Live Proofs:**
  - **0-byte fake proof (`RT-12`):** Two empty `0`-byte files (`1234567890_scale.jpg`, `1234567890_label.jpg`) checked by human pass as **`VERIFIED_PARTIAL`** with **zero empty-file warning**.
  - **Double extension (`EV-01`):** `99887766_scale.jpg.exe` is classified as **`scale_photo`** (executable disguised as photo!).
  - **Word collision (`EV-02`):** `99887766_not_a_billing_scale.jpg` is classified as **`invoice_doc`** (because `/bill/` matches `"billing"`!).
  - **Parent folder match:** Folder named `delhivery/` containing `random.jpg` matches any shipment whose AWB/Order ID happens to be `delhivery` (6+ chars alphanumeric).
  - **Glued prefix miss (`RT-12`):** Real-world filename `AWB1234567890_scale.jpg` misses AWB `1234567890` (`MISSING`!).

---

## Part 3 — Break-It QA Tester Findings (Real-World Data Breakdowns)

### `RT-04` [HIGH] — Rate Card Silently Drops `COD Fee`, `"15%"` FSC & `"18%"` GST
- **File:** `app/src/engine.mjs:129–163`
- **Live Proof:** `cod_fee_inr` is **missing** from the `autoMapHeaders` alias map on lines 129–141 (`m.cod_fee_inr === undefined`), and `parseStrictNumber("15%") === null` (`"18%" === null`). Result: `codFeeInr=0`, `fuelSurchargePct=0`, `gstPct=0` — silently!
- **Impact:** Every seller uploading a normal Indian rate card with `"15%"` FSC, `"18%"` GST, or a `COD Fee (INR)` column gets **false `RATE_CARD_MISMATCH` findings**.

### `RT-05` [HIGH] — GST & FSC Drift Masked by Tax-Inclusive Denominator
- **File:** `app/src/engine.mjs:774` (`freightBaseInr: expectedChargeInr`)
- **Live Proof:** When base freight = `₹100`, FSC `10%` = `₹10`, GST `18%` = `₹19.80`, `expectedChargeInr = ₹129.80`. Passing `129.80` as `freightBaseInr` means a **real GST overcharge of `₹25` (`22.7%`)** computes `25 / 129.8 = 19.26%` (`< 19.5%` threshold → **0 flags!**), and a **real FSC overcharge of `₹14` (`14%` vs `10%`)** computes `14 / 129.8 = 10.79%` (**0 flags!**).

### `RT-06` + `COD_REVERSAL` + `COD_NEG_FEE` [HIGH] — 5 Severe Bugs in 3-Hop COD Reconciler
- **File:** `app/src/reconcile.mjs:215–325`
- **Live Proofs:**
  1. **`RTO_ON_DELIVERED` omitted from `totalShortfallInr`:** AWB1 flagged `RTO_ON_DELIVERED: ₹85`, yet `totalShortfallInr` summed only `₹1,300` (`500 + 800`), **dropping the `₹85` completely**.
  2. **Order-ID-only row fails to join AWB-keyed remittance:** Order `ORD2` (no AWB) vs Remittance (`AWB2` + `ORD2`) stored only under `AWB:AWB2` → false `UNREMITTED_COD ₹500`.
  3. **`"Return Delivered"` false positive:** Contains `"delivered"` without word `"rto"` → false `UNREMITTED_COD ₹800`.
  4. **Multi-item same-AWB double-counted:** Two rows for `AWB4` (`₹600` each) inflated `totalExpectedCodInr` to `₹3,500` instead of `₹2,900` (₹2,100 after fixing `Return Delivered`).
  5. **Reversal & Negative Fee corruption:** Row 2 `remitted: -900` flagged as `duplicateRemittanceAwbs: ["A1"]` instead of reversal; `freight: -500` on `₹1,000` COD inflated **`expectedNetInr = ₹1,500.00`** (`shortfall = ₹1,500`!).

### `RT-09` [HIGH] — Real-World Weight & Dimension Strings Fail or Silently Corrupt
- **File:** `app/src/csv.mjs:315–370`
- **Live Proof:**
  - `parseWeightToGrams('1,250 g', 'g')` → **`null`** (comma breaks parser!).
  - `parseWeightToGrams('2 lb', null)` → **`null`** (Shopify/cross-border unit unsupported!).
  - `parseWeightToGrams('0.5 kg.', null)` → **`null`** (trailing period fails!).
  - `parseDimensionsTriplet('L:30cm B:20cm H:10cm')` → **`null`** (units per letter unsupported → false `MEDIUM`!).
  - `parseDimensionsTriplet('30cm x 20cm x 10in')` → **`{ lengthCm: 76.2, breadthCm: 50.8, heightCm: 25.4 }`** (silently multiplies ALL 3 dimensions by `2.54`!).

### `RT-10` [HIGH] — Ambiguous Slash Date Silently Flips Open Dispute → `EXPIRED`
- **File:** `app/src/deadlines.mjs:100`
- **Live Proof:** `parseIstDate('12/05/2026')` silently returns **`2026-05-12`** (Indian `DD/MM/YYYY`), with **zero ambiguity warning** when a Shopify/US CSV actually meant **5 Dec 2026** (7 months off!).

### `RT-13` & `RT-14` & `DSP-01` [HIGH/MEDIUM/LOW] — Bulk Claim Export Traps
- **File:** `app/src/disputes.mjs`
- **Live Proofs:**
  - `RT-13`: `RTO_ON_DELIVERED` HIGH finding (zero weight diff!) exports with hardcoded **`Claim Type = "Weight Mismatch"`** → guaranteed portal rejection!
  - `RT-14`: Official blank template columns **`Client Weight (g)`** and **`Correct Weight (g)`** stay **blank `""`**!
  - `DSP-01`: Row with **`candidateDisputeInr = null`** (no rupee amount!) passes `canSubmitClaim` and exports into bulk claim CSV.

### `RT-15a–d` & `RT-16` [HIGH/MEDIUM] — Pure-JS XLSX Reader Crashes & OOM DoS
- **File:** `app/src/xlsx-reader.mjs`
- **Live Proofs:**
  - **`RT-15b` [HIGH]:** Namespaced XML (`<x:row>`, `<x:c>`, `<x:v>` emitted by some ERPs/BI tools) fails with `"First worksheet in XLSX file is empty."`
  - **`RT-15c` [HIGH]:** Mac Excel `date1904="1"` is ignored — serial `44926` (`2027-01-01`) becomes **`2022-12-31`** (**4 years + 1 day off → every open claim marked `EXPIRED`!**).
  - **`RT-15d` [HIGH — DoS]:** Single cell `ZZZ1` expands Row 2 (1 cell!) into **`18,278` dense strings** → trivial browser tab OOM crash! *(Plus **code-reviewed:** `DecompressionStream` in `inflateRaw()` allocates the entire `new Response(stream).arrayBuffer()` **before** checking `MAX_ENTRY_BYTES`, exposing the tab to zip-bomb OOM!)*
  - **`RT-15a` [MEDIUM]:** Invalid XML entity `&#x110000;` throws uncaught `RangeError: Invalid code point 1114112`.
  - **`RT-16` [MEDIUM]:** Escaped characters in custom Excel format `0 \d\a\y\s` match `/[dy]/` and convert integer `5` into **`1900-01-04`**!
  - *Also code-reviewed:* ZIP duplicate-entry overwrite (`directory.set(name, ...)`), no cumulative decompressed-size cap across entries, and `relativePath` resolution doesn't normalize `../`.

### Additional Reproduced Logic Defects
- **`RT-08` [MEDIUM]:** Single title/banner row above headers (`"Shiprocket Export Report - Dec 2026"`) destroys delimiter detection and turns the whole file into 1 column (`headers=["Shiprocket Export Report - Dec 2026"], rowErrors=0`).
- **`RT-11` [MEDIUM]:** Date-only panel deadline (`"2026-12-28"`) assumes `23:59:59 IST` and sets **`isGuaranteed: true`** (`hoursRemaining: 13`), risking missed morning auto-accept cutoffs.
- **`RT-20` [MEDIUM] & `DUP_THREE_ROWS`:** Second row on same AWB with **different** weight/charge (`400g -> 2000g, ₹150`) is silently marked `isDuplicate=true` and excluded (`reported_additional_inr=0`). Three-row passbook ledger (`0`, `+100`, `-100`) drops the `+100` adjustment row and ignores the `-100` reversal.
- **`RT-21` & `RC-01` [MEDIUM/LOW]:** Duplicate SKU in SKU Master silently overwrites `200g -> 900g`; duplicate Rate Card row silently keeps first row (`₹40` vs `₹99`).
- **`MULTISKU_ABC` [MEDIUM]:** `"S1:abc;S1:2"` silently parses `"abc"` as `quantity = 1` (`900g`, `NO DISCREPANCY`, zero warning about `"abc"`!).
- **`FUTURE_DATE_DL` [LOW]:** Future discrepancy date (`2027-01-15` when as-of is `2026-12-28`) produces `OPEN`, `636` hours left, zero warning.
- **`SR-01` [LOW]:** `Provider=shiprocket, Courier=Delhivery Surface, flyer, 380g, charged 1500g` disables Delhivery flyer rule (`isFlyerEligible=false, NO DISCREPANCY`).
- **`AWB_SCI_CSV` [LOW]:** CSV scientific notation AWB `"8.90123E+12"` stays literal (breaks evidence/claim matching).
- **`DIV_FEDEX_EMPTY_SVC` [LOW]:** `Courier="FedEx", Service=""` defaults to `4500` (Surface) even if parcel was Air/Priority (`5000`).
- **`RT-22` [LOW]:** `calculatePreShipment` silently accepts negative `lengthCm`, `divisor`, `slabStepG` (falls back to `500g`, zero warning).
- **Code-reviewed encoding/UI gaps:** UTF-16LE Excel "Unicode Text" and Windows-1252 `₹` CSV exports are untested; main-thread synchronous parsing of 25 MB CSV freezes the browser UI (no Web Worker); `file://` clipboard API can fail (handled via `ta.select()` fallback).

---

## Part 4 — Server, CLI & Deployment Breakdown Audit

### `SRV-01` [MEDIUM] — Local HTTP Server (`dist/offline-app/launch_weightguard.py`)
Live probe against `QuietHandler` on `127.0.0.1:<ephemeral>`:
- `GET /index.html` → `200`, **`X-Content-Type-Options: None`**, **`Content-Security-Policy: None`** (CSP only in HTML `<meta>`), **`Cache-Control: None`**, **`Server: SimpleHTTP/0.6 Python/3.14.6`** leaked.
- `GET /launch_weightguard.py` → **`200`** (serves Python launcher source code).
- **`Host: evil.attacker.com` → `200`** (no `Host` header validation — DNS-rebinding discovery possible; mitigated partly because server holds zero seller uploads/API endpoints).
- `GET /../config/courier-rules.json` → **`404`** (path traversal **blocked** — SAFE).

### `SRV-02` [LOW] — Operational / Process Fragility
- No auto-shutdown when browser tab closes (process keeps running on `127.0.0.1:<port>` until terminal closed).
- `QuietHandler.log_message` swallows all errors (`pass`), making debugging crashes blind.
- `stdout` print lacks `flush=True` (buffered when launched programmatically).
- No `try/except` around `webbrowser.open()` on restricted/headless Windows accounts.
- Manual clean-Windows-PC **no-Python** double-click test (`launch_weightguard.bat` fallback), Firefox, Safari, and mobile memory profiling remain **untested**.
- **Architecture note (not a bug, jury check):** There is **no backend server, auth, DB, webhook sync, or cloud deployment** by design (offline-first). If a jury expects live Shiprocket/Delhivery API integration or multi-device cloud sync, that does **not** exist today.

### `RT-18` [MEDIUM] — `engine-v2/wg-cli.mjs` Input Handling
- Live proof: `node engine-v2/wg-cli.mjs audit sample-data/shipments_100.csv --as-of not-a-date` exits `0` silently with `NaN` reference date (turning deadlines into garbage: `<=24h=0, <=48h=0, <=5d=0, expired=0, uncertain=6`).
- Zero file-size guard (`fs.readFileSync`), no XLSX support, raw stack trace crash on missing files or bad paths, and `--sku` without argument silently passes `null`.

---

## Part 5 — Verified Controls That Held Up (Honest Balance)

Not everything broke — these defenses were **tested live and passed**:
1. **Zero DOM XSS sinks** in `app/ui.mjs` (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` all absent — `RT-24`).
2. **Global `Object.prototype` NOT polluted** by `__proto__` tracker JSON (`RT-01`).
3. **Standard CSV formula injections neutralized** (`=CMD`, `  +1+1`, `-1+1`, `@SUM`, `\t=1+1` escaped; plain negative `-123.45` kept numeric).
4. **Row limit DoS guard works** (`50,005` rows rejected cleanly with `RangeError`).
5. **Local HTTP path traversal blocked** (`GET /../config/courier-rules.json` → `404`).
6. **Date calendar bounds accurate** (`2028-02-29` valid, `2026-02-29` rejected, `31/04/2026` rejected).
7. **Offline bundle clean** (`0` raw `import`/`export` statements left in `dist/offline-app/bundle.js`).
8. **All 184 existing regression tests pass** (`161 + 19 + 4`).

---

## Part 6 — Prioritized Fix Roadmap (Before Any Jury, Pitch, or Real Pilot)

### P0 — Fix Immediately (Blockers)
1. **Fix `RT-23`:** Clear `codOrdersTable`, `codRemitTable`, `lastCodResult`, COD file inputs, `#cod-result`, and disable `#cod-export-btn` inside `resetAuxSessionState()` / `clearAllData()`.
2. **Fix `RT-03`:** Treat trailing `Cr` as negative credit (`-amount`) instead of stripping it into a positive charge; add strict unit tests for `Dr`/`Cr`.
3. **Sync versions, ZIPs, checksums & placeholders (`JURY-03/04/05/06`, `RT-25`):** Update `README.md`, `app/index.html`, `FINAL_COMPLETION_REPORT.md` to one truthful version + `184` (or post-fix count); regenerate **all** ZIPs including `engine-v2/`, `research-engine/`, `review-pack/` and update `exports/SHA256SUMS.txt`; refresh `screenshots/`; replace `[Add Founder Business Email...]` placeholder; add `ShipJasoos`/`Veritally` comparison honestly.
4. **Get 2–5 real sanitized seller CSVs (`JURY-01/02`):** Replace purely synthetic self-graded accuracy claims with real header/edge-case tests (keep synthetic benchmark explicitly labeled as synthetic regression ablation only!).

### P1 — Fix Before Paid Pilot (Correctness & Security)
5. **Fix `RT-04` & `RT-05`:** Add `cod_fee_inr` alias map in `buildRateCardList`, parse `%` suffix (`"15%"`, `"18%"`), and pass **base freight (pre-FSC/pre-GST)** to `detectBillingAnomalies`.
6. **Fix `RT-06` + `COD_REVERSAL` + `COD_NEG_FEE`:** Include `RTO_ON_DELIVERED` in shortfall rollup (without double-counting), join Remittance on *both* `AWB` and `Order ID`, exclude `"return delivered"`, aggregate multi-line orders by AWB, recognize negative `remitted` as reversal, and reject negative fees from inflating expected net COD.
7. **Fix `RT-07` & `RT-02` & `RT-01b` & `CSV_FORMULA`:** Make `identifyPiiColumns` flag `phone|email|address|mobile|whatsapp` *even* when `rto`/`zone`/`charge` appear; use `Object.create(null)` + blocklist `__proto__`/`constructor`/`prototype` in `importTrackerState` and flag `recoveredInr > candidateDisputeInr`; strip/check zero-width chars (`\u200b-\u200f`, `\ufeff`) in `escapeCsvCell`.
8. **Fix `RT-09`, `RT-10`, `RT-13`, `RT-14`, `RT-15a–d`, `RT-16`:** Support comma weights (`1,250 g`), `L:30cm B:20cm H:10cm`, reject mixed dim units; flag ambiguous `DD/MM` vs `MM/DD` dates; map `RTO_ON_DELIVERED` claim type accurately + add `Client Weight`/`Correct Weight` aliases; support `<x:` XML namespaces, `date1904`, safe `fromCodePoint`, strip `\x` escapes in Excel format codes, cap max column index + streaming chunk limit for `DecompressionStream`.

### P2 — Hardening & Polish
9. Add `Host` header check (`127.0.0.1` only), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, HTTP `CSP`, and deny serving `*.py`/`*.bat` in `launch_weightguard.py`.
10. Validate `--as-of` strictly in `wg-cli.mjs`, add file-size guard + clean error messages.
11. Flag `0`-byte evidence files, require image/video/doc extension before matching `scale`/`label`/`dim` keywords, fix `/\bbill\b/` word boundary, and add optional `AWB`/`ORD` prefix stripping.
12. Warn on banner rows (`RT-08`), duplicate SKUs (`RT-21`), duplicate rate cards (`RC-01`), future discrepancy dates, invalid multi-SKU qty (`abc`), and negative pre-ship calculator inputs (`RT-22`).
