# Synthetic Sample Datasets

> **SYNTHETIC DATA — DEMONSTRATION ONLY**

All CSV and JSON files in this directory are deterministically generated synthetic test fixtures for demonstrating and QA-testing WeightGuard. They do **not** represent real Shiprocket/Delhivery exports, real Indian brands, real customer PII, or actual recovered rupee amounts.

Files:
- `shipments_100.csv` (includes all mandatory boundary cases, duplicate AWB, formula-injection literal, invalid dates, negative values, unit confusion, multi-package, RTO, and synthetic PII columns)
- `shipments_1000.csv`
- `shipments_5000.csv`
- `shipments_10000.csv`
- `sku_master.csv`
- `rate_card.csv`
- `expected_cases.json`
- `generate.mjs` (re-run with `node sample-data/generate.mjs`)
