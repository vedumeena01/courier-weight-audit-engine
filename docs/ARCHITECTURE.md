# WeightGuard India — Technical Architecture

**Version:** 1.0 (Local-First / Zero-Backend Edition)  
**Author:** Vedprakash Meena (B.Tech IT, IIIT Sonepat, India)

## Design Principles
1. **Zero mandatory infrastructure:** Pure HTML5, CSS3, and ES2022 JavaScript modules. Runs on Windows/Linux/macOS with zero backend, zero database, zero paid APIs, and zero remote CDNs.
2. **Deterministic finance first:** All weight slabs, volumetric calculations, flyer-rule flags, and rupee rollups use deterministic arithmetic with floating-point epsilon guards. Statistical outlier detection (`MAD` around peer median) is strictly advisory (`LOW CONFIDENCE`).
3. **Offline dual-mode packaging:** Clean ES modules under `app/src/` for development and Node.js testing (`node --test`), plus a zero-dependency bundler (`app/build_offline.mjs`) producing `dist/offline-app/` (classic `<script src="./bundle.js">` working over `file://` AND optional `launch_weightguard.bat` / `launch_weightguard.py` loopback HTTP launcher).
4. **Defense-in-depth privacy:** Strict CSP (`default-src 'self'`), zero `innerHTML`/`eval`, formula-injection-guarded CSV export, PII column detection & omission, and zero default `localStorage`/`IndexedDB` writes.

## Module Architecture

| Module | File | Responsibility |
| --- | --- | --- |
| Import & Safety | `app/src/csv.mjs` | RFC 4180 CSV parser, BOM stripping, duplicate header resolver, unit detection (`g`/`kg`/`cm`/`mm`/`m`/`in`), leading-zero string IDs, INR formatter, PII detector, formula-guarded serializer |
| Optional XLSX | `app/src/xlsx-reader.mjs` | Pure-JS OOXML ZIP reader (`store`/`deflate` via built-in `DecompressionStream`), shared strings & inline string decoding |
| Rules Config | `app/src/rules.mjs` + `config/courier-rules.json` | Versioned provider rules (`shiprocket`, `delhivery`, `xpressbees`, `dtdc`, `bluedart`, `generic`) with uncertainty flags |
| Deadlines | `app/src/deadlines.mjs` | IST (`UTC+05:30`) date parser, calendar vs working days, configurable holidays & Saturdays, explicit panel override, delivered-date gating |
| Audit & Prevention | `app/src/engine.mjs` | Weight/slab/volumetric math, flyer `≤1 kg` check, multi-SKU/multi-package handling, rate-card matching, 6 separated financial buckets, deduplication, 6-level explainable classifications, advisory MAD outlier check, prevention recommendations, Pre-Shipment Slab-Trap Calculator |
| Evidence Matcher | `app/src/evidence.mjs` | Token-boundary filename matching (`(?<![A-Za-z0-9])TOKEN(?![A-Za-z0-9])`), evidence type classifier, mandatory human-verification flag |
| Disputes & Tracker | `app/src/disputes.mjs` | 12-state lifecycle tracker, duplicate active claim blocker, polite editable dispute drafts, official blank template importer, explicit JSON backup/restore |
| UI Controller | `app/ui.mjs` + `app/index.html` + `app/styles.css` | 6-view responsive ops console, 50-row pagination, safe SVG charts, shipment detail drawer |
| Offline Bundler | `app/build_offline.mjs` | Generates `app/src/demo-data.mjs` and `dist/offline-app/` (Windows `.bat` & `.py` launchers) |

## Non-Double-Counting Financial Model
1. `reported_additional_inr` — Explicit extra-charge column reported by courier CSV (unique AWB rows only).
2. `estimated_billing_diff_inr` — `actual_charge - expected_charge` (rate card or CSV applied charge).
3. `potentially_disputable_inr` — Unique, non-expired, unclaimed `HIGH` / `MEDIUM` findings with valid rupee amount.
4. `submitted_claim_inr` — Lifecycle ∈ `{Submitted, Under review, Escalated}`.
5. `approved_inr` — Lifecycle ∈ `{Accepted, Credit issued, Recovered}`.
6. `actual_recovered_inr` — Lifecycle === `Recovered` (explicit confirmed credit only).
