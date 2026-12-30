/**
 * Unit tests for WeightGuard Engine v2 (7-stage pipeline trace + CLI helpers).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseCsvTable } from '../app/src/csv.mjs';
import { parseIstDate } from '../app/src/deadlines.mjs';
import { runEnginePipeline } from './pipeline.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const AS_OF = parseIstDate('2026-12-28T12:00:00+05:30');

test('EV2-01 Pipeline emits exact 7 stages, assumptions_missing, next_actions, and provenance', () => {
  const csv = 'AWB,Provider,Courier,Service,Packaging Type,Status,Discrepancy Date,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm),Additional Charge\n000111,delhivery,Delhivery,Surface,flyer,Delivered,2026-12-20,315,1500,28,22,10,80\n';
  const res = runEnginePipeline({ table: parseCsvTable(csv), nowMs: AS_OF });
  assert.equal(res.engineVersion, '2.0.0');
  const tr = res.tracesByKey.get('AWB:000111');
  assert.equal(tr.stages.length, 7);
  assert.ok(tr.assumptions_missing.includes('pre_dispatch_photo_missing'));
  assert.ok(tr.next_actions.some((a) => a.code === 'CAPTURE_OR_LOCATE_PROOF'));
  assert.equal(tr.stages[1].output.flyerEligible, true);
  assert.equal(tr.stages[6].output.classification, 'HIGH CONFIDENCE');
});

test('EV2-02 Pipeline trace keeps mandatory 400g / 30x20x10cm as NO DISCREPANCY without false action', () => {
  const csv = 'AWB,Provider,Courier,Service,Packaging Type,Status,Discrepancy Date,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm)\n000900000001,shiprocket,Delhivery,Surface,box,Delivered,2026-12-24,400,1500,30,20,10\n';
  const res = runEnginePipeline({ table: parseCsvTable(csv), nowMs: AS_OF });
  const tr = res.tracesByKey.get('AWB:000900000001');
  assert.equal(tr.stages[6].output.classification, 'NO DISCREPANCY');
  assert.ok(!tr.next_actions.some((a) => a.code === 'PREPARE_DISPUTE_DRAFT'));
});

test('EV2-03 Standalone CLI trace & headers commands run cleanly offline', () => {
  const cli = path.join(HERE, 'wg-cli.mjs');
  const csv = path.join(ROOT, 'sample-data', 'shipments_100.csv');
  const traceOut = JSON.parse(execFileSync(process.execPath, [cli, 'trace', csv, '000900000002', '--as-of', '2026-12-28'], { encoding: 'utf8' }));
  assert.equal(traceOut.stages.length, 7);
  assert.equal(traceOut.awb, '000900000002');
  const hdrOut = JSON.parse(execFileSync(process.execPath, [cli, 'headers', csv], { encoding: 'utf8' }));
  assert.ok(hdrOut.pii_columns_detected.includes('Customer Name'));
  assert.ok(hdrOut.pii_columns_detected.includes('Phone'));
});

test('EV2-04 Eval harness report exists and shows 0.0% FPR in Strict High-Only mode', () => {
  const rpt = fs.readFileSync(path.join(HERE, 'eval', 'EVAL_REPORT.md'), 'utf8');
  assert.match(rpt, /Strict High-Only.*100\.0%.*0\.0%/);
  assert.match(rpt, /SYNTHETIC EVAL BENCHMARK/);
});
