# WeightGuard India — Performance Benchmark Report

**Environment:** Node.js `v24.18.0`, Windows desktop CPU, single-threaded synchronous execution (`node tests/bench.mjs`).  
**Datasets:** Deterministically generated `SYNTHETIC DATA — DEMONSTRATION ONLY` CSVs (`sample-data/shipments_*.csv`) plus 50 synthetic evidence filenames for matching.

## Actual Measured Timings (v2.1.0, 2026-12-30)

Median of 7 runs, on a laptop with an Intel Core i5-1340P. The runs took place while other programs were open.

| Shipments | CSV Parse (ms) | Audit Engine (ms) | Evidence Match (50 files) (ms) | Total (ms) | Fastest to slowest total (ms) | Discrepancies Found | Duplicates Excluded |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 3.46 | 23.24 | 2.77 | **29.47** | 25 to 32 | 30 | 1 |
| 1,000 | 11.14 | 59.22 | 3.31 | **73.66** | 63 to 92 | 337 | 1 |
| 5,000 | 78.51 | 220.32 | 14.09 | **312.91** | 278 to 398 | 1,651 | 1 |
| 10,000 | 104.00 | 424.82 | 15.80 | **544.61** | 517 to 601 | 3,375 | 1 |

The v2.0.0 report gave 446.60 ms for 10,000 shipments, from a single run.

## Older Stress Benchmark, not repeated for v2.1.0 (`O(n+m)` Inverted Token Index)
- **5,000 shipments × 1,000 evidence files (v1.1 benchmark):** **`20.94 ms`** (down from **`725.76 ms`** pre-fix — **~35× speedup**!).
- **10,000 shipments × 50 evidence files (v1.2 with billing anomalies):** **`15.76 ms`** (`823.02 ms` total end-to-end incl. `PP15/PP30/PP31` checks).

## Analysis
- **Audit engine throughput:** about 23,500 shipments a second (425 ms for 10,000 rows) on a single thread.
- **Evidence matching scaling:** Replaced `O(shipments × files)` regex scanning with `O(shipments + files)` inverted basename token indexing (plus exact immediate parent folder `>= 6` chars for per-AWB folders).
- **UI rendering:** Shipment table paginates at `50` rows/page so DOM size stays constant even at `10,000` rows.
- **Unmeasured note:** In-browser FileReader disk read latency and actual 10,000-row mobile browser memory peak were not separately benchmarked in this report.
