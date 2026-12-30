/**
 * WeightGuard — Real wall-clock performance benchmark for 100, 1,000, 5,000, and 10,000 shipments.
 * Run: node tests/bench.mjs
 */

import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsvTable } from '../app/src/csv.mjs';
import { auditShipments, buildRateCardList, buildSkuIndex } from '../app/src/engine.mjs';
import { matchEvidenceFiles } from '../app/src/evidence.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = path.resolve(HERE, '..', 'sample-data');
const skuIndex = buildSkuIndex(parseCsvTable(readFileSync(path.join(SAMPLE, 'sku_master.csv'), 'utf8')));
const rateCards = buildRateCardList(parseCsvTable(readFileSync(path.join(SAMPLE, 'rate_card.csv'), 'utf8')));
const asOf = Date.UTC(2026, 11, 28, 12, 0, 0) - 330 * 60 * 1000;

const fakeFiles = Array.from({ length: 50 }, (_, i) => ({ name: `001000000${String(i).padStart(3, '0')}_scale.jpg` }));

console.log('Size | Parse (ms) | Audit (ms) | Evidence Match (ms) | Total (ms) | Discrepancies | Duplicates');
console.log('--- | --- | --- | --- | --- | --- | ---');
for (const n of [100, 1000, 5000, 10000]) {
  const raw = readFileSync(path.join(SAMPLE, `shipments_${n}.csv`), 'utf8');
  const t0 = performance.now();
  const table = parseCsvTable(raw);
  const t1 = performance.now();
  const audit = auditShipments({ table, skuIndex, rateCards, nowMs: asOf });
  const t2 = performance.now();
  matchEvidenceFiles(audit.rows, fakeFiles);
  const t3 = performance.now();
  console.log(
    `${n} | ${(t1 - t0).toFixed(2)} | ${(t2 - t1).toFixed(2)} | ${(t3 - t2).toFixed(2)} | ${(t3 - t0).toFixed(2)} | ${audit.counts.discrepancies} | ${audit.counts.duplicates}`
  );
}
