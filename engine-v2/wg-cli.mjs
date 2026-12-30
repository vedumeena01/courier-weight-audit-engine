#!/usr/bin/env node
/**
 * WeightGuard Engine v2 — Standalone Researcher CLI
 *
 * Usage:
 *   node engine-v2/wg-cli.mjs audit <csv> [--sku <csv>] [--rate <csv>] [--as-of YYYY-MM-DD]
 *   node engine-v2/wg-cli.mjs trace <csv> <awb> [--sku <csv>] [--rate <csv>] [--as-of YYYY-MM-DD]
 *   node engine-v2/wg-cli.mjs headers <csv>
 *   node engine-v2/wg-cli.mjs eval
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { MAX_IMPORT_BYTES, autoMapHeaders, formatINR, guessCsvPreset, identifyPiiColumns, parseCsvTable } from '../app/src/csv.mjs';
import { buildRateCardList, buildSkuIndex } from '../app/src/engine.mjs';
import { isValidCalendarDate, parseIstDate } from '../app/src/deadlines.mjs';
import { runEnginePipeline } from './pipeline.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [, , cmd, ...rest] = process.argv;

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function getFlag(name, fallback = null) {
  const idx = rest.indexOf(name);
  if (idx < 0) return fallback;
  if (idx + 1 >= rest.length || rest[idx + 1].startsWith('--')) {
    fail(`Flag "${name}" requires a value.`);
  }
  return rest[idx + 1];
}

function readCsvFileSafe(p) {
  if (!p) fail('Missing CSV file path.');
  if (p.toLowerCase().endsWith('.xlsx')) {
    fail('wg-cli supports CSV/TSV inputs directly; export .xlsx as CSV or open in the browser app.');
  }
  if (!fs.existsSync(p)) fail(`File not found: ${p}`);
  const st = fs.statSync(p);
  if (!st.isFile()) fail(`Path is not a file: ${p}`);
  if (st.size > MAX_IMPORT_BYTES) fail(`File exceeds safe ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB CLI limit: ${p}`);
  return fs.readFileSync(p, 'utf8');
}

function loadOptionalTable(p) {
  if (!p) return null;
  return parseCsvTable(readCsvFileSafe(p), { tolerant: true });
}

if (cmd === 'headers' && rest[0]) {
  try {
    const tbl = parseCsvTable(readCsvFileSafe(rest[0]), { tolerant: true });
    const map = autoMapHeaders(tbl.headers);
    const out = {
      file: rest[0],
      preset_guess: guessCsvPreset(tbl.headers),
      columns_total: tbl.headers.length,
      skipped_banner_rows: tbl.skippedBannerRows?.length || 0,
      pii_columns_detected: identifyPiiColumns(tbl.headers),
      mapped_fields: Object.fromEntries(Object.entries(map).filter(([, v]) => Boolean(v))),
      unmapped_columns: tbl.headers.filter((h) => !Object.values(map).includes(h)),
    };
    console.log(JSON.stringify(out, null, 2));
  } catch (err) {
    fail(err.message);
  }
} else if ((cmd === 'audit' || cmd === 'trace') && rest[0]) {
  try {
    const csvPath = rest[0];
    const skuPath = getFlag('--sku');
    const ratePath = getFlag('--rate');
    const asOf = getFlag('--as-of');
    let nowMs = Date.now();
    if (asOf !== null) {
      const m = asOf.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m || !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
        fail(`Invalid --as-of date "${asOf}". Expected real calendar date YYYY-MM-DD.`);
      }
      nowMs = parseIstDate(`${asOf}T12:00:00+05:30`);
    }
    const table = parseCsvTable(readCsvFileSafe(csvPath), { tolerant: true });
    const skuIndex = skuPath ? buildSkuIndex(loadOptionalTable(skuPath)) : new Map();
    const rateCards = ratePath ? buildRateCardList(loadOptionalTable(ratePath)) : [];
    const res = runEnginePipeline({ table, skuIndex, rateCards, nowMs });

    if (cmd === 'trace') {
      const targetAwb = rest[1];
      if (!targetAwb || targetAwb.startsWith('--')) {
        fail('Usage: node engine-v2/wg-cli.mjs trace <csv> <awb>');
      }
      const hit = res.rows.find((r) => r.awb === targetAwb || r.primaryId === targetAwb);
      if (!hit) {
        fail(`AWB "${targetAwb}" not found in ${csvPath}.`);
      }
      console.log(JSON.stringify(res.tracesByKey.get(hit.key), null, 2));
    } else {
      console.log(`WeightGuard Engine v${res.engineVersion} — Pipeline Summary (${res.elapsedMs} ms)`);
      console.log(`Preset guess: ${res.presetGuess} | Rows: ${res.counts.total} | Duplicates excluded: ${res.counts.duplicates}`);
      console.log(`PII columns detected (omitted from exports): ${res.piiColumnsDetected.join(', ') || 'none'}`);
      console.log(`Findings: ${res.counts.discrepancies} (High: ${res.counts.high}, Medium: ${res.counts.medium}, Low: ${res.counts.low}) | Manual: ${res.counts.manual} | Insufficient: ${res.counts.insufficient} | No Discrepancy: ${res.counts.noDiscrepancy}`);
      console.log(`Reported Hold: ${formatINR(res.financials.reported_additional_inr)} | Est. Diff: ${formatINR(res.financials.estimated_billing_diff_inr)} | Potentially Disputable: ${formatINR(res.financials.potentially_disputable_inr)} | Submitted: ${formatINR(res.financials.submitted_claim_inr)}`);
      console.log(`Deadlines: <=24h=${res.counts.expiring24h}, <=48h=${res.counts.expiring48h}, <=5d=${res.counts.expiring5d}, expired=${res.counts.expired}, uncertain=${res.counts.uncertainDeadline}`);
    }
  } catch (err) {
    fail(err.message);
  }
} else if (cmd === 'eval') {
  execFileSync(process.execPath, [path.join(HERE, 'eval', 'run_eval.mjs')], { stdio: 'inherit' });
} else {
  console.log([
    'WeightGuard Engine v2 CLI (100% Offline, Zero Dependencies)',
    '  node engine-v2/wg-cli.mjs audit <csv> [--sku <csv>] [--rate <csv>] [--as-of YYYY-MM-DD]',
    '  node engine-v2/wg-cli.mjs trace <csv> <awb> [--sku <csv>] [--rate <csv>] [--as-of YYYY-MM-DD]',
    '  node engine-v2/wg-cli.mjs headers <csv>',
    '  node engine-v2/wg-cli.mjs eval',
  ].join('\n'));
}
