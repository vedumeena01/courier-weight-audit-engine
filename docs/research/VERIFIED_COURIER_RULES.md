# Verified Official Courier Rules — India (Shiprocket, Delhivery & Major Couriers)

**Access / Verification Date:** 2026-12-28  
**Truthfulness Standard:** Every parameter below is labeled with its exact verification level (`Primary Official`, `Official Search Snippet`, `Secondary Source`, or `Not publicly verified`). Never treat account-specific rate cards or unverified carrier defaults as legally binding without checking the seller's active panel and signed contract.

---

## 1. Quick Master Comparison Table

| Parameter | Shiprocket (Aggregator) | Delhivery One (Direct B2C) | XpressBees | DTDC | Blue Dart |
| --- | --- | --- | --- | --- | --- |
| **Chargeable Weight** | `max(Dead, Volumetric)` (Official) | `max(Dead, Volumetric)` — see flyer/`<1 kg` rule (Official) | `max(Dead, Volumetric)` (Secondary) | `max(Dead, Volumetric)` (Secondary) | `max(Gross, Volumetric)` (Primary Official) |
| **Standard Volumetric Divisor (`L×B×H` cm)** | **`5000`** default; **`4500`** FedEx Surface/Light/Min; **`6000`** Aramex (Official SOP snippet) | **`5000`** Surface & Express (Official); see conflict C2 on `4000` context note | **`5000`** reported standard (Secondary; `4000/4500` possible in custom contracts) | Air: **`5000`**; Surface: **`4750`** (Secondary aggregator docs; official `dtdc.in` table not publicly verified) | **`5000`** standard Air/Express (Secondary + Price Finder); Surfaceline/ground divisor contract-dependent (Not publicly verified as flat public constant) |
| **Minimum Chargeable Weight** | **`500 g`** (0.5 kg) default minimum on panel (Official snippet) | Not publicly verified as single universal minimum across all plans (`500 g` common B2C default) | Not publicly verified (`500 g` common domestic default) | Not publicly verified | Not publicly verified |
| **Slab Rounding** | Typically `500 g` domestic slabs; **note conflict:** Shiprocket volumetric doc mentions rounding dims up to nearest cm and weight fractions up to next full kg *depending on policy* | Rate-card dependent (`500 g` common B2C; exact rounding formula not publicly verified on public doc) | Not publicly verified (contract/aggregator dependent) | Not publicly verified | Not publicly verified |
| **Packaging Weight** | Must include box, cushioning, tape, label (Official) | Must include item, cushioning, box/flyer (Official) | Must include packaging (Secondary) | Must include packaging (Secondary) | Must include packaging (Secondary) |
| **Flyer / Polybag Exception** | **Per-courier rule** (no blanket Shiprocket exemption verified) | **Dead weight only up to `1 kg`** for shipments packed in flyers/polybags (Official) | Not publicly verified | Not publicly verified | Not publicly verified |
| **Claim / Dispute Window** | **`7 working days`** from discrepancy raised (auto-accepts if no action; see Conflict C1 on `"7 days"` phrasing) | **`30 days` post-delivery** (Official) | Typically `4–7 days` via aggregators (direct portal window Not publicly verified) | Not publicly verified | Not publicly verified |
| **Requires `Delivered` Status?** | **No** (raised during transit/hub scan; disputed on panel while shipment continues) | **Yes** — delivered shipments only (Official) | Not publicly verified | Not publicly verified | Not publicly verified |
| **Bulk Upload Limit** | Not publicly verified as single public CSV dispute-upload cap (panel-driven) | **`3,000` rows per CSV file** (Official) | Not publicly verified | Not publicly verified | Not publicly verified |
| **Duplicate Active Claim Rule** | Per-AWB panel state (exact duplicate error rule Not publicly verified) | **Max `1` active claim per claim type per AWB** (Official) | Not publicly verified | Not publicly verified | Not publicly verified |
| **Working Days / Holidays** | Sundays & national holidays excluded for pickups (Official); **Saturday dispute-clock treatment Not publicly verified** | Calendar days implied (`30 days` post-delivery); official holiday pause Not publicly verified | Not publicly verified | Not publicly verified | Not publicly verified |

---

## 2. Shiprocket — Detailed Verified Policy

**Primary Sources Resolved / Referenced:**
- `https://www.shiprocket.in/weight-dispute-management/`
- `https://support.shiprocket.in/support/solutions/articles/43000664207-i-want-to-freeze-the-weight-and-dimensions-of-my-product`
- `https://sr-cdn-1.shiprocket.in/docs/sr/SOP+Guidelines.pdf` (returned in official search results)
- `https://www.shiprocket.in/contact/`
- Official `support.shiprocket.in` snippet: *"How to calculate the volumetric weight of my shipment?"* (exact article slug Not resolved via HEAD; facts from official search snippet)

