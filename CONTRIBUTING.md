# Contributing to WeightGuard (`courier-weight-audit-engine`)

Contributions are welcome — especially **sanitized header-row-only CSV schemas** from real Indian courier exports and verified policy updates!

## Zero-Cost Privacy Rule (Mandatory)
- **Never commit real customer data** (names, phones, emails, addresses, live AWBs, GSTINs, UTRs, or bank statements).
- **Header-row-only donations** (0 data rows!) are the safest way to help validate Shiprocket, Delhivery One, XpressBees, DTDC, or Blue Dart schemas. Use the *Courier Header Sample* issue template.
- Never add remote runtime dependencies, analytics, cloud uploads, or portal-scraping / auto-login code.

## Local Development Workflow
```bash
# Requires Node.js >= 20 and Python >= 3.8 (only for SRV-01 server test). Zero npm install needed!
npm run build        # Sync rules + demo data -> dist/offline-app/bundle.js
npm test             # Run all 225 tests (core + wild + engine-v2 + red-team + fair-charge + guided-demo)
npm run bench        # Run 100 -> 10,000 shipment benchmark
npm run eval         # Run labeled synthetic ablation harness
```

## Pull Request Checklist
1. Keep changes minimal, deterministic, and zero-dependency.
2. Add a focused regression test in `tests/` for every bug fix or courier rule change.
3. Include official public documentation URL + verification date for any update to `config/courier-rules.json`.
4. Confirm `npm run build` and `npm test` pass cleanly with `0` failures and `0` skipped tests.
5. Never fabricate benchmarks, recovery claims, or unverified seller statistics.
