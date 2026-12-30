# WeightGuard India — Performance Benchmark Report

**Environment:** Node.js `v24.18.0`, Windows desktop CPU, single-threaded synchronous execution (`node tests/bench.mjs`).  
**Datasets:** Deterministically generated `SYNTHETIC DATA — DEMONSTRATION ONLY` CSVs (`sample-data/shipments_*.csv`) plus 50 synthetic evidence filenames for matching.

## Actual Measured Timings (v2.0.0, 2026-12-30)

| Shipments | CSV Parse (ms) | Audit Engine (ms) | Evidence Match (50 files) (ms) | Total End-to-End (ms) | Discrepancies Found | Duplicates Excluded |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 3.70 | 19.66 | 2.69 | **26.04** | 30 | 1 |
| 1,000 | 14.41 | 50.63 | 3.34 | **68.38** | 337 | 1 |
| 5,000 | 66.67 | 219.03 | 13.84 | **299.54** | 1,651 | 1 |
| 10,000 | 128.23 | 298.05 | 20.32 | **446.60** | 3,375 | 1 |

## Additional Stress Benchmark (`O(n+m)` Inverted Token Index)
- **5,000 shipments × 1,000 evidence files (v1.1 benchmark):** **`20.94 ms`** (down from **`725.76 ms`** pre-fix — **~35× speedup**!).
- **10,000 shipments × 50 evidence files (v1.2 with billing anomalies):** **`15.76 ms`** (`823.02 ms` total end-to-end incl. `PP15/PP30/PP31` checks).

## Analysis
- **Audit engine throughput:** ~32,000 shipments/sec (`311 ms` for `10,000` rows), completing `10,000`-row parse + audit + 50-file match in **`414.66 ms`** — comfortably under half a second on a single thread.
- **Evidence matching scaling:** Replaced `O(shipments × files)` regex scanning with `O(shipments + files)` inverted basename token indexing (plus exact immediate parent folder `>= 6` chars for per-AWB folders).
- **UI rendering:** Shipment table paginates at `50` rows/page so DOM size stays constant even at `10,000` rows.
- **Unmeasured note:** In-browser FileReader disk read latency and actual 10,000-row mobile browser memory peak were not separately benchmarked in this report.
