<div align="center">

# WeightGuard — Courier Weight Audit Engine

**100% offline, zero-backend, deterministic courier weight discrepancy & COD reconciliation engine for Indian D2C brands, boutique 3PLs, and e-commerce CA firms.**

[![CI](https://github.com/vedumeena01/courier-weight-audit-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/vedumeena01/courier-weight-audit-engine/actions/workflows/ci.yml)
[![Pages](https://github.com/vedumeena01/courier-weight-audit-engine/actions/workflows/pages.yml/badge.svg)](https://vedumeena01.github.io/courier-weight-audit-engine/)
[![Version](https://img.shields.io/badge/version-2.0.0-0c2340.svg)](CHANGELOG.md)
[![Tests](https://img.shields.io/badge/tests-202%2F202%20passing-15803d.svg)](reports/TEST_REPORT.md)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0%20(zero)-0f766e.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[**Live Interactive Demo**](https://vedumeena01.github.io/courier-weight-audit-engine/demo/) · [**Product Page**](https://vedumeena01.github.io/courier-weight-audit-engine/) · [**Red-Team Audit**](reports/RED_TEAM_JURY_FAILURE_AUDIT.md) · [**Benchmarks**](reports/PERFORMANCE_REPORT.md) · [**Releases (v2.0.0)**](https://github.com/vedumeena01/courier-weight-audit-engine/releases/tag/v2.0.0)

</div>

> **Honest Disclosure:** Working open-source portfolio project (**AI-assisted**) by **Vedprakash Meena** (B.Tech IT, IIIT Sonepat, India). Not affiliated with, endorsed by, or integrated into Shiprocket, Delhivery, XpressBees, DTDC, Blue Dart, or any courier. All bundled datasets, screenshots, and ablation numbers are **`SYNTHETIC DATA — DEMONSTRATION ONLY`**. Zero real customer recoveries, real seller CSV validations, or partnerships are claimed.

---

## Why This Exists

Indian e-commerce sellers face tight dispute deadlines (e.g., **7 working days** documented by Shiprocket, **30 calendar days post-delivery** by Delhivery One), service-specific volumetric divisors (`4500`, `4750`, `5000`, `6000` — not always `5000`), flyer exemptions, credit-note/surcharge drift, and scattered packing photos. Existing cloud tools require uploading sensitive order/PII exports or connecting API keys.

**WeightGuard** runs entirely in local browser memory (or offline Node.js CLI) — **zero uploads, zero backend, zero tracking, zero runtime dependencies.**

---

## Screenshots *(Synthetic Demo Data — Captured from v2.0.0 `file://`)*

| Dashboard Overview | Detail Drawer & Policies | Pre-Shipment & Flat-Zone Calc |
| :---: | :---: | :---: |
| ![WeightGuard Dashboard Overview](docs/assets/dashboard_overview.png) | ![WeightGuard Shipment Detail Drawer](docs/assets/shipment_detail_drawer.png) | ![WeightGuard Pre-Shipment Slab-Trap Calculator](docs/assets/preship_slab_trap.png) |

---

## Architecture — 7-Stage Deterministic Pipeline (`Engine v2.0.0`)

Financial math is **100% deterministic** (zero LLM arithmetic). Every audited shipment exposes a full inspectable trace in both the browser drawer and CLI:

```mermaid
flowchart LR
    A["1. INGEST & NORMALIZE\nCSV/XLSX, BOM, Units,\nDupes, PII Strip"] --> B["2. RULE RESOLUTION\nVersioned JSON, Divisors\n(4500/4750/5000/6000)"]
    B --> C["3. WEIGHT & SLAB MATH\nDead + Tare, Vol, Flyer <=1kg,\nCeiling Slab Guard"]
    C --> D["4. BILLING ANOMALIES\nZone Mismatch, RTO on Deliv,\nFSC / ODA / GST Drift"]
    D --> E["5. IST DEADLINE CLOCK\nUTC+05:30, Holidays,\nAmbiguity & Cutoff Caveats"]
    E --> F["6. EVIDENCE INDEX\nO(n+m) Token Match,\n0-byte/.exe Gate, Human Check"]
    F --> G["7. DECISION & ACTION\n6 Classifications, Trace,\nPolite Drafts & Bulk CSV"]
```

---

## Key Capabilities

| Area | Implemented Modules |
| --- | --- |
| **Data Import** | RFC 4180 + tolerant CSV parser (banner skipping, BOM/UTF-16 detection, duplicate header disambiguation, leading-zero AWB preservation), hardened pure-JS `.xlsx` reader (XML namespaces, Mac `date1904`, streaming zip-bomb abort, `512`-col / `50k`-row caps). |
| **Weight & Billing Math** | Configurable divisors & service overrides (`FedEx Surface 4500`, `Aramex 6000`, `DTDC Surface 4750`, Blue Dart CFT `2700` warning), `Cr` negative credit-note handling, rate-card `%` FSC/GST + `COD Fee`, pre-tax GST/FSC drift checks, `6` non-double-counted ₹ buckets. |
| **COD & Prevention** | Local 3-hop COD remittance reconciler (unremitted COD, net shortfall, duplicate debits/reversals, `RTO_ON_DELIVERED`), Flat-Zone Break-Even Comparator, Pre-Shipment Slab-Trap Calculator, printable Weight Freeze 6-photo SKU checklist. |
| **Deadlines & Evidence** | Timezone-independent IST (`UTC+05:30`) calculator, explicit panel deadline vs rule estimate, `DD/MM` vs `MM/DD` ambiguity flags, date-only cutoff caveat, `O(n+m)` local evidence matcher (`0`-byte & `.jpg.exe` blocked, `AWB...` prefix matching, mandatory human-verification checkbox). |
| **Disputes & Privacy** | Polite editable drafts, Tier 1–3 escalation letters, official blank Delhivery template CSV importer (dynamic `Claim Type`, `Client`/`Correct Weight` aliases, `3,000`-row auto-batching), 12-state tracker (`Object.create(null)` + forged recovery guards), one-click **Delete All Local Data** (wipes COD tables & DOM too). |

---

## Quick Start *(Zero `npm install` Required)*

### Option 1: Try Live in Browser (No Download, Zero Uploads)
Open **[https://vedumeena01.github.io/courier-weight-audit-engine/demo/](https://vedumeena01.github.io/courier-weight-audit-engine/demo/)** and click **Load Demo Data (100)** — all processing stays strictly inside your browser tab.

### Option 2: Run Offline from Source (`Node.js >= 20`, `Python >= 3.8` for server test)
```bash
git clone https://github.com/vedumeena01/courier-weight-audit-engine.git
cd courier-weight-audit-engine

# Rebuild offline bundle + run all 202 automated tests
npm run build
npm test

# Inspect a shipment's 7-stage execution trace via offline CLI
node engine-v2/wg-cli.mjs audit sample-data/shipments_100.csv --sku sample-data/sku_master.csv --rate sample-data/rate_card.csv --as-of 2026-12-28
node engine-v2/wg-cli.mjs trace sample-data/shipments_100.csv 000900000001 --as-of 2026-12-28

# Run 100 -> 10,000 shipment benchmark & synthetic ablation harness
npm run bench
npm run eval
```

### Option 3: Windows Offline Launcher
Download `WEIGHTGUARD_WORKING_APP.zip` from **[Releases (v2.0.0)](https://github.com/vedumeena01/courier-weight-audit-engine/releases/tag/v2.0.0)**, extract, and double-click `dist/offline-app/launch_weightguard.bat` (uses hardened `127.0.0.1` loopback server or falls back to direct `index.html`).

---

## Measured Verification & Benchmarks *(Windows Desktop, Node.js `v24.18.0`)*

### Test Suites (`202 / 202 PASS`, `0` fail, `0` skipped — `1,308 ms`)
| Suite | Tests | Scope |
| --- | ---: | --- |
| `tests/all.test.mjs` | **161** | Mandatory `400g / 30×20×10cm → 1.5kg (NO DISCREPANCY)`, `999/1000/1001g`, overrides, CSV/XLSX, IST deadlines, COD, Flat-Zone, Weight Freeze |
| `tests/wild-cases.test.mjs` | **19** | `34` reconstructed public-source Indian courier scenarios (CFT `2700` vs `27000`, DTDC `4750`, India Post caps, passbook reversals) |
| `engine-v2/test_engine_v2.mjs` | **4** | 7-stage trace, CLI `headers`/`trace`, mandatory negative check |
| `tests/redteam-regression.test.mjs` | **18** | Locks every reproduced exploit/bug from `reports/RED_TEAM_JURY_FAILURE_AUDIT.md` (`RT-01b`–`RT-23`, `SRV-01`, `EV-01/02`) |

### Performance (`npm run bench` — Single-Threaded Synchronous)
| Shipments | CSV Parse (ms) | Audit Engine (ms) | Evidence Match (50 files) (ms) | Total (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 3.70 | 19.66 | 2.69 | **26.04** |
| 1,000 | 14.41 | 50.63 | 3.34 | **68.38** |
| 5,000 | 66.67 | 219.03 | 13.84 | **299.54** |
| 10,000 | 128.23 | 298.05 | 20.32 | **446.60** |

### Red-Team Hardening & Live `file://` E2E
- Completed adversarial review as **Hostile Jury + Cheater + QA Tester + Server Auditor** ([full report](reports/RED_TEAM_JURY_FAILURE_AUDIT.md)), finding and fixing **3 Critical, 12 High, and 11 Medium** defects (credit-note `Cr` sign flip, COD privacy-wipe leak, rate-card `%`/`cod_fee_inr`, tax-inclusive GST/FSC drift, forged tracker recovery, XLSX namespaces/Mac `date1904`/zip-bomb/sparse-col caps, HTTP server `Host`/header/allowlist).
- Live headless Chromium CDP verification directly over `file://` (`1360×840`): **`0` console errors**, **`0` page exceptions**, **`0` external network requests**.

---

## Repository Structure

```text
├── app/                 # Zero-dependency ES-module browser app, build_offline.mjs & src/
├── config/              # Single source of truth: courier-rules.json
├── dist/offline-app/    # Built offline bundle + hardened launch_weightguard.py/.bat
├── docs/                # Architecture, FAQ, onboarding, comparison & v2.0.0 screenshots
├── engine-v2/           # Standalone 7-stage pipeline, wg-cli.mjs & synthetic eval/
├── landing-page/        # Static GitHub Pages showcase linking to /demo/
├── reports/             # Red-team audit, test, perf, privacy & known-limitations reports
├── research/            # Verified courier rules, conflicts, GitHub scan & standards notes
├── sample-data/         # Watermarked synthetic CSVs (100 / 1k / 5k / 10k) + SKU + rate card
├── tests/               # 202 automated tests + benchmarks
└── validation-loop/     # Public wild header/case JSON fixtures (zero outreach/PII data)
```

---

## Honest Limitations & Next Validation Steps

1. **Zero real seller CSV exports tested yet** — column aliases are derived from public docs; please share **header-row-only (0 data rows)** samples via the [Courier Header Sample](.github/ISSUE_TEMPLATE/courier_header_sample.md) template to calibrate real schemas.
2. **Synthetic evaluation caveat** — `engine-v2/eval/EVAL_REPORT.md` (`100.0%` Precision / `0.0%` FPR in Strict High-Only mode) is a **self-consistent synthetic regression ablation**, *not* real-world courier accuracy.
3. **No auto-submission or scraping** — WeightGuard never logs into couriers, bypasses CAPTCHAs, or guarantees dispute approval (real approval depends on physical packing proof and courier policy).
4. **Market context** — Paid Indian tools already exist (e.g., ShipJasoos, Veritally, CleverBooks, LogiRecon); this project explores the zero-upload offline-first niche.
5. **Working name note** — `WeightGuard` trademark clearance (IP India Classes `9, 35, 42`) has not been filed.

---

## License & Author

Released under the [MIT License](LICENSE) · Built by **Vedprakash Meena** (B.Tech IT, IIIT Sonepat, India) · AI-assisted engineering & research project.  
See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before opening issues or PRs.
