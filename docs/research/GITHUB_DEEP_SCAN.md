# GitHub Deep Scan — WeightGuard Engine v2 Competitive & Related-Work Landscape

> **Scan Date:** 2026-12-29  
> **Scope:** Live web search across `site:github.com` (plus directly linked PyPI/npm packages) covering Shiprocket, Delhivery, DTDC, XpressBees, BlueDart, Trackon, Ecom Express, Shadowfax, Cointab B2B courier assignments, freight/parcel/3PL audit engines, EDI 210, volumetric/DIM weight audits, Indian invoice/GST reconciliation, and local-first zero-upload auditors.  
> **Verification Policy:** **Strictly verified facts only.** Star counts, commit dates, license tags, and internal file layouts are **omitted** wherever not explicitly returned in live search results. Unconfirmed or non-existent repos mentioned previously are logged separately in Section 8.

---

## 1. Executive Summary

- **Total Confirmed Unique GitHub Repositories:** **52** distinct repos (plus **4** directly linked PyPI/npm packages whose GitHub owner/slug was not explicitly returned in snippets, and **3** unconfirmed/not-found repo names flagged in Section 8).
- **The Core Gap WeightGuard Engine v2 Fills:**  
  No single verified open-source repository combines **all five** pillars of WeightGuard Engine v2:
  1. **7-stage deterministic audit trace** (reproducible, inspectable step-by-step math — not a black-box notebook or LLM verdict)
  2. **100% offline, browser-local execution** (zero-upload / CSP `connect-src 'none'` privacy posture)
  3. **Indian courier domain rules** (dead vs. volumetric `L×B×H/5000`, 0.5 kg slab rounding, Zones A–E/F, forward vs. RTO, GST, FSC, COD fees, Shiprocket 7-working-day / Delhivery dispute windows)
  4. **Evidence-backed dispute generation & exact-decimal arithmetic**
  5. **Formal ablation / leakage-free evaluation methodology**

### Top 5 Closest Matches to WeightGuard Engine v2

