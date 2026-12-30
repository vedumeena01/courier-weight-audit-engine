# WeightGuard — Customer Onboarding Guide (Offline Pilot)

## Step 1: Prepare Your Exports (Takes ~3 Minutes)
1. **Discrepancy / Reconciliation File:** Download your CSV (or unencrypted `.xlsx`) from Shiprocket (`Weight Management → Weight Discrepancy`) or Delhivery One (`Weight Reconciliation / Disputes`).
2. **Remove Unnecessary Customer Data (Recommended):** Delete `Customer Name`, `Phone`, `Email`, and `Address` columns before auditing if you prefer extra hygiene (WeightGuard also omits them automatically from exported summary CSVs).
3. **Optional — SKU Master CSV:** Include `SKU`, `Dead Weight (g)`, `Packaging Weight (g)`, `Length (cm)`, `Breadth (cm)`, `Height (cm)`, `Packaging Type` (`flyer` / `polybag` / `box`).
4. **Optional — Rate Card CSV:** Include `Courier`, `Service`, `Zone`, `Base Weight (g)`, `Base Charge (INR)`, `Addl Slab (g)`, `Addl Charge (INR)`, `Divisor`, `Min Weight (g)`, `Fuel Surcharge Pct`.
5. **Optional — Packing Evidence Folder:** Keep photos/videos named with the AWB or Order ID (e.g., `000900000002_scale.jpg`, `000900000002_tape_dim.jpg`, `000900000002_packing.mp4`).

## Step 2: Launch WeightGuard Offline
- **Windows Quick Start:** Double-click `dist/offline-app/launch_weightguard.bat` (starts a local loopback viewer at `http://127.0.0.1:8787/index.html` using Python if available, or opens `index.html` directly).
- **Direct Open:** Double-click `dist/offline-app/index.html` in Chrome or Microsoft Edge.

## Step 3: Run Your First Audit
1. Open **Import & Map**, choose your shipment file, and add optional SKU Master, Rate Card, and Evidence Folder.
2. Review the auto-detected column mappings against the 5-row preview. Fix any mismatched column or weight unit (`g` vs `kg`).
3. Click **Run Audit** — review KPIs, Deadline Urgency, Courier Performance, and SKU Hotspots on the **Dashboard**.
4. Open **Shipments**, filter by `HIGH CONFIDENCE` or `EXPIRING_24H` / `EXPIRING_48H`, and click any row to inspect the full calculation drawer.
5. **Verify matched photos visually** before checking **Content verified by human**, then edit and copy your dispute draft (or export bulk claims using your official blank template CSV).

## Step 4: Save Progress & Clear Data
- WeightGuard does **not** save imported data automatically. Click **Export Tracker State JSON** in **Disputes & Export** before closing if you want to resume lifecycle tracking later.
- Click **Delete All Local Data** at any time to wipe everything from browser memory.
