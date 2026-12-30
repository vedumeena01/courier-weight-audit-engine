/**
 * Guided demo, the seven steps in plain words, and the trial divisor.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { parseCsvTable } from '../app/src/csv.mjs';
import { parseIstDate } from '../app/src/deadlines.mjs';
import { buildRateCardList, buildSkuIndex } from '../app/src/engine.mjs';
import { DEFAULT_COURIER_RULES } from '../app/src/rules.mjs';
import { buildShipmentTrace, explainTrace, runEnginePipeline, withDivisor } from '../engine-v2/pipeline.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const table = (p) => parseCsvTable(read(p));
const rateCards = buildRateCardList(table('sample-data/rate_card.csv'));
const run = (extra = {}) => runEnginePipeline({
  table: table('sample-data/shipments_100.csv'),
  skuIndex: buildSkuIndex(table('sample-data/sku_master.csv')),
  rateCards,
  nowMs: parseIstDate('2026-12-28T12:00:00+05:30'),
  ...extra,
});
const base = run();
const row = (res, awb) => res.rows.find((r) => r.awb === awb && !r.isDuplicate);
const explain = (awb) => explainTrace(row(base, awb), buildShipmentTrace(row(base, awb)));

test('GD-01 A fair charge reads as fair in all seven steps', () => {
  const steps = explain('000900000001');
  assert.equal(steps.length, 7);
  assert.ok(steps.every((s) => s.status === 'OK'));
  assert.match(steps[2].text, /1,500 g\. The courier billed 1,500 g, which matches/);
  assert.equal(steps[6].text, 'The charge is fair.');
});

test('GD-02 A wrong charge says how much was over-billed and the printed deadline', () => {
  const steps = explain('000900000006');
  assert.match(steps[2].text, /which is 2,000 g more/);
  assert.equal(steps[2].status, 'Problem');
  assert.match(steps[4].text, /2026-12-28, as printed in the file/);
  assert.match(steps[6].text, /can be disputed/);
});

test('GD-03 Every row gets seven complete steps with no code words in them', () => {
  for (const r of base.rows) {
    const steps = explainTrace(r, buildShipmentTrace(r));
    assert.equal(steps.length, 7);
    for (const s of steps) {
      assert.ok(s.text && ['OK', 'Problem', 'Check'].includes(s.status), `${r.awb} ${s.title}`);
      assert.equal(/undefined|null|NaN|\[object/.test(s.text), false, `${r.awb}: ${s.text}`);
    }
  }
});

test('GD-04 A trial divisor changes the answer and leaves the real rules alone', () => {
  const rulesBefore = JSON.stringify(DEFAULT_COURIER_RULES);
  const cardsBefore = JSON.stringify(rateCards);
  const trial = run(withDivisor({ rateCards, divisor: 6000 }));
  assert.equal(row(base, '000900000001').expectedSlabG, 1500);
  assert.equal(row(trial, '000900000001').expectedSlabG, 1000);
  assert.equal(row(trial, '000900000001').classification, 'HIGH CONFIDENCE');
  assert.ok(trial.rows.filter((r) => r.volumetricWeightG !== null).every((r) => r.divisor === 6000));
  assert.equal(JSON.stringify(DEFAULT_COURIER_RULES), rulesBefore);
  assert.equal(JSON.stringify(rateCards), cardsBefore);
  assert.throws(() => withDivisor({ divisor: 0 }), RangeError);
});

test('GD-05 The two shipments used by the guided demo fit their steps', () => {
  const ui = read('app/ui.mjs');
  const fair = ui.match(/TOUR_FAIR_AWB = '(\d+)'/)[1];
  const wrong = ui.match(/TOUR_WRONG_AWB = '(\d+)'/)[1];
  assert.equal(row(base, fair).classification, 'NO DISCREPANCY');
  assert.equal(row(base, wrong).classification, 'HIGH CONFIDENCE');
  assert.ok(row(base, wrong).candidateDisputeInr > 0);
  const steps = ui.slice(ui.indexOf('const TOUR_STEPS'), ui.indexOf('function startTour'));
  assert.equal([...steps.matchAll(/^ {4}title: /gm)].length, 5);
});

test('GD-06 The offline copy carries the guided demo and needs no network', () => {
  const bundle = read('dist/offline-app/bundle.js');
  assert.ok(bundle.includes('const TOUR_STEPS'));
  assert.ok(read('dist/offline-app/index.html').includes('id="tour-bar"'));
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org)/.test(bundle), false);
});

test('GD-07 Choosing a new file drops the old result before anything is drawn', () => {
  const ui = read('app/ui.mjs');
  const start = ui.indexOf("getElementById('file-shipments').addEventListener");
  const handler = ui.slice(start, ui.indexOf("getElementById('file-sku').addEventListener"));
  const table = handler.indexOf('state.rawShipmentTable = tbl');
  const clear = handler.indexOf('state.audit = null');
  assert.ok(start > 0 && table > 0 && clear > table && handler.indexOf('renderAll()') > clear);
});

test('REL-01 The page asks for the exact script and styles it was built with', () => {
  const html = read('dist/offline-app/index.html');
  for (const file of ['bundle.js', 'styles.css']) {
    const text = read(`dist/offline-app/${file}`).replace(/\r\n/g, '\n');
    const stamp = createHash('sha256').update(text).digest('hex').slice(0, 10);
    assert.ok(html.includes(`./${file}?v=${stamp}"`), file);
  }
  assert.equal(read('app/src/demo-data.mjs').includes('\\r\\n'), false);
});

test('REL-02 One version number everywhere', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.equal(base.engineVersion, version);
  for (const file of ['app/index.html', 'dist/offline-app/index.html', 'dist/offline-app/launch_weightguard.py']) {
    assert.ok(read(file).includes(`v${version}`), file);
  }
  assert.ok(read('CHANGELOG.md').includes(`## [${version}]`));
});
