# WeightGuard Engine v2 — Code Critique, Architecture Critique & Upgrade Plan

**Date:** 2026-12-29  
**Goal:** Turn WeightGuard from a collection of utility files + dashboard into a **standalone, inspectable, benchmarked, researcher-grade Deterministic Verification Engine** (`engine-v2/`) with:
1. Full 7-stage execution trace (*what happened at every step, which rule fired, which assumption is missing, what happens next*)
2. Standalone CLI (`node engine-v2/wg-cli.mjs`) for live demos, JSON inspection, and batch audits
3. Reproducible 500-shipment labeled ground-truth eval harness measuring **real** Precision, Recall, F1, False-Positive Rate, Abstention Rate, ₹ MAE, and throughput
4. Clear **"Researcher / Prototype Builder Asking for Calibration"** pitch & demo kit (no hard sales, no fake claims, no unnecessary ZIPs)

---

## 1. Honest Code Audit of Current `app/src/` (What Is Good vs What Is Weak)

### What Is Already Strong
- Zero external runtime deps, pure ES modules, strict CSP, formula-injection safe, PII stripped on export.
- `180 / 180` passing unit + wild-case tests; `O(n+m)` inverted token index (`~11–21 ms`).
- Single-source-of-truth `config/courier-rules.json` synced into `dist/offline-app/bundle.js`.

### Concrete Weaknesses Holding It Back as an "Engine"
1. **God-function monolith (`app/src/engine.mjs`, ~1,100 lines):** Header mapping, SKU join, rate-card pricing, weight math, billing anomalies, duplicate promotion, deadline clock, MAD outlier stats, financial rollups, and prevention recommendations all live inside one giant `auditShipments()` loop. Hard for an external engineer/reviewer to inspect or swap one stage!
2. **Opaque decision path (no structured `trace[]`):** Rows store final strings (`reasons[]`, `dataWarnings[]`), NOT a structured stage-by-stage machine-readable trace (`stage`, `inputs`, `rule_applied`, `output`, `status`, `confidence_impact`). When pitching as a researcher, you MUST be able to *prove* every single transformation step live!
3. **No CLI / programmatic Engine API:** Only usable via browser clicks or importing internal functions. A researcher/engineer reviewing your work wants `wg-cli.mjs audit`, `wg-cli.mjs trace`, `wg-cli.mjs eval`, and `wg-cli.mjs headers`.
4. **No quantitative Evaluation Harness (Precision / Recall / FPR / MAE):** Unit tests check individual assertions, **not** aggregate model quality on a labeled corpus! Without Precision/Recall/FPR/Abstention numbers (with honest `SYNTHETIC` labeling), you can't talk like a researcher comparing *deterministic engine* vs *naive rule (e.g., always divide by 5000)*!
5. **No Baseline Comparison (Ablation Study!):** Real researchers ALWAYS compare **Proposed Engine vs Naive Baseline** (e.g., *Naive `L×B×H/5000` with no flyer/override/dedup/unit guards* vs *WeightGuard Engine v2*) to show empirically *why* every module matters!
6. **Weak `next_actions[]` / Calibration Hints:** Rows say what went wrong, not a crisp ordered machine-readable list of *what the seller/ops team must check or do next* (`VERIFY_DIVISOR`, `CAPTURE_PACK_PHOTO`, `CHECK_MANIFESTED_FLOOR`, `ESCALATE_TIER1`, `FIX_SKU_MASTER`, etc.).

---

## 2. Step-by-Step Upgrade Roadmap

| Step | Deliverable | What It Proves |
| --- | --- | --- |
| **Step 1 (Done)** | `engine-v2/ENGINE_PLAN.md` | Honest code critique & modular roadmap |
| **Step 2** | `engine-v2/pipeline.mjs` | Composable 7-stage deterministic engine emitting `trace[]`, `assumptions_missing[]`, `next_actions[]`, and `provenance` per shipment (reuses verified `app/src/` primitives — zero duplicate math!) |
| **Step 3** | `engine-v2/wg-cli.mjs` | Standalone researcher CLI: `audit`, `trace`, `headers`, `eval`, `compare-baselines` (works offline on Node 24) |
| **Step 4** | `engine-v2/eval/run_eval.mjs` + `EVAL_REPORT.md` | Generates 500 deterministically labeled synthetic ground-truth shipments (15 scenarios incl. hard negatives) and runs **Ablation Benchmark: Naive `/5000` Baseline vs WeightGuard Engine v2** (live computed Precision, Recall, F1, FPR, Abstention, ₹ MAE, Double-Count Error, ms!) |
| **Step 5** | Self-Review & Fix Loop | Inspect every single FP/FN in `run_eval.mjs`, fix any real bug discovered, re-run `all.test.mjs`, `wild-cases.test.mjs`, and `engine-v2` tests |
| **Step 6** | Visual Trace in UI Drawer + `RESEARCHER_PITCH_AND_DEMO.md` | Render the 7-stage `trace[]` live inside the browser Shipment Detail Drawer + write the exact researcher-framed 5-minute demo script & 3 non-salesy outreach messages asking for calibration data |
