<div align="center">

<a href="https://vedumeena01.github.io/courier-weight-audit-engine/demo/"><picture><source media="(max-width: 640px)" srcset=".github/assets/banner-mobile.svg"><img src=".github/assets/banner.svg" width="100%" alt="WeightGuard: checks courier weight charges, and says so when the courier is right"></picture></a>

<a href="https://vedumeena01.github.io/courier-weight-audit-engine/demo/"><img src=".github/assets/btn-demo.svg" width="160" alt="Live demo"></a>
<a href="#quick-start"><img src=".github/assets/btn-quickstart.svg" width="160" alt="Quick start"></a>
<a href="#results"><img src=".github/assets/btn-results.svg" width="160" alt="Results"></a>
<a href="#limitations"><img src=".github/assets/btn-limits.svg" width="160" alt="Limitations"></a>

WeightGuard reads a courier's weight discrepancy file and works out what each parcel should have been billed. It separates fair charges from ones worth disputing, shows how many days are left, and prepares the dispute. Everything runs in the browser, so no order data is uploaded.

<a href="https://github.com/vedumeena01/courier-weight-audit-engine/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/vedumeena01/courier-weight-audit-engine/ci.yml?branch=main&style=flat-square&label=CI&labelColor=161F2D" height="24" alt="CI status"></a> <img src="https://img.shields.io/badge/JavaScript-161F2D?style=flat-square&logo=javascript&logoColor=DCE9F7" height="24" alt="JavaScript"> <img src="https://img.shields.io/badge/Node.js%2020+-161F2D?style=flat-square&logo=nodedotjs&logoColor=DCE9F7" height="24" alt="Node.js 20 or newer"> <img src="https://img.shields.io/badge/HTML%20%2B%20CSS-161F2D?style=flat-square&logo=html5&logoColor=DCE9F7" height="24" alt="HTML and CSS"> <img src="https://img.shields.io/badge/GitHub%20Pages-161F2D?style=flat-square&logo=githubpages&logoColor=DCE9F7" height="24" alt="GitHub Pages">

</div>

<div align="center">

<img src=".github/assets/numbers-1.svg" width="410" alt="225 automated tests pass on Windows and Linux. 0 files uploaded, it all runs in your browser."> <img src=".github/assets/numbers-2.svg" width="410" alt="0.45 seconds to audit 10,000 made-up shipments on one PC. 6 courier rule sets, kept as plain JSON.">

</div>

> [!IMPORTANT]
> This is a working prototype tested only on synthetic data. No real seller export has been tested yet, and no money has been recovered with it. It is an independent project, not affiliated with or endorsed by Shiprocket, Delhivery or any other courier.

## How it works

<div align="center">

<a href="#how-it-works"><picture><source media="(max-width: 640px)" srcset=".github/assets/flow-mobile.svg"><img src=".github/assets/flow.svg" width="100%" alt="Import the file, find the rules for that courier, compare expected and billed weight, count the days left, then decide"></picture></a>

</div>

| Step | What it does |
| :-- | :-- |
| **Import** | Reads CSV or XLSX, maps the columns, keeps leading zeros in AWB numbers, and sets duplicate rows aside. |
| **Rules** | Picks the volumetric divisor, billing slab and flyer rule for that courier and service. |
| **Compare** | Takes the larger of packed and volumetric weight, rounds up to the slab, and compares it with the billed weight. It also checks zone, return, fuel and GST charges. |
| **Deadline** | Counts the days left in Indian time. A deadline printed in the file always wins over an estimated one. |
| **Decide** | Labels the row and explains why. If something is missing, it asks for a manual check. |

No language model takes part in the arithmetic. The rules are plain data in [`config/courier-rules.json`](config/courier-rules.json), each with its source, so a changed policy needs no change in the code.

## Screenshots

<img src="docs/assets/dashboard_overview.png" width="100%" alt="Result screen: 66 of 99 charges are fair, 30 look wrong, and the three most urgent disputes, on synthetic data">

<details>
<summary><b>One shipment, and the check before dispatch</b></summary>
<br>

**A fair charge, explained**

<img src="docs/assets/shipment_detail_drawer.png" width="100%" alt="One shipment: scale weight, size weight, fair slab and billed weight side by side, with the reason">

**Calculator that warns when a parcel sits just over a billing slab**

<img src="docs/assets/preship_slab_trap.png" width="100%" alt="Pre-shipment calculator">

</details>

## Quick start

