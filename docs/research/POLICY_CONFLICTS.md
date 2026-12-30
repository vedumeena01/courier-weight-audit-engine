# Policy Conflicts & Ambiguities Register

**Date:** 2026-12-28  
**Purpose:** Document every real contradiction, ambiguity, or unverified gap discovered in official/secondary courier policies so WeightGuard's engine handles uncertainty conservatively instead of silently miscalculating money or deadlines.

---

## C1. Shiprocket: `"7 working days"` vs `"7 days"` Dispute Window & Resolution SLA

- **Conflict:**
  - Most Shiprocket weight-management pages and tutorial videos state sellers have **`7 working days`** from discrepancy creation to accept or dispute before auto-acceptance.
  - Other Shiprocket pages/community guides casually say **`7 days`**.
  - **Resolution SLA** also varies across official pages: `5 to 6 working days`, `5 to 7 working days`, and *"minimum of 7 days"*.
  - **Saturday ambiguity:** Shiprocket's pickup policy states **Sundays and national holidays** are non-working days (Saturday pickups roll to Monday only after 11:00 AM cutoff), **but no public Shiprocket doc explicitly clarifies whether Saturdays count as working days for the weight-dispute auto-accept clock**.
- **Risk if ignored:** Counting Mon–Fri (excluding Saturdays) when Shiprocket counts Sat or calendar days could cause a seller to **miss auto-acceptance by 1–2 days and lose ₹ permanently**.
- **WeightGuard Mitigation:**
  - Default `window_type: "working_days"`, `dispute_window_days: 7`, with a **conservative Saturday-counting toggle** (default **treat Saturday as working day**, warn user!) + editable **2026–2027 holiday list**.
  - Also display a secondary **"Calendar-day worst-case cutoff"** (`raised_date + 7 calendar days`) and mark both as *estimated — verify live countdown in Shiprocket panel*.

---

## C2. Non-5000 Volumetric Divisors Across Courier Services

- **Conflict:**
  - `OVERVIEW.md` and most Indian blogs casually claim **`L × B × H / 5000`** applies everywhere.
  - **Verified counter-evidence:**
    1. **Shiprocket official volumetric doc** explicitly lists **FedEx Surface / Surface Light / Surface Min = `4500`** and **Aramex = `6000`** (default = `5000`).
    2. **Delhivery One:** `calculating-volumetric-weight` specifies **`5000`** for Surface & Express, yet another `help.delhivery.com` snippet references **`"typically 4000 or 5000"`** depending on context/legacy parameters.
    3. **DTDC:** Secondary aggregator docs specify **Surface = `4750`**, **Air/International = `5000`**.
    4. **Blue Dart:** Standard Air/Express = `5000`, while **Dart Surfaceline** ground/cargo contracts may use **`4000` / `4500` / CFT** (not verified as a single flat public number).
    5. **XpressBees:** Custom B2B/express contracts may use `4000` or `4500` instead of `5000`.
- **Impact example (`30 × 25 × 20 cm = 15,000 cm³`):**
  - At `/ 6000` → **`2.50 kg`**
  - At `/ 5000` → **`3.00 kg`**
  - At `/ 4750` → **`3.16 kg`** → rounds to **`3.5 kg`** slab!
  - At `/ 4500` → **`3.33 kg`** → rounds to **`3.5 kg`** slab!
  - At `/ 4000` → **`3.75 kg`** → rounds to **`4.0 kg`** slab!
- **WeightGuard Mitigation:** Never hardcode `5000`. Read `volumetric_divisor` from `config/courier-rules.json` per provider/service mode, allow per-row or global **rate-card override**, and flag `uncertain_divisor` whenever a non-default courier/service (like Blue Dart Surface, DTDC Surface, FedEx Surface, or Delhivery B2B) is detected.

---

## C3. Shiprocket Slab Rounding: `500 g` Slabs vs `"Next Full Kilogram"` Doc Wording

- **Conflict:**
  - Domestic e-commerce rate cards on Shiprocket typically bill in **`500 g` (`0.5 kg`)** increments (minimum `500 g`).
  - Shiprocket's volumetric calculation support doc says *"dimensions should be rounded up to the nearest whole centimeter, and final weight fractions are typically rounded up to the next full kilogram depending on policy."* (Likely reflects courier/international/1 kg-slab tiers rather than 0.5 kg domestic slabs.)