### Verified Rules & Workflows
1. **Weight Terms:** `Entered Weight` (seller dead weight), `Volumetric Weight` (`L×B×H / divisor`), `Applied Weight` (`max(Entered, Volumetric)`), `Charged Weight` (courier hub re-weighed value).
2. **Non-5000 Volumetric Divisors (Official Search Snippet):**
   - Default for most couriers: **`5000`**
   - **FedEx Surface / `FEDEX_SURFACE` / `FEDEX_SURFACE_LIGHT` / `FEDEX_SURFACE_MIN`:** **`4500`**
   - **Aramex:** **`6000`**
   - *Rounding note:* Dimensions rounded up to nearest whole cm; volumetric doc also notes rounding final weight fractions to the next full kg depending on policy — **verify against courier slab in active rate card** (see Conflict C3).
3. **Minimum Weight:** Panel takes **`0.5 kg (500 g)`** as default minimum weight; lightweight parcels (e.g., 50 g) still bill at the courier minimum (typically 500 g).
4. **Wallet Hold Mechanism:** When a courier flags a discrepancy, the **differential extra freight is placed on-hold** in the seller's Shiprocket wallet (shipment continues in transit).
5. **Dispute Deadline & Auto-Acceptance:** Sellers get **`7 working days`** from when the discrepancy is raised (`Weight Management → Weight Discrepancy`) to **Accept** or **Raise a Dispute**. No action triggers **auto-acceptance** and permanent deduction. *(See Conflict C1 regarding `"7 days"` wording).*
6. **Resolution SLA:** Official pages cite **`5 to 6 working days`** (and another page cites `5 to 7 working days` / `minimum of 7 days`). On win, held amount returns to wallet.
7. **Evidence Requirements:**
   - Product category, SKU details, product URL (optional/helpful), written remarks.
   - Clear **images (and/or continuous packing video)** of sealed ready-to-ship package showing **dead weight on a zeroed digital scale**, **L×B×H dimensions measured with tape/ruler**, and **visible AWB/shipping label**.
   - `weight.desk@shiprocket.com` asks for **all sides** volumetric measurement images + dead weight + Ticket ID + AWB(s).
8. **Preventive Feature — Weight Freeze:** `Weight Management → Weight Freeze` allows locking SKU weight & dimensions after submitting product + final packed photos with scale/dimensions and receiving Shiprocket team approval.
9. **Escalation Ladder (Official Search Snippet):**
   - **Level 1:** Panel ticket / standard support (~5 business days response).
   - **Rejected / Auto-Accepted Weight Disputes:** **`weight.desk@shiprocket.com`** (include previous Ticket ID, AWB(s), dead weight & L/B/H photos of all sides).
   - **Escalation Manager:** **`escalation@shiprocket.com`** (Abhinav Barthwal; response cited within 3 business days).
   - **Grievance / Nodal Officer:** **`grievance@shiprocket.com`** (Ashish Sabharwal; response cited within 3 business days; include full ticket trail).
10. **Working Days & Holidays:** Official pickup policy excludes **Sundays and national holidays** (e.g., Saturday post-11:00 AM pickup rolls to Monday if non-holiday). Explicit **weight-dispute** Saturday rule: **Not publicly verified**.

---

## 3. Delhivery One — Detailed Verified Policy

**Primary Official Sources Resolved (2026-12-28):**
- `https://help.delhivery.com/docs/weight-reconciliation`
- `https://help.delhivery.com/docs/calculating-volumetric-weight`
- `https://help.delhivery.com/docs/weight-dispute`
- `https://help.delhivery.com/docs/billing-b2c`
- `https://www.delhivery.com/blog/how-to-avoid-weight-mismatch-charges`

### Verified Rules & Workflows
1. **Volumetric Formula & Chargeable Weight:**
   - Standard Surface & Express divisor: **`5000`** (`L × B × H in cm / 5000`). *(See Conflict C2 on legacy/alternate `4000` mention).*
   - Chargeable weight = **`max(Dead Weight, Volumetric Weight)`** (above 1 kg).
2. **Flyer / Polybag & `<1 kg` Rule (`calculating-volumetric-weight`):**
   - **Flyers/polybags:** Charged strictly on **dead weight only up to `1 kg`**.
   - Help doc phrasing also states: *"If the actual dead weight of the shipment is less than 1 kg, Delhivery uses the dead weight as-is; if > 1 kg, max(Dead Weight, L×B×H/5000)."* *(See Conflict C4 — do NOT blindly apply to rigid cartons without checking contract/sorter proof!)*