The fastest way is the [live demo](https://vedumeena01.github.io/courier-weight-audit-engine/demo/): press **Guided demo in 5 steps** for a short tour, or **See the demo** to look around.

To run it from source you need Node.js 20 or newer. There is nothing to install.

```sh
git clone https://github.com/vedumeena01/courier-weight-audit-engine.git
cd courier-weight-audit-engine
node engine-v2/wg-cli.mjs audit sample-data/shipments_100.csv --as-of 2026-12-28
```

<div align="center">

<img src=".github/assets/terminal.svg" width="760" alt="Terminal recording of an audit of 100 synthetic shipments: 30 findings, 66 with no discrepancy">

</div>

To see every step behind one parcel, such as the one in the banner:

```sh
node engine-v2/wg-cli.mjs trace sample-data/shipments_100.csv 000900000001 --as-of 2026-12-28
```

For the browser version, open `dist/offline-app/index.html`, or double-click `launch_weightguard.bat` in that folder on Windows.

## For couriers and aggregators

- **Fewer weak disputes.** Fair volumetric charges are explained to the seller instead of being sent to a support team.
- **Your own rules.** Divisors, slabs, dispute windows and holidays are settings, not code.
- **An answer for every row.** The engine returns each step with its inputs, the rule applied and the reason.
- **Easy to embed.** [`runEnginePipeline`](engine-v2/pipeline.mjs) is one JavaScript function with no dependencies.

These describe the design. How much it would reduce disputes has not been measured, and a pilot on real, anonymised exports is the next step.

## Results

| Shipments | Time to read, audit and match evidence |
| --: | --: |
| 100 | 29 ms |
| 1,000 | 74 ms |
| 5,000 | 313 ms |
| 10,000 | 545 ms |

Median of 7 runs on one Windows laptop with Node.js 24 ([performance report](docs/reports/PERFORMANCE_REPORT.md)).

We also compared it with the usual spreadsheet check, L × B × H ÷ 5000, on 500 synthetic shipments:

| Method | Flagged correctly (precision) | Problems found (recall) | Fair charges wrongly flagged |
| :-- | --: | --: | --: |
| Spreadsheet formula | 28.7% | 34.6% | 32.5% |
| WeightGuard, high and medium confidence | 83.9% | 100% | 7.8% |
| WeightGuard, high confidence only | 100% | 80.8% | 0% |

The same project wrote both the test shipments and the engine, so this shows that the rules work as intended. It does not show accuracy on real courier data. The [evaluation report](engine-v2/eval/EVAL_REPORT.md) has the details.

## Tests

```sh
npm test         # 225 tests, one of them needs Python 3.8 or newer
npm run browsers # walk through the app in Chrome, Edge and Firefox, if installed
npm run build    # rebuild dist/offline-app
npm run bench    # timings
npm run eval     # comparison with the spreadsheet formula
```

<details>
<summary><b>Project layout</b></summary>
<br>

```
app/               browser app and the audit modules in app/src
engine-v2/         pipeline with a trace for each row, command line tool, evaluation
config/            courier rules with their sources
dist/offline-app/  built app that opens without a server
landing-page/      product page published on GitHub Pages
sample-data/       synthetic shipments, SKU master and rate card
tests/             automated tests and benchmark
validation-loop/   test cases rebuilt from public sources
docs/              guides, research and reports
```

</details>

## Limitations

- Column names were taken from public documentation. Real exports may differ, and then you map the columns by hand.
- Divisors and dispute windows depend on the contract. Some defaults come from secondary sources and are marked that way in the rules file.
- Evidence photos are matched by file name only. A person has to look at the photo.
- It never logs in to a courier panel or submits a dispute. It prepares the file and the text.
- The courier makes the final decision, so no refund is guaranteed.
- Tested in Chromium. Firefox, Safari and phones are untested.

The full list is in [known limitations](docs/reports/KNOWN_LIMITATIONS.md).

## Documents

| Document | What is in it |
| :-- | :-- |
| [Architecture](docs/ARCHITECTURE.md) | Modules and how the money totals avoid double counting |
| [Getting started guide](docs/ONBOARDING_GUIDE.md) | Which files to export and how to run the first audit |
| [Courier rules](docs/research/VERIFIED_COURIER_RULES.md) | Published rules, with sources |
| [Privacy check](docs/reports/PRIVACY_VERIFICATION.md) | How the no-upload claim was checked |
| [Self-review](docs/reports/RED_TEAM_JURY_FAILURE_AUDIT.md) | Defects found by attacking the project, and their fixes |
| [All documents](docs/README.md) | Index of the `docs` folder |

## License

[MIT](LICENSE). Built with AI assistance. To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md). For security issues, read [SECURITY.md](SECURITY.md).

<div align="center">

<a href="https://github.com/vedumeena01"><img src=".github/assets/footer.svg" width="100%" alt="More projects by Vedprakash Meena"></a>

Built by [Vedprakash Meena](https://github.com/vedumeena01) &nbsp;·&nbsp; [Portfolio](https://vedumeena01.github.io) &nbsp;·&nbsp; [LinkedIn](https://linkedin.com/in/vedprakash-meena-58a427309)

</div>