| Rank | Repo | Category | Why It Is Closest | Primary Gap vs. WeightGuard v2 |
|---:|---|---|---|---|
| **1** | [`chasebuilds/freight-audit`](https://github.com/chasebuilds/freight-audit) | Freight Audit Engine | Deterministic carrier invoice re-rating (LTL/FTL/parcel), fuel surcharges, accessorials, duplicate billing, `FA001`–`FA015` rule flags, dispute evidence & HTML reports; paired with local-first privacy tools. | US freight model (LTL/FTL/diesel index/BOL/Pro#); no Indian courier slabs, Zones A–E, RTO, COD, or GST; no browser-local 7-stage trace or ablation eval. |
| **2** | [`rahulpmishra/courier-invoice-reconciler`](https://github.com/rahulpmishra/courier-invoice-reconciler) | Direct Indian Courier Audit | Directly reconciles Indian courier tax-invoice PDFs (e.g., Trackon) against internal Excel booking registers **locally** (`extract_awb.py`, header-vs-row sum checks, unmatched shipment flagging). | Focused on PDF extraction and row/header matching vs. booking register; lacks multi-courier rate-card re-rating, volumetric/slab recalculation, dispute SLA tracking, and formal ablation eval. |
| **3** | [`dutifly/reconciliation-templates`](https://github.com/dutifly/reconciliation-templates) | Volumetric / 3PL Audit Template | Directly ships `workbooks/3PL-Freight-DIM-Weight-Audit.xlsx` (detects contracted vs. billed DIM divisor drift like 166 vs. 139, scan jumps) **plus** browser-memory utilities enforced by CSP `connect-src 'none'`. | US imperial DIM divisors (139/166) and spreadsheet-first workflows; no Indian courier rules (5000 divisor, 0.5 kg slab, RTO, COD, Zones A–E), no 7-stage interactive trace engine, no ablation eval. |
| **4** | [`Shakinpandian/CoinTab-Data-Analysis-Project`](https://github.com/Shakinpandian/CoinTab-Data-Analysis-Project) | Cointab Challenge Notebook | Canonical Indian e-commerce courier billing audit workflow: website orders + SKU gross weights + pincode-to-zone (A–E) + rate card (0.5 kg slabs, forward/RTO) vs. courier invoice; outputs order-level variance sheet + summary table. | Static Python/Pandas + Power BI analyst assignment (not an offline browser app); no volumetric `L×B×H/5000` handling noted, no PDF/messy CSV parser, no dispute pack, no 7-stage trace, no ablation eval. |
| **5** | [`arsalan-arshad/freight-exceptions`](https://github.com/arsalan-arshad/freight-exceptions) *(tied conceptually with [`naresh-cn2/settleiq`](https://github.com/naresh-cn2/settleiq))* | Freight Audit / Deterministic Engine | Best **architectural** match: *"Deterministic code decides exceptions; AI only assists with extraction and drafting; humans must always approve."* Uses `validateDraft` to block ungrounded numbers/dates/claims, CSV flexible header mapping, evidence views. (`settleiq` complements it with `Decimal` + SHA-256 hash-chained audit journal.) | Freight-broker shipment exceptions (SQLite/Next.js server app), not Indian courier billing/weight audits and not zero-upload offline browser-only. |

---

## 2. Category Breakdown (52 Confirmed Repos)

| Category | Count | Repos |
|---|---:|---|
| Direct Indian Courier Audit & COD Recon | 2 | #1–#2 |
| Cointab B2B Courier Charges Accuracy Challenge | 7 | #3–#9 |
| Freight, Parcel & 3PL Audit Engines / Templates | 7 | #10–#16 |
| Adjacent Financial / AP / GST / Local-First Audit Engines | 8 | #17–#24 |
| Indian Courier SDKs, API Wrappers, MCP & Fulfillment Automators | 15 | #25–#39 |
| Indic Invoice Parsers, Dashboards, ERPs, EDI, Specs & Eval | 13 | #40–#52 |
| **Total Confirmed Unique GitHub Repos** | **52** | **#1–#52** |

---

## 3. Direct Indian Courier Audit & Cointab Challenge Repos (#1–#9)

### #1. `rahulpmishra/courier-invoice-reconciler`
- **URL:** https://github.com/rahulpmishra/courier-invoice-reconciler
- **Category:** Direct Indian Courier Audit
- **Tech Stack / Skills:** Python (`extract_awb.py`, `re` regex, `csv`), `pdftotext` (PDF-to-text parsing referenced in search snippet), Excel/CSV export; search snippet also notes local/browser-based workflows.
- **How It Works:** Extracts AWB/consignment rows (invoice number, section, date, origin, destination, mode, pieces, weight, amount) from Indian courier tax-invoice PDFs (e.g., Trackon), reconciles row-level sums against stated invoice header totals, and compares itemized invoices against internal Excel booking registers locally to flag unmatched shipments.
- **Strengths vs. WeightGuard v2:** Real Indian courier tax-invoice PDF workflow; local privacy-first execution; exact header-vs-line-item checksum reconciliation.
- **Missing vs. WeightGuard v2:** No volumetric vs. dead weight calculation, no rate-card re-rating (Zones A–E, 0.5 kg slabs, RTO, FSC, COD, GST), no 7-stage deterministic trace UI, no dispute SLA countdown or formal ablation eval.
- **Borrow / Cite:** **Must cite** as closest Indian courier invoice-level reconciler. Borrow the **header-total vs. sum-of-AWB-lines sanity invariant** as a Stage 1/2 ingestion check in WeightGuard v2.

### #2. `nirav-gajera/shopify-cod-payment-automation`
- **URL:** https://github.com/nirav-gajera/shopify-cod-payment-automation
- **Category:** Direct Indian Courier Audit (COD Payment Automation)
- **Tech Stack / Skills:** Python 3.10+, Flask, `requests`, `python-dotenv`, `openpyxl`, Pandas (noted in BlueDart search snippet), Shopify GraphQL Admin API, HTML dashboard (`templates/index.html`).
- **How It Works:** Local Flask web app (`http://localhost:8080`, `app.py`) + CLI utilities (`find_order.py`, `mark_as_paid.py`). Users drag-and-drop 3PL `.xlsx` COD delivery/invoice sheets (explicitly mapping columns for carriers such as BlueDart and DHL); streams logs while marking delivered COD orders as paid via Shopify GraphQL.
- **Strengths vs. WeightGuard v2:** Practical drag-and-drop local dashboard; real-world 3PL `.xlsx` column mapping for BlueDart/DHL; live log streaming.
- **Missing vs. WeightGuard v2:** Requires live Shopify API credentials (`read_orders`, `write_orders`, `read_all_orders`) and server process (not offline browser-only); marks payments paid rather than auditing weight/freight overcharges; no deterministic trace or ablation eval.
- **Borrow / Cite:** Cite for Indian D2C COD reconciliation ecosystem; note drag-and-drop `.xlsx` + streaming stage log UX.

### #3. `Shakinpandian/CoinTab-Data-Analysis-Project`
- **URL:** https://github.com/Shakinpandian/CoinTab-Data-Analysis-Project
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** Python, Pandas, Power BI (reported in search snippet).
- **How It Works:** Classic Cointab LHS-vs-RHS join: merges website order reports, SKU master gross weights, and warehouse-to-all-India pincode mappings (Zones A–E) with courier invoices and rate cards (0.5 kg weight slabs, forward vs. RTO). Outputs an order-level audit CSV/Excel comparing expected vs. billed weights/slabs/zones/charges plus a summary accuracy table (correctly charged / overcharged / undercharged).
- **Strengths vs. WeightGuard v2:** Mirrors Indian D2C billing mechanics (0.5 kg slabs, Zones A–E, forward/RTO, multi-table join).
- **Missing vs. WeightGuard v2:** Static notebook/BI deliverable; no offline browser runtime, no volumetric `L×B×H/5000` audit, no automated CSV schema mapping, no PDF/messy data handling, no dispute evidence generation, no ablation eval.
- **Borrow / Cite:** Cite as canonical benchmark framing for Indian courier charge auditing (LHS internal truth vs. RHS carrier invoice + summary bucket table).

### #4. `ShivamTOfficial/CoinTab-Solution`
- **URL:** https://github.com/ShivamTOfficial/CoinTab-Solution
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** MS Excel (Power Query, Pivot Tables); note one search snippet also mentioned structured EDA/feature engineering notebook for data normalization.
- **How It Works:** Processes and merges website order reports, SKU master, pincode zones, and courier rate cards to evaluate B2B courier charge accuracy and summarize discrepancies.
- **Strengths vs. WeightGuard v2:** Accessible spreadsheet-native workflow familiar to Indian ops/finance teams.
- **Missing vs. WeightGuard v2:** Manual Excel/Power Query; no programmatic deterministic trace, no zero-upload browser app, no volumetric/dispute SLA logic, no ablation eval.
- **Borrow / Cite:** Group citation with Cointab cohort showing why SMB ops still resort to manual Power Query.

### #5. `color3320/Cointab-Data-Analyst-Challenge`
- **URL:** https://github.com/color3320/Cointab-Data-Analyst-Challenge
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** Python data stack (exact libraries not enumerated beyond Python in search snippet).
- **How It Works:** Automated matching script comparing internal order/SKU/pincode records against courier invoices to quantify financial leakage and overbilling discrepancies.
- **Strengths vs. WeightGuard v2:** Directly emphasizes financial leakage quantification.
- **Missing vs. WeightGuard v2:** Offline script/notebook only; no browser UI, no volumetric/COD/GST/FSC rules, no 7-stage explainable trace, no ablation eval.
- **Borrow / Cite:** Group citation for Cointab B2B courier accuracy ecosystem.

### #6. `KushalC09/Cointab-Task---B2B-Courier-Charges-Accuracy-Analysis`
- **URL:** https://github.com/KushalC09/Cointab-Task---B2B-Courier-Charges-Accuracy-Analysis
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** Data analysis notebook/reporting (exact libraries not detailed in search snippet).
- **How It Works:** Implementation of the Cointab B2B courier charges accuracy assignment: joins orders, SKU weights, pincode zones (A–E), and courier invoices/rate cards; computes weight slabs and variance summaries.
- **Strengths vs. WeightGuard v2:** Clear accuracy reporting structure.
- **Missing vs. WeightGuard v2:** Static assignment; no offline web tool, no volumetric checks, no deterministic step trace, no dispute pack, no ablation eval.
- **Borrow / Cite:** Group citation for Cointab cohort.

### #7. `Jayant110/Courier-Charges-Verification`
- **URL:** https://github.com/Jayant110/Courier-Charges-Verification
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** Python data analysis scripts + included datasets (exact libraries not detailed in snippet).
- **How It Works:** Compares calculated metrics (SKU weights, pickup/delivery distance zones, rate cards) against billed courier charges for an Indian e-commerce dataset to verify overcharging.
- **Strengths vs. WeightGuard v2:** Includes datasets and verification logic in one place.
- **Missing vs. WeightGuard v2:** No browser zero-upload app, no volumetric divisor logic, no SLA/dispute workflow, no ablation eval.
- **Borrow / Cite:** Group citation for Cointab cohort.

### #8. `MohdShadab999/Cointab-fraud-detection`
- **URL:** https://github.com/MohdShadab999/Cointab-fraud-detection
- **Category:** Cointab Challenge Notebook
- **Tech Stack / Skills:** Data analysis / Python-style tabular logic (exact libraries not detailed in snippet).
- **How It Works:** Verifies courier charges against expected calculations across weight slabs, SKU master data, zones, and invoice types (Forward vs. Forward+RTO), classifying overcharged/undercharged shipments.
- **Strengths vs. WeightGuard v2:** Explicit framing of courier overbilling as charge-accuracy/fraud detection covering Forward vs. Forward+RTO.
- **Missing vs. WeightGuard v2:** No volumetric calculation, no web UI/offline CSP, no trace export, no ablation eval.
- **Borrow / Cite:** Note framing contrast: WeightGuard treats discrepancies as deterministic contract-math variance rather than accusing "fraud" prematurely.

### #9. `shubhrabhowmik/B2B-Courier-Charges-Accuracy-Analysis`
- **URL:** https://github.com/shubhrabhowmik/B2B-Courier-Charges-Accuracy-Analysis
- **Category:** Cointab Challenge Notebook (ML Variant)
- **Tech Stack / Skills:** Python, Random Forest Regressor (per linked description snippet).
- **How It Works:** Analyzes, validates, and attempts to **predict** B2B courier charge discrepancies using a Random Forest Regressor.
- **Strengths vs. WeightGuard v2:** Highlights an interesting counter-pattern in public student repos (applying ML to deterministic billing).
- **Missing vs. WeightGuard v2:** ML regression introduces approximation error where **exact contract arithmetic** is required (and lacks offline UI, Indian rule trace, and leakage/ablation checks!).
- **Borrow / Cite:** **Prime motivation citation!** Contrast deterministic rule engines (WeightGuard v2) vs. ML regressors on exact-formula billing — just as `ipezygj/dataco-late-delivery-audit` (#49) exposes ML pitfalls in logistics datasets.

---

## 4. Freight, Parcel & 3PL Audit Engines & Templates (#10–#16)

### #10. `chasebuilds/freight-audit`
- **URL:** https://github.com/chasebuilds/freight-audit
- **Category:** Freight Audit Engine
- **Tech Stack / Skills:** Zero-dependency **standard-library Python** (one snippet also notes Chase Builds' broader suite focuses on local/private browser execution; `freight-audit` itself outputs HTML/CSV reports).
- **How It Works:** Pre-payment carrier freight invoice audit engine with synthetic carriers/rates. Re-rates LTL (freight class, weight breaks, deficit weight, minimums), FTL, and **parcel** bills; verifies fuel surcharges against ship-date diesel index tables and accessorials; detects duplicate bills (by Pro# or BOL + carrier + total); raises review flags **`FA001`–`FA015`** and outputs structured dispute evidence, carrier scorecards, and HTML reports. Pairs with `ap-match` (#19) and `ledger-recon` (#20).
- **Strengths vs. WeightGuard v2:** Zero external dependencies; clean enumerated rule IDs (`FA001`–`FA015`); effective-date fuel surcharge lookup; dual-key duplicate detection; synthetic test fixtures; dispute-ready evidence packs.
- **Missing vs. WeightGuard v2:** US freight paradigm (LTL/FTL/Pro#/BOL/diesel index), not Indian courier billing (Zones A–E, 0.5 kg slab, `L×B×H/5000`, RTO, COD, GST, 7-day Shiprocket dispute SLA); CLI/report Python rather than interactive 7-stage offline browser engine; no ablation eval.
- **Borrow / Cite:** **Must cite!** Adopt (a) **enumerated rule ID taxonomy** (e.g., `WG001`–`WG015`), (b) **ship-date-versioned rate/FSC tables**, (c) **dual-key duplicate check** (AWB + Order ID + invoice amount + charge type), and (d) **synthetic fixture pack** for reproducible offline testing.

### #11. `dutifly/reconciliation-templates`
- **URL:** https://github.com/dutifly/reconciliation-templates
- **Category:** Volumetric / 3PL Audit Template
- **Tech Stack / Skills:** Zero-macro Excel (`.xlsx`), Markdown workflow guides, browser-memory JS exception checker enforced by **CSP `connect-src 'none'`**.
- **How It Works:** Ships `workbooks/3PL-Freight-DIM-Weight-Audit.xlsx` using `max(Actual, ROUNDUP((L×W×H)/Divisor, 0))` to flag contracted vs. carrier-billed DIM divisor drift (e.g., 166 vs. 139), scan-dimension jumps, and surcharge errors; plus browser-local 3-way match exception logic guaranteeing zero outbound network requests.
- **Strengths vs. WeightGuard v2:** Exact **zero-upload security model** (`connect-src 'none'`); explicit DIM-divisor mismatch rule; zero-macro `.xlsx` export compatibility for ops teams.
- **Missing vs. WeightGuard v2:** US imperial divisors (139/166) and template-centric workflow; lacks Indian courier slabs (0.5 kg), pincode zones (A–E), Forward/RTO/COD/GST, 7-stage interactive trace, and ablation eval.
- **Borrow / Cite:** **Must cite!** Directly adopt **`Content-Security-Policy: connect-src 'none'`** in WeightGuard v2's HTML/app shell as verifiable proof of offline zero-upload compliance, and include an **explicit contracted-vs-billed volumetric divisor check** (e.g., 5000 vs. 4000/4500).

### #12. `arsalan-arshad/freight-exceptions`
- **URL:** https://github.com/arsalan-arshad/freight-exceptions
- **Category:** Freight Audit Engine (Exception Workflow)
- **Tech Stack / Skills:** TypeScript, Next.js, React, SQLite (`src/db/sqlite.ts`), MIT license.
- **How It Works:** Deterministic rule engine (`src/core/`) flags shipment exceptions identically for identical inputs. Optional AI extracts structured fields from raw emails (verbatim quotes + explicit UTC timestamps) and drafts follow-ups, but **`validateDraft`** blocks any ungrounded numbers, times, references, links, emails, payment promises, or threats not backed by case facts. Includes flexible CSV header mapping with safe bad-row reporting and light/dark UI (`src/app/`).
- **Strengths vs. WeightGuard v2:** Cleanest public articulation of **"deterministic code decides; AI only extracts/drafts; humans approve"**; `validateDraft` hallucination guardrail; resilient CSV header mapper.
- **Missing vs. WeightGuard v2:** Freight-broker shipment exceptions (Next.js + SQLite backend), not courier billing/weight audits; not offline zero-upload browser-only; no Indian courier math or ablation eval.
- **Borrow / Cite:** **Must cite!** Borrow the **`validateDraft` fact-grounding verifier** for any dispute email/ticket generated by WeightGuard v2 (ensuring every ₹ amount, AWB, kg, and SLA date matches the 7-stage deterministic trace!).

### #13. `indy-viberr/stowaway`
- **URL:** https://github.com/indy-viberr/stowaway
- **Category:** Freight Audit Engine (Agentic Verification)
- **Tech Stack / Skills:** Python (`stowaway/replay.py`), Docker sandbox, OpenClaw, Tavily, Composio, Nebius.
- **How It Works:** Freight-audit agent validating carrier invoices against live external sources (FMCSA carrier safety, DOE diesel index, fraud dossiers) under strict read-only scope (*"flags the money and never moves it"*). Features a **record/replay layer** (`replay.py`) mocking external calls from fixtures while keeping the production code path identical.
- **Strengths vs. WeightGuard v2:** Strong *"flag, never move money"* safety boundary; deterministic record/replay test harness.
- **Missing vs. WeightGuard v2:** Dependent on cloud agent APIs (Tavily/Composio/Nebius) and US regulatory lookups; opposite of WeightGuard's offline zero-upload Indian billing model.
- **Borrow / Cite:** Adopt the *"flags the money, never moves it"* framing and keep a recorded fixture replay mode for deterministic regression tests.

### #14. `o-podpriatov/shopify-3pl-reconciliation`
- **URL:** https://github.com/o-podpriatov/shopify-3pl-reconciliation
- **Category:** Freight / 3PL Audit Engine
- **Tech Stack / Skills:** Python, Pandas (local execution).
- **How It Works:** Runs locally to match Shopify storefront orders against 3PL fulfillment shipments and invoices (catching paid-but-unshipped orders and billing/inventory count mismatches) without uploading files to external servers.
- **Strengths vs. WeightGuard v2:** Local privacy-first execution; catches storefront-vs-3PL order omission/ghost-charge anomalies.
- **Missing vs. WeightGuard v2:** CLI/script only; no volumetric/weight-slab math, no Indian courier rules, no browser trace UI or ablation eval.
- **Borrow / Cite:** Borrow the **unshipped/missing-side reconciliation bucket** (order exists in Shopify/manifest but absent in invoice, or billed AWB absent in manifest).

### #15. `jpet121/ParcelResolve`
- **URL:** https://github.com/jpet121/ParcelResolve
- **Category:** Parcel Exception & Audit Platform
- **Tech Stack / Skills:** Not enumerated in search snippet.
- **How It Works:** Helps delivery teams review parcel exceptions, record human decisions, control customer communications, and link every action to source evidence, applied policies, durable operation logs, and reconciliation.
- **Strengths vs. WeightGuard v2:** Strong policy-to-evidence-to-approval traceability model.
- **Missing vs. WeightGuard v2:** Parcel exception/comms ops rather than Indian courier billing/weight-slab math; not confirmed offline/zero-upload.
- **Borrow / Cite:** Useful citation for linking every exception decision to source evidence + policy rule version.

### #16. `akashjadon04/titan-rail`
- **URL:** https://github.com/akashjadon04/titan-rail
- **Category:** Adjacent 3PL Logistics Engine
- **Tech Stack / Skills:** FastAPI (Python), Make `builtin:Break` DLQ pattern (exact title verified from GitHub). *(Note: an earlier general search snippet loosely referenced "3PL and parcel invoice audit engine", while the direct repo title specifies "Enterprise Resilient ERP-to-3PL Logistics Engine with Make builtin:Break DLQ & FastAPI Decision Gateway".)*
- **How It Works:** ERP-to-3PL integration resilience gateway with dead-letter queue (DLQ) error handling and FastAPI decision routing.
- **Strengths vs. WeightGuard v2:** Resilient ERP-to-3PL ingestion/DLQ design.
- **Missing vs. WeightGuard v2:** Infrastructure gateway rather than offline Indian weight-discrepancy auditor; server-based FastAPI.
- **Borrow / Cite:** Minor citation only for ERP-to-3PL dead-letter queue handling of malformed rows.

---

## 5. Adjacent Financial / AP / GST / Local-First Audit Engines (#17–#24)

### #17. `SHalimoosavi/SYJ-GST-Reconciliation`
- **URL:** https://github.com/SHalimoosavi/SYJ-GST-Reconciliation
- **Category:** Adjacent (Indian GST Invoice Reconciliation)
- **Tech Stack / Skills:** Python (Windows/Linux/macOS/Android Termux), multi-sheet Excel output, automated test suite, synthetic dataset generators for scaling benchmarks.
- **How It Works:** Offline, auditor-grade GST invoice reconciliation for Indian SMEs and CAs: cleans data, validates invoices, detects duplicates, matches by GSTIN + Invoice Number, and produces multi-sheet audit Excel workbooks.
- **Strengths vs. WeightGuard v2:** Indian tax/compliance context; offline execution; synthetic scaling generator + automated test suite!
- **Missing vs. WeightGuard v2:** GST invoice matching (GSTIN/invoice#) rather than courier freight/weight-slab/zone reconciliation; desktop Python rather than browser-local CSP app.
- **Borrow / Cite:** **Strong citation** for Indian SMB offline auditor-grade tooling + synthetic scaling benchmarks.

### #18. `hitxueliang/local-bill-audit`
- **URL:** https://github.com/hitxueliang/local-bill-audit
- **Category:** Adjacent (Zero-Upload Client-Side Auditor)
- **Tech Stack / Skills:** Zero-dependency browser JS / HTML (`index.html`), Node.js test harness (`npm test`), RFC-4180 CSV/TSV parser.
- **How It Works:** 100% client-side, zero-upload bank/card statement auditor with zero external API calls, telemetry, or runtime dependencies. Features RFC-4180 multi-format CSV/TSV parsing (quoted fields, BOMs, European decimal commas, parentheses negatives, split Debit/Credit columns), multi-file deduplication, pattern clustering (price-creep & trial-trap detection), and offline CSV/Markdown/`.ics` calendar reminder exports!
- **Strengths vs. WeightGuard v2:** Gold-standard **zero-upload browser UX** + rock-solid defensive CSV parser + `.ics` reminder export!
- **Missing vs. WeightGuard v2:** Consumer bank-statement subscription auditing, not Indian courier billing/weight audits.
- **Borrow / Cite:** **Must borrow two patterns!** (1) Defensive RFC-4180 CSV parser (BOM, quoted commas, messy INR/decimal formats, multi-file dedup); (2) **`.ics` calendar reminder export** for Shiprocket's 7-working-day weight-dispute deadline!

### #19. `chasebuilds/ap-match`
- **URL:** https://github.com/chasebuilds/ap-match
- **Category:** Adjacent (AP 3-Way Match)
- **Tech Stack / Skills:** Part of Chase Builds local-first privacy-by-default tool suite (exact repo language not returned separately in snippet).
- **How It Works:** Pre-payment 3-way match (PO ↔ receiving record ↔ invoice), double-pay guard, and unexpected vendor bank-detail change flag.
- **Strengths vs. WeightGuard v2:** Clean 3-way match control pattern and pre-payment gating.
- **Missing vs. WeightGuard v2:** General AP procurement matching, not Indian courier weight/slab/zone audit.
- **Borrow / Cite:** Cite alongside `chasebuilds/freight-audit` (#10) as sister suite pattern.

### #20. `chasebuilds/ledger-recon`
- **URL:** https://github.com/chasebuilds/ledger-recon
- **Category:** Adjacent (Bank-to-Books Reconciliation)
- **Tech Stack / Skills:** Local-first toolkit (exact language not returned separately in snippet); implements Hungarian assignment + bounded subset-sum algorithms.
- **How It Works:** Matches bank statements against QuickBooks/Xero exports, resolving split or batched deposits using Hungarian assignment and bounded subset-sum, emitting plain-English match explanations.
- **Strengths vs. WeightGuard v2:** Principled combinatorial matching for batched payouts + plain-English explanation strings!
- **Missing vs. WeightGuard v2:** Bank-to-ledger recon rather than shipment-level weight auditing.
- **Borrow / Cite:** **Huge idea for WeightGuard v2 COD Remittance roadmap:** bounded subset-sum / Hungarian matching solves **batched Shiprocket CRF/UTR payouts** vs. multiple delivered orders!

### #21. `alexandrmotologa/reconcileai`
- **URL:** https://github.com/alexandrmotologa/reconcileai
- **Category:** Adjacent (3-Way AP Audit Cockpit)
- **Tech Stack / Skills:** Go 1.22+ backend, React 19 + Tailwind CSS frontend (single binary, port `7272`, Server-Sent Events), synthetic dossier generator, PDF annotation.
- **How It Works:** Autonomous 3-way PO/GRN/INV matcher using token-overlap/string-distance bipartite SKU alignment, math auditor with duplicate-safe ledger, vendor risk scorecards, **coordinate-accurate red bounding boxes on invoice PDFs**, auto-generated itemized dispute letters (Markdown/text), and ERP exports (SAP IDoc XML, NetSuite CSV, QuickBooks JSON).
- **Strengths vs. WeightGuard v2:** Best-in-class **visual PDF evidence annotation** and dispute letter generation + ERP export design.
- **Missing vs. WeightGuard v2:** Local Go server binary (not pure offline browser); general procurement AP, not Indian courier billing rules.
- **Borrow / Cite:** Borrow **itemized dispute letter generator** (citing rule ID + row coordinate) and vendor/courier risk scorecard UI.

### #22. `naresh-cn2/settleiq` *(also tracked under `cn2-dev/settleiq`)*
- **URL:** https://github.com/naresh-cn2/settleiq
- **Category:** Adjacent (Deterministic Payment Reconciliation)
- **Tech Stack / Skills:** FastAPI (Python), React (TypeScript), `decimal.Decimal`, SHA-256 hash chaining.
- **How It Works:** Deterministic payment settlement reconciliation & discrepancy investigation engine. Uses exact `Decimal` arithmetic (zero floating-point drift) and writes every run, break, and resolution into an append-only **SHA-256 hash-chained tamper-evident audit journal** (`append(entry)` / `verify() -> Result`).
- **Strengths vs. WeightGuard v2:** Exact monetary math + independently verifiable tamper-evident audit journal!
- **Missing vs. WeightGuard v2:** Payment settlement domain (FastAPI server + React), not offline browser Indian courier weight audit.
- **Borrow / Cite:** **Must borrow!** Use **integer paise or `Decimal`-equivalent math** (no IEEE-754 float drift on `₹`/`kg`!) and consider a **client-side WebCrypto SHA-256 hash-chained trace manifest** (`run_hash` + input CSV hashes) so disputes are tamper-evident.

### #23. `financialreconciliation/financialreconciliation`
- **URL:** https://github.com/financialreconciliation/financialreconciliation
- **Category:** Adjacent (Reconciliation Engineering Reference)
- **Tech Stack / Skills:** Python 3.10+, `pydantic`, `rapidfuzz`, `asyncio`, `Decimal`, UTC timestamps.
- **How It Works:** Reference architecture treating reconciliation as a deterministic state machine: canonical ingestion (OFX/MT940/ISO 20022 `camt.053`), tiered matching (exact → ref-key → fuzzy Levenshtein/Jaro-Winkler/token-set → date/amount tolerance → 1:1/1:N), deterministic exception routing, SOX-style immutable hash-chained trails threading `trace_id`, `source_hash`, and `match_decision`.
- **Strengths vs. WeightGuard v2:** Authoritative taxonomy for deterministic reconciliation controls and audit-trail fields.
- **Missing vs. WeightGuard v2:** Reference fintech framework, not a shipping/courier tool.
- **Borrow / Cite:** Adopt the exact 3-tuple trace header (`trace_id`, `source_hash`, `match_decision`) inside WeightGuard v2's 7-stage trace JSON export.

### #24. `0klochok/invoice-payment-reconciliation-automation`
- **URL:** https://github.com/0klochok/invoice-payment-reconciliation-automation
- **Category:** Adjacent (Invoice-Payment CLI Demo)
- **Tech Stack / Skills:** Python CLI (CSV/XLSX ingestion; Markdown/CSV/XLSX outputs).
- **How It Works:** Validates financial input rows, matches payments to invoices, classifies matching exceptions, and outputs multi-format reviewable reports (Markdown, CSV, XLSX).
- **Strengths vs. WeightGuard v2:** Clean multi-format export bundle (Markdown + CSV + XLSX).
- **Missing vs. WeightGuard v2:** Simple CLI portfolio demo for invoice-payment matching; no UI, no courier/weight rules, no offline browser app.
- **Borrow / Cite:** Borrow the triple export option (Markdown summary + CSV rows + XLSX workbook) for WeightGuard v2 ops handoff.

---

## 6. Indian Courier SDKs, API Wrappers, MCP & Fulfillment Automators (#25–#39)

*(None of these perform offline invoice auditing or volumetric reconciliation — they handle API connectivity, booking, tracking, or ops automation. Key ones are worth citing for Indian courier API/schema realities.)*

| # | Exact GitHub Repo | Category | Language / Stack (Verified) | Architecture & What It Does | Key Takeaway / Gap vs. WeightGuard v2 |
|---:|---|---|---|---|---|
| **25** | [`Niyantra-Labs/shiprocket-gosdk`](https://github.com/Niyantra-Labs/shiprocket-gosdk) | Courier SDK (Shiprocket) | Go | Strongly-typed Go SDK with static token / `TokenSource` / credential auth, shared HTTP core, typed errors; covers Orders, Courier, Shipments, Tracking, Returns/NDR, **Account & Billing** (wallet balance, statements, discrepancies, import checks). | **Note:** Confirms Shiprocket exposes billing/statement/discrepancy API models — useful schema reference; zero audit engine/offline UI. |
| **26** | [`ShipKore/libshipkore`](https://github.com/ShipKore/libshipkore) | Multi-Courier SDK / CLI / MCP | Python, CLI, MCP server, Claude Code plugin, pluggable storage; optional headless browser fallback | Unified facade (`get_provider`, `Shipkore`) tracking **36 couriers** (incl. Delhivery, Ekart, DTDC, Shiprocket) + booking/labels for Delhivery/Shiprocket. Normalizes events/ISO timestamps; preserves **raw provider payloads as an audit trail**; approval-gated MCP write actions. | Borrow **raw-payload audit preservation** + ISO normalization across messy Indian couriers. No billing/weight audit math. |
| **27** | [`prathamjr/shiprocket-fulfillment-automator`](https://github.com/prathamjr/shiprocket-fulfillment-automator) | Fulfillment Automator | Claude Code skill (local Mac/Windows execution) | Morning ops automation: fetches orders, picks courier via plain-English rules, schedules pickups, downloads/verifies labels, warns on **unmapped products / zero-weight orders** / wallet balance; includes dry-run mode. | Highlights **upstream root cause** of disputes (zero-weight/unmapped SKU orders at dispatch!). Not an invoice auditor. |
| **28** | [`aditya-m-bharadwaj/shiprocket-api-skill`](https://github.com/aditya-m-bharadwaj/shiprocket-api-skill) | Courier CLI / Agent Skill | Single-file Python CLI + Claude Code skill | Safe wrapper keeping credentials outside AI context; classifier-gated mutations + built-in audit logging. | Clean credential-isolation & mutation-gating reference; no billing recon. |
| **29** | [`bfrs/shiprocket-mcp`](https://github.com/bfrs/shiprocket-mcp) | Courier MCP Server | TypeScript (official Shiprocket MCP server) | Lets MCP clients (Claude Desktop, Cursor) query serviceable couriers/rates, create/update/cancel/ship orders, track AWBs via email/password auth. | API/agent access only; no billing audit or offline CSV workflow. |
| **30** | [`meticulousCraftman/Shiprocket`](https://github.com/meticulousCraftman/Shiprocket) | Courier SDK (Shiprocket) | Python | Unofficial Python client/SDK for Shiprocket REST API. | Thin API wrapper only; no audit logic. |
| **31** | [`rajathans/shiprocket-php`](https://github.com/rajathans/shiprocket-php) | Courier SDK (Shiprocket) | PHP (Composer, WIP) | PHP SDK covering shipments, inventory, order shipping. | Thin WIP wrapper only; no audit logic. |
| **32** | [`Solaimanx/shiprocket-api`](https://github.com/Solaimanx/shiprocket-api) | Courier SDK (Shiprocket) | JavaScript / Node.js / React / React Native | Wrapper for integrating Shiprocket APIs in JS/React apps. | API wrapper only; no audit logic. |
| **33** | [`shibanashiqc/dtdc-courier-php-sdk`](https://github.com/shibanashiqc/dtdc-courier-php-sdk) | Courier SDK (DTDC) | PHP 8.0+, `guzzlehttp/guzzle` (Packagist) | Unofficial OOP JSON wrapper handling DTDC auth (`API Key`, `X-Access-Token`, customer code). | Shows enterprise-gated DTDC API reality (why merchants still rely on CSV/PDF invoice audits!). |
| **34** | [`piyushdolar/dtdc-php-api`](https://github.com/piyushdolar/dtdc-php-api) | Courier SDK (DTDC) | PHP | Lightweight wrapper for DTDC shipment booking & AWB tracking (CTBS plus endpoints). | Booking/tracking only; no billing audit. |
| **35** | [`balmohan/DTDC_Courier_Mass_Tracking-`](https://github.com/balmohan/DTDC_Courier_Mass_Tracking-) | Courier Utility (DTDC) | Python | Bulk-tracks multiple DTDC AWB numbers simultaneously. | Tracking utility only; no billing/weight audit. |
| **36** | [`chirag7jain/bluedart`](https://github.com/chirag7jain/bluedart) | Courier SDK (BlueDart) | Ruby gem | Wrapper for BlueDart Web Services (Pincode, Shipments, Tracking). | API wrapper only; no billing/weight audit. |
| **37** | [`nguyendachuy/laravel-delhivery-api`](https://github.com/nguyendachuy/laravel-delhivery-api) | Courier SDK (Delhivery) | PHP / Laravel | Wrapper for Delhivery API V1 (pincode serviceability, bulk waybills, order creation). | API wrapper only; no billing/weight audit. |
| **38** | [`itswadesh/gocommerce`](https://github.com/itswadesh/gocommerce) | E-Commerce Engine (`ext/fulfill-delhivery`) | Go (`net/http`, zero external SDK) | Modular Go commerce engine whose Delhivery extension handles `application/x-www-form-urlencoded` manifest JSON & metric weight/dimension conversion. | Good real-world note on Delhivery's manifest encoding & unit standardization quirks. |
| **39** | [`cyberboysumanjay/CourierAPI`](https://github.com/cyberboysumanjay/CourierAPI) | Multi-Courier Tracker | Python / FastAPI | Aggregates tracking across multiple Indian couriers (DTDC, Delhivery, BlueDart, etc.). | Tracking aggregation only; no billing/weight audit. |

---

## 7. Indic Invoice Parsers, Logistics Dashboards, ERPs, EDI, Specs & Eval (#40–#52)

| # | Exact GitHub Repo | Category | Language / Stack (Verified) | Architecture & What It Does | Key Takeaway / Gap vs. WeightGuard v2 |
|---:|---|---|---|---|---|
| **40** | [`dpkkmishra/indic-invoice-parser`](https://github.com/dpkkmishra/indic-invoice-parser) | Invoice Parser (Indic VLM) | 2B vision-language model (`llama.cpp` local CPU; HF model `indic-invoice-parser-2b`), JSON/CSV export | Extracts structured fields (line items, totals, normalized labels, GSTINs) from multilingual English/Hindi/mixed-script Indian invoices, scans, PDFs, DOCX on local CPU with **side-by-side human-in-the-loop review**. | **Strong complementary upstream stage** for scanned/PDF Indian courier invoices; **borrow side-by-side source-vs-parsed review UX**. No courier freight/weight math. |
| **41** | [`Ratnesh-181998/Delhivery-Logistics-Analysis-Dashboard`](https://github.com/Ratnesh-181998/Delhivery-Logistics-Analysis-Dashboard) | Logistics Analytics Dashboard | Python, Pandas, Streamlit, Plotly, OSRM, ML (`Delhivery Final.py`) | Interactive Delhivery trip/route analytics: route optimization, delivery-time prediction, hypothesis testing, outlier cleaning. | Operational transit analytics (OSRM/TAT), **NOT** billing/weight-discrepancy auditing! |
| **42** | [`sandeepkumar0801/Digihub`](https://github.com/sandeepkumar0801/Digihub) | Adjacent E-Commerce Platform | React, Bootstrap, Chart.js, barcode scanner *(per direct repo search)* | Multi-tenant, multi-channel e-commerce platform (Shopify, Amazon, WooCommerce, eBay, Magento). *(Verification note: a broader search snippet mentioned multi-courier Delhivery/DTDC/BlueDart + weight disputes + Zoho Books sync, which was **not** echoed on the direct repo search summary — verify README manually before citing those claims.)* | Broad OMS/inventory platform, not a standalone offline audit engine. |
| **43** | [`clickpost-tech/clickpostERP`](https://github.com/clickpost-tech/clickpostERP) | ERP Integration | ERPNext / Frappe integration (ClickPost API) | Multi-carrier B2B/B2C shipping integration inside ERPNext (tracking, allocation, invoice-to-shipment creation, POD; one snippet noted invoice reconciliation across carriers incl. BlueDart). | Proprietary aggregator API dependency; not offline zero-upload. |
| **44** | [`hisaabo/hisaabo`](https://github.com/hisaabo/hisaabo) | Adjacent Indian GST ERP | Self-hosted open-source Indian accounting/GST app *(exact language not returned)* | GST-compliant invoicing & delivery challans integrated with Delhivery, BlueDart, DTDC, XpressBees, Shiprocket. | Accounting/invoicing platform, not courier invoice audit engine. |
| **45** | [`VanillaStackLabs/vanilla-edi`](https://github.com/VanillaStackLabs/vanilla-edi) | EDI Parser / API Bridge | Python, FastAPI, Pydantic v2 | Stateless REST parser converting ANSI X12 EDI streams (incl. EDI 210 ecosystem) into structured JSON. | Relevant only if expanding beyond Indian CSV/PDF to US/global X12 EDI 210. |
| **46** | [`ishandutta2007/Awesome-Automated-Freight-Logistics-Billing-Audits`](https://github.com/ishandutta2007/Awesome-Automated-Freight-Logistics-Billing-Audits) | Curated Awesome List | Markdown resource index | Catalog of FAP platforms, EDI 210/204/214 standards, and automated freight billing audit references. | Useful bibliography check; confirms scarcity of Indian open-source offline parcel auditors. |
| **47** | [`api-evangelist/shiprocket`](https://github.com/api-evangelist/shiprocket) | API Spec Profile | OpenAPI / metadata catalog | Independent API profile for `apiv2.shiprocket.in/v1/external`. | Metadata reference only. |
| **48** | [`api-evangelist/xpressbees`](https://github.com/api-evangelist/xpressbees) | API Spec Profile | OpenAPI / metadata catalog | Independent API profile for XpressBees endpoints. | Confirms **zero** prominent standalone open-source XpressBees billing-audit repos exist! |
| **49** | [`ipezygj/dataco-late-delivery-audit`](https://github.com/ipezygj/dataco-late-delivery-audit) | Eval / Leakage Audit | Python / ML reproduction study *(exact libraries not detailed)* | Proves ~97% accuracy on DataCo `Late_delivery_risk` is target-formula leakage (`real_days > scheduled_days`); clean baseline drops to ~69%. | **Must cite for WeightGuard v2's ablation/eval methodology!** Shows why auditing deterministic labels vs. leaky ML baselines matters. |
| **50** | [`virbahu/carrier-performance-analytics`](https://github.com/virbahu/carrier-performance-analytics) | Adjacent Carrier Analytics | Python | Balanced scorecards and trend detection for freight/transportation carrier auditing. | Scorecard inspiration for multi-courier overcharge-rate tracking. |
| **51** | [`weztcy/Global-Health-Supply-Chain-Freight-Cost-Delivery-Performance-Analysis`](https://github.com/weztcy/Global-Health-Supply-Chain-Freight-Cost-Delivery-Performance-Analysis) | Freight Analytics Dashboard | Python (Pandas, SciPy, Pytest), Next.js, React, TS, Tailwind, Recharts | 6-tab dark-mode SPA auditing global health freight cost & corridor bottlenecks with Python-backed verification. | UI inspiration (multi-tab freight audit SPA + Pytest verification). Not Indian parcel billing. |
| **52** | [`augment/augment-carrier-audit`](https://github.com/augment/augment-carrier-audit) | Adjacent (Safety Audit) | TypeScript | Free carrier **safety** audit for freight brokers (not billing/weight auditing!). | Disambiguation citation only — do not confuse with billing audit. |

---

## 8. Package-Only References & Unconfirmed / Not-Found Repos

### A. Directly Linked PyPI / npm Packages (Exact GitHub Slug Not Returned in Snippets)
1. **`pydelhivery` (PyPI)** — Type-safe Python B2C Delhivery wrapper using Pydantic (serviceability, warehouses, cost calc, orders, pickup, tracking, labels).
2. **`delhivery-sdk` (npm)** — Typed TypeScript Delhivery B2C SDK (`DelhiveryClient`: serviceability, orders, tracking, shipping, NDR/RVP QC).
3. **`shiprocket-sdk` (npm/pnpm/yarn)** — TypeScript Shiprocket SDK using Axios with modular resources & bearer token management.
4. **`shiprocket-node` (unofficial)** — Zero-dependency TypeScript/Node 18+ Shiprocket SDK using native `fetch`, `FormData`, `AbortController`.

*(Also surfaced in search snippets as standalone volumetric-weight note: no dominant open-source Indian standalone volumetric-weight **audit** calculator repo appeared; volumetric math lives inside spreadsheets/templates like #11, Cointab notebooks #3–#9, or hardware LiDAR/ultrasonic dimensioners. No unverified hardware repo URLs are listed.)*

### B. Previously Spotted / Snippet-Referenced Names That Did NOT Verify Publicly
| Name | Verification Result |
|---|---|
| `aryaman-boop/carrier-audit` | **NOT FOUND / NOT PUBLIC.** GitHub profile `aryaman-boop` exists (Aryaman Ahluwalia), showing public repos `mnemos`, `netdismantle`, `runt`, `Fashion_recommender` — no `carrier-audit` repo. |
| `brepre109/late-delivery-auditor` *(also echoed as `chasepre109/late-delivery-auditor` in one snippet)* | **NOT FOUND.** Exact search for `"brepre109/late-delivery-auditor"` returned zero public GitHub matches (possibly private, deleted, or hallucinated/renamed). Note: unrelated real repo `ipezygj/dataco-late-delivery-audit` (#49) *did* verify. |
| `Niyantra-Labs/n8n-india-smb-workflow-templates` | **UNCONFIRMED.** Exact query returned no indexed public match (may be private, renamed, or absent); `Niyantra-Labs/shiprocket-gosdk` (#25) *did* verify. |

---

## 9. Concrete Patterns & Ideas Vedprakash Should Borrow for WeightGuard Engine v2

1. **Verifiable Offline Guarantee (`dutifly/reconciliation-templates`, #11):** Add `Content-Security-Policy: connect-src 'none'` to WeightGuard v2's browser bundle so users/judges can empirically verify zero-upload offline execution in DevTools.
2. **Enumerated Rule IDs + Ship-Date Versioning + Dual-Key Dedup (`chasebuilds/freight-audit`, #10):** Give every deterministic check a stable ID (e.g., `WG001`–`WG015`), version rate cards/FSC/divisor rules by effective ship date, and catch duplicates via composite keys (`AWB`, `Order ID`, `invoice_amount`, `charge_type`).
3. **Exact Integer/Decimal Math + SHA-256 Hash-Chained Trace (`naresh-cn2/settleiq`, #22 & `financialreconciliation`, #23):** Never use float arithmetic for ₹ or grams/slabs — compute in integer paise/grams (or Decimal). Thread `trace_id`, `source_hash` (SHA-256 of uploaded CSVs), and `match_decision` through all 7 stages into a tamper-evident JSON manifest.
4. **Hallucination-Proof Dispute Drafts (`arsalan-arshad/freight-exceptions`, #12 & `alexandrmotologa/reconcileai`, #21):** Run a deterministic `validateDraft`-style check verifying every AWB, ₹ variance, weight slab, divisor, and date inside generated dispute tickets matches the 7-stage trace verbatim.
5. **Defensive CSV Parser + `.ics` Dispute-Deadline Reminders (`hitxueliang/local-bill-audit`, #18):** Handle BOMs, quoted commas, INR formatting/parentheses negatives, multi-file dedup, and emit **`.ics` calendar reminders** for Shiprocket's **7-working-day** weight-dispute auto-accept window (and Delhivery post-delivery claim SLA).
6. **Header-vs-Line Checksum & Contracted-vs-Billed Divisor Check (`rahulpmishra/courier-invoice-reconciler`, #1 & `dutifly`, #11):** Validate `sum(AWB rows) == invoice header total` at Stage 1/2, and explicitly test for silent volumetric divisor drift (`5000` vs. `4000`/`4500`).
7. **Unshipped/Ghost-AWB Buckets + Triple Export (`o-podpriatov`, #14 & `0klochok`, #24):** Emit dedicated buckets for orders missing from invoices and billed AWBs absent from manifests; export Markdown summary + CSV rows + XLSX workbook.
8. **Future v2.x Roadmap — Batched COD/UTR Remittance Matching (`chasebuilds/ledger-recon`, #20):** Use bounded subset-sum / Hungarian assignment to reconcile batched Shiprocket CRF/UTR payouts against delivered order sets minus freight/COD/RTO deductions.
9. **Research Positioning & Ablation Defense (`shubhrabhowmik`, #9 & `ipezygj/dataco-late-delivery-audit`, #49):** Frame WeightGuard v2 explicitly against ML regression attempts (#9) and leakage-prone logistics benchmarks (#49) — proving via ablation why each of the 7 deterministic stages (normalization, volumetric check, slab rounding, zone matrix, forward/RTO/COD/FSC/GST re-rating, dedup/checksum, SLA gating) measurably reduces false positives and false negatives!
10. **Side-by-Side Source Review & Upstream PDF Option (`dpkkmishra/indic-invoice-parser`, #40):** If adding PDF courier invoices later, cite `indic-invoice-parser` as the local-CPU Indic VLM extraction approach and preserve side-by-side raw-vs-parsed human verification.