- **WeightGuard Mitigation:** Default `slab_step_g: 500`, `min_weight_g: 500`, **with configurable `slab_step_g` (`250`, `500`, `1000`) and optional `ceil(dim_cm)` toggle** — never force 1 kg rounding silently on 500 g domestic shipments.

---

## C4. Delhivery Flyer Dead-Weight Rule vs `< 1 kg` General Wording & Manifested/Claim Restrictions

- **Conflict / Nuance:**
  - `help.delhivery.com/docs/calculating-volumetric-weight` states: *"For shipments packed in flyers, Delhivery charges only on the basis of dead weight up to 1 kg."* AND also states *"if dead weight < 1 kg, Delhivery uses dead weight as-is; if > 1 kg, `max(Dead Weight, L×B×H/5000)`."*
  - **Practical tension:** In real seller reports (Reddit/OneflowAI/Blooprint), puffed polybags or rigid-feeling boxes **still get billed volumetrically** by automated hub scanners — and Delhivery evaluates disputes against **`Manifested dead wt.` / `Manifested vol wt.`** plus sorter machine images. If a box (not a flyer) weighs 600 g dead weight but measures `30×25×20 cm` (`3.0 kg` vol), assuming blanket `< 1 kg` exemption **could trigger invalid disputes and auto-rejections!**
  - **CSV data gap:** Raw Weight Reconciliation CSV exports often do NOT reliably include whether packaging was a `flyer/polybag` vs `corrugated box`.
- **WeightGuard Mitigation:**
  - Strictly apply the **high-confidence flyer exemption ONLY when BOTH conditions hold**: (1) user/SKU Master explicitly confirms `packaging_type` is `flyer` or `polybag`, AND (2) `dead_weight_g <= 1000` (check `1000` boundary carefully!).
  - If packaging type is unknown/missing, flag as **`NEEDS PACKAGING CONFIRMATION`** (never auto-claim flyer!).
  - If `packaging_type == "box"` and `dead_weight_g < 1000` with high volumetric weight, show an informational **"Check Delhivery `<1 kg` contract clause"** caution note — NOT a guaranteed-win dispute.

---

## C5. Delhivery One: 30-Day Claim Window, 3,000-Row Bulk Cap & Duplicate Active Claim Restriction

- **Verified Rules (Potential Workflow Traps):**
  1. **30 days post-delivery** (`requires_delivered: true`): Undelivered, in-transit, or RTO-in-flight AWBs cannot be claimed on Delhivery One yet.
  2. **3,000-row CSV cap:** Exporting 3,001+ rows in a single bulk upload fails.
  3. **1 active claim per claim type per AWB:** Re-uploading an already-open AWB causes `"active claim already exists"` rejection — wasting ops time and risking duplicate rows inside the same CSV.
  4. **Box name vs manual `LBH` override:** In Delhivery bulk order creation CSVs, providing both `Associated Box Name` and manual `LBH` causes Delhivery to **ignore** the box name and use manual `LBH`.
  5. **Strict template columns:** Renaming/adding/removing columns breaks bulk claim ingestion; unrelated claim-type columns must remain blank.
- **WeightGuard Mitigation:**
  - Enforce `status == Delivered` filter + `days_since_delivery <= 30` gate.
  - Auto-split Delhivery exports into chunks of **`<= 3,000` data rows** (`part1`, `part2`, ...).
  - Deduplicate AWBs within batch + support optional **Already-Open Claims AWB blocklist** upload.
  - Sanitize exports to match exact template structure (no extra injected helper columns inside the upload-ready CSV — put audit notes in a separate file!).

---

## C6. Unverified / Contract-Only Parameters Across Non-Primary Carriers

- **Gap:** XpressBees, DTDC, and Blue Dart do **not** publish complete, unified public domestic weight-dispute policy PDFs covering claim windows, holiday pauses, flyer exemptions, bulk upload limits, or exact ground-mode divisors.
- **WeightGuard Mitigation:** Flag `xpressbees`, `dtdc`, and `bluedart` rules with explicit `uncertain_flags` in `config/courier-rules.json` and surface an amber **"Verify against your signed rate card / aggregator panel"** notice whenever those providers are selected.