3. **Where to Check & Color Indicators (`weight-reconciliation`):**
   - `Main Menu → Finance → Weight Reconciliation` (default filter shows last 2 months).
   - **`+₹` (Green):** Charged *more* than declared weight (claim candidates).
   - **`−₹` (Red):** Charged *less* than declared weight.
   - Displays declared vs charged weight, weight capture source (e.g., auto-captured by sorter machine), and **image icons** for sorter proof photos.
4. **Claim Eligibility & Window:**
   - **`Delivered` shipments only.**
   - Must raise claim within **`30 days` of delivery**.
   - **Only `1` active claim per claim type per AWB** — submitting a duplicate while a claim is open triggers an error/rejection (`"active claim already exists"`).
5. **Bulk Claim CSV Upload (`billing-b2c` / `weight-reconciliation`):**
   - Navigate to `Main Menu → Billing → Raise a claim + → Bulk Upload` (`Try bulk upload`).
   - **Limit:** Up to **`3,000` rows (AWBs) per CSV file**.
   - **Strict Template Rules:** Do **not** rename, add, or remove columns; each claim type is a separate column; enter remarks only under the relevant claim type column; charge amounts auto-populate; supply claimed **weight in grams**, **dimensions (`L`, `B`, `H`) in cm**, and leave unrelated claim-type columns blank.
6. **Manifested Weight & Rejection Notes:**
   - Portal compares against **`Manifested dead wt.`** / **`Manifested vol wt.`** declared at booking.
   - Bulk-order CSV rule: if both `Associated Box Name` and manual `LBH` are supplied, Delhivery **ignores the box name** and uses manual `LBH`.
   - Rejected claims display a **`Remarks`** column explaining the rejection reason.
7. **Evidence & Escalation:**
   - Provide weight (g), L/B/H (cm), and sealed **package images** (label/AWB visible + scale reading / tape measurement recommended).
   - Auto-rejected claims with valid proof can be escalated via **`"Need Help?"`** on the closed claim for manual human review.
   - Approved settlements generate a downloadable **Credit Note** under Billing/Claims; prepaid overcharges refund to wallet.
8. **Rate Card Note:** Public docs do not publish a single universal rate card; exact zone rates, minimum slabs, B2B/Heavy CFT divisors, and contractual overrides live inside each client's Delhivery One rate card / agreement.

---

## 4. XpressBees, DTDC & Blue Dart — Public Verification Summary

| Carrier | What IS Publicly Verified | What Is NOT Publicly Verified |
| --- | --- | --- |
| **XpressBees** | Secondary logistics guides report standard `5000` domestic divisor (`L×B×H/5000`), `max(Dead, Volumetric)`, and typical `4–7 day` dispute windows when routed via aggregators. Custom B2B/merchant contracts may use `4000`/`4500`. | Official direct `xpressbees.com` volumetric divisor table, flyer/polybag exemption, minimum slab rounding, direct claim window, bulk upload limit, holiday/escalation matrix. |
| **DTDC** | Multiple secondary aggregator docs report **Air / International = `5000`** and **Surface = `4750`** (`L×B×H/4750`), billing `max(Dead, Volumetric)`. | Official `dtdc.in`/`dtdc.com` public PDF/page confirming `4750`, slab rounding, flyer rule, dispute window, bulk upload limit, escalation SLA. |
| **Blue Dart** | **Primary Official** (`https://www.bluedart.com/price-finder`): bills higher of **gross (actual) weight or volume/dimensional weight**; provides official Volume Weight Calculator. Standard Air/Express divisor reported at **`5000`** (secondary + calculator tools). Dart Surfaceline Terms limit uninsured loss/damage liability to ₹5,000 (unrelated to divisor). | Official flat public constant for **Dart Surfaceline / Dart Apex** volumetric divisor (contract/service/calculator-dependent; secondary blogs inconsistently cite `4000`, `4500`, or CFT-based factors). Dispute window, flyer rule, bulk upload limit. |

---

## 5. Rate Card Applicability Rule (Critical Disclaimer)

Courier rules in this file are **default public reference rules**, NOT universal contracts:
- Enterprise, high-volume, B2B Cargo / Heavy (`10+ kg`), and custom aggregator tiers frequently override **divisor** (`4000`, `4500`, `4750`, `5000`, `6000`, or CFT), **slab step** (`250 g`, `500 g`, `1 kg`), **minimum weight**, and **flyer exemptions**.
- WeightGuard MUST display a visible banner instructing sellers to confirm divisor, slab step, and flyer applicability against their **active panel rate card / signed agreement**.
