/**
 * A fair charge must never look like something to dispute.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseCsvTable } from '../app/src/csv.mjs';
import { parseIstDate } from '../app/src/deadlines.mjs';
import { compareByDeadline, compareByPriority, canSubmitClaim, getEvidenceStatus } from '../app/src/disputes.mjs';
import { buildShipmentTrace, runEnginePipeline } from '../engine-v2/pipeline.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const nowMs = parseIstDate('2026-12-28T12:00:00+05:30');
const audit = (csv, extra = {}) => runEnginePipeline({ table: parseCsvTable(csv), nowMs, ...extra });
const demo = () => audit(read('sample-data/shipments_100.csv'));

test('FC-01 The 400 g / 30x20x10 cm parcel keeps its hold but has no dispute amount', () => {
  const row = demo().rows.find((r) => r.awb === '000900000001');
  assert.equal(row.classification, 'NO DISCREPANCY');
  assert.equal(row.reportedAdditionalInr, 64);
  assert.equal(row.candidateDisputeInr, null);
});

test('FC-02 No unclaimed fair row in any sample file has a dispute amount', () => {
  for (const n of [100, 1000]) {
    const fair = audit(read(`sample-data/shipments_${n}.csv`)).rows.filter((r) => r.classification === 'NO DISCREPANCY' && r.lifecycleState === 'Detected');
    assert.ok(fair.length > 0);
    assert.deepEqual(fair.filter((r) => r.candidateDisputeInr !== null).map((r) => r.awb), []);
  }
});

test('FC-03 Demo totals are unchanged', () => {
  const f = demo().financials;
  assert.equal(f.reported_additional_inr, 2231.5);
  assert.equal(f.potentially_disputable_inr, 1077.5);
  assert.equal(f.submitted_claim_inr, 96);
});

test('FC-04 A statistical outlier becomes a finding and keeps its amount', () => {
  const head = 'AWB,Provider,Courier,SKU,Packaging Type,Status,Discrepancy Date,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm),Additional Charge';
  const line = (i, dead, charged, l) => `77000${i},shiprocket,Delhivery,SKU-A,box,Delivered,2026-12-24,${dead},${charged},${l},10,10,50`;
  const rows = audit([head, ...[1, 2, 3, 4, 5].map((i) => line(i, 400, 500, 10)), line(6, 2900, 3000, 10)].join('\n')).rows;
  const out = rows.find((r) => r.awb === '770006');
  assert.equal(out.discrepancyType, 'STATISTICAL_OUTLIER');
  assert.equal(out.candidateDisputeInr, 50);
  assert.equal(rows.find((r) => r.awb === '770001').candidateDisputeInr, null);
});

test('FC-05 Proof is not needed for a fair charge, but still missing for a finding', () => {
  const rows = demo().rows;
  const fair = rows.find((r) => r.awb === '000900000001');
  const finding = rows.find((r) => r.classification === 'HIGH CONFIDENCE');
  assert.equal(getEvidenceStatus(fair), 'NOT_NEEDED');
  assert.equal(getEvidenceStatus(fair, { status: 'MATCHED_UNVERIFIED' }), 'MATCHED_UNVERIFIED');
  assert.equal(getEvidenceStatus({ ...fair, lifecycleState: 'Submitted' }), 'MISSING');
  assert.equal(getEvidenceStatus(finding), 'MISSING');
  const stage = buildShipmentTrace(fair).stages[5];
  assert.equal(stage.status, 'OK');
  assert.equal(stage.output.status, 'NOT_NEEDED');
});

test('FC-06 The default order starts with claims that can be filed now, most urgent first', () => {
  const rows = [...demo().rows].sort(compareByPriority);
  const open = rows.filter((r) => canSubmitClaim(r).allowed);
  assert.ok(open.length > 1);
  assert.ok(rows.slice(0, open.length).every((r) => canSubmitClaim(r).allowed));
  assert.equal(rows[0].classification, 'HIGH CONFIDENCE');
  const high = open.filter((r) => r.classification === 'HIGH CONFIDENCE' && Number.isFinite(r.deadline.hoursRemaining));
  assert.equal(rows[0].deadline.hoursRemaining, Math.min(...high.map((r) => r.deadline.hoursRemaining)));
  assert.equal(rows.at(-1).isDuplicate, true);
});

test('FC-07 Sorting by deadline puts closed windows after open ones', () => {
  const buckets = [...demo().rows].sort(compareByDeadline).map((r) => r.deadline.bucket);
  assert.notEqual(buckets[0], 'EXPIRED');
  assert.ok(buckets.slice(buckets.indexOf('EXPIRED')).every((b) => b === 'EXPIRED'));
});

test('FC-09 Deadline counts leave out fair charges', () => {
  const { rows, counts } = demo();
  const count = (b) => rows.filter((r) => !r.isDuplicate && r.classification !== 'NO DISCREPANCY' && r.deadline.bucket === b).length;
  assert.equal(counts.expiring24h, count('EXPIRING_24H'));
  assert.equal(counts.expiring48h, count('EXPIRING_48H'));
  assert.equal(counts.expiring5d, count('EXPIRING_5D'));
  assert.equal(counts.expired, count('EXPIRED'));
  assert.equal(counts.uncertainDeadline, count('UNCERTAIN'));
  assert.deepEqual([counts.expiring24h, counts.expiring48h, counts.expiring5d], [1, 1, 1]);
});

test('FC-08 Table headings match the order the cells are written in', () => {
  const html = read('app/index.html');
  const table = html.slice(html.indexOf('id="shipments-table"'));
  const heads = [...table.slice(0, table.indexOf('</thead>')).matchAll(/<th(?:\s[^>]*)?>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(heads.slice(1, 5), ['AWB / Order', 'Classification', 'Deadline (IST)', '₹ Impact']);
  const ui = read('app/ui.mjs');
  const body = ui.slice(ui.indexOf('function renderShipmentsTable'), ui.indexOf('function renderDisputesQueue'));
  const at = ['classBadge(', 'deadlineBadge(', 'formatINR(r.candidateDisputeInr', 'r.courier)', 'r.sku ||'].map((s) => body.indexOf(s));
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])));
});

test('UI-01 Delete button is only on the rules screen, and disputes come before file inputs', () => {
  const html = read('app/index.html');
  assert.ok(html.indexOf('id="clear-all-btn"') > html.indexOf('id="view-settings"'));
  assert.ok(html.indexOf('id="queue-table"') < html.indexOf('id="file-template"'));
});

test('UI-02 Every element the page script looks up exists in the page', () => {
  const html = read('app/index.html');
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const wanted = [...read('app/ui.mjs').matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  assert.deepEqual(wanted.filter((id) => !ids.has(id)), []);
  assert.equal(ids.size, [...html.matchAll(/ id="/g)].length, 'ids must be unique');
});

test('UI-03 The page keeps to its content policy: no inline styles', () => {
  assert.equal(/\sstyle="/.test(read('app/index.html')), false);
  assert.equal(/setAttribute\('style'/.test(read('app/ui.mjs')), false);
});

test('UI-04 No recommendation tells the seller to move to another courier', () => {
  const text = demo().recommendations.map((r) => `${r.title} ${r.detail}`).join(' ');
  assert.ok(text.includes('re-measure'));
  assert.equal(/alternative|switch courier/i.test(text), false);
});

test('UI-05 Dispute table headings match the order the cells are written in', () => {
  const html = read('app/index.html');
  const table = html.slice(html.indexOf('id="queue-table"'));
  const heads = [...table.slice(0, table.indexOf('</thead>')).matchAll(/<th(?:\s[^>]*)?>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(heads, ['AWB', 'Deadline', '₹ Impact', 'Courier', 'Classification', 'Evidence', 'Claim Eligibility', 'Action']);
  const ui = read('app/ui.mjs');
  const body = ui.slice(ui.indexOf('function renderDisputesQueue'), ui.indexOf('function openDrawer'));
  const at = ['r.primaryId', 'deadlineBadge(', 'formatINR(r.candidateDisputeInr', 'r.courier)', 'classBadge(', 'evidenceBadge('].map((s) => body.indexOf(s));
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])));
});
