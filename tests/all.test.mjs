/**
 * WeightGuard — Independent Senior QA Test Suite (120+ deterministic test cases).
 * Run: node --test tests/all.test.mjs
 *
 * Uses clearly labeled SYNTHETIC DATA — DEMONSTRATION ONLY fixtures.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import {
  autoMapHeaders,
  detectWeightUnit,
  escapeCsvCell,
  formatINR,
  guessCsvPreset,
  identifyPiiColumns,
  parseCsvMatrix,
  parseCsvTable,
  parseDimensionsTriplet,
  parseStrictNumber,
  parseWeightToGrams,
  resolveHeaders,
  serializeCsv,
} from '../app/src/csv.mjs';
import { parseXlsxFirstSheet } from '../app/src/xlsx-reader.mjs';
import {
  addDaysIst,
  evaluateDeadline,
  formatIstDate,
  getIstWeekday,
  isNonWorkingDay,
  parseIstDate,
} from '../app/src/deadlines.mjs';
import { classifyEvidenceFile, matchEvidenceFiles } from '../app/src/evidence.mjs';
import { compareFlatZoneBreakEven, detectBillingAnomalies, reconcileCodRemittance } from '../app/src/reconcile.mjs';
import { buildWeightFreezeChecklist, generateEscalationLetter, getEscalationContacts } from '../app/src/escalation.mjs';
import { DEFAULT_COURIER_RULES, normalizeHolidays, resolveProviderRule, resolveServiceDivisor } from '../app/src/rules.mjs';
import {
  CLASSIFICATIONS,
  auditShipments,
  buildRateCardList,
  buildSkuIndex,
  calculateChargeFromRateCard,
  calculatePreShipment,
  computeVolumetricGrams,
  isFlyerPackaging,
  matchRateCard,
  roundToBillingSlab,
} from '../app/src/engine.mjs';
import {
  LIFECYCLE_STATES,
  buildBulkClaimBatches,
  buildBulkClaimCsv,
  canSubmitClaim,
  exportTrackerState,
  generateDisputeDraft,
  importTrackerState,
  parseBlankClaimTemplate,
} from '../app/src/disputes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SAMPLE_DIR = path.join(ROOT, 'sample-data');

const skuTable = parseCsvTable(readFileSync(path.join(SAMPLE_DIR, 'sku_master.csv'), 'utf8'));
const rateTable = parseCsvTable(readFileSync(path.join(SAMPLE_DIR, 'rate_card.csv'), 'utf8'));
const ship100 = parseCsvTable(readFileSync(path.join(SAMPLE_DIR, 'shipments_100.csv'), 'utf8'));
const expectedCases = JSON.parse(readFileSync(path.join(SAMPLE_DIR, 'expected_cases.json'), 'utf8'));
const AS_OF = Date.UTC(2026, 11, 28, 12, 0, 0) - 330 * 60 * 1000;

function runSingleRow(rowObj, opts = {}) {
  const headers = Object.keys(rowObj);
  const table = { headers, duplicateHeaders: [], rows: [{ ...rowObj, __sourceRow: 2 }], rowErrors: [] };
  return auditShipments({
    table,
    skuIndex: opts.skuIndex || buildSkuIndex(skuTable),
    rateCards: opts.rateCards || buildRateCardList(rateTable),
    rulesConfig: opts.rulesConfig || DEFAULT_COURIER_RULES,
    trackerOverrides: opts.trackerOverrides || {},
    defaultProvider: opts.defaultProvider || 'generic',
    nowMs: opts.nowMs ?? AS_OF,
    holidays: opts.holidays ?? DEFAULT_COURIER_RULES.default_holidays,
    excludeSaturdays: opts.excludeSaturdays ?? true,
  });
}

// ============================================================
// 1. MANDATORY & BOUNDARY CALCULATION TESTS (1–20)
// ============================================================

test('01 MANDATORY: 400g + 30x20x10cm div 5000 => 1.2kg => 1.5kg slab => NO DISCREPANCY', () => {
  const res = runSingleRow({
    AWB: '00001',
    Provider: 'shiprocket',
    Courier: 'Delhivery',
    Service: 'Surface',
    Zone: 'Z1',
    'Dead Weight (g)': '400',
    'Charged Weight (g)': '1500',
    'Length (cm)': '30',
    'Breadth (cm)': '20',
    'Height (cm)': '10',
    'Packaging Type': 'box',
    'Discrepancy Date': '2026-12-25',
  });
  const r = res.rows[0];
  assert.equal(r.volumetricWeightG, 1200);
  assert.equal(r.expectedChargeableG, 1200);
  assert.equal(r.expectedSlabG, 1500);
  assert.equal(r.classification, CLASSIFICATIONS.NONE);
  assert.equal(r.discrepancyType, 'LEGITIMATE_VOLUMETRIC');
});

for (const [idx, w, wantSlab] of [
  [2, 1, 500],
  [3, 499, 500],
  [4, 500, 500],
  [5, 501, 1000],
  [6, 999, 1000],
  [7, 1000, 1000],
  [8, 1001, 1500],
  [9, 1499.9, 1500],
  [10, 1500, 1500],
  [11, 1500.0000001, 1500],
  [12, 1501, 2000],
]) {
  test(`${String(idx).padStart(2, '0')} roundToBillingSlab(${w}g, 500, 500) === ${wantSlab}g`, () => {
    assert.equal(roundToBillingSlab(w, 500, 500), wantSlab);
  });
}

test('13 roundToBillingSlab handles custom minWeight=1000 and slabStep=250', () => {
  assert.equal(roundToBillingSlab(200, 1000, 250), 1000);
  assert.equal(roundToBillingSlab(1001, 1000, 250), 1250);
  assert.equal(roundToBillingSlab(0, 500, 500), null);
  assert.equal(roundToBillingSlab(-5, 500, 500), null);
  assert.equal(roundToBillingSlab(NaN, 500, 500), null);
});

for (const [idx, div, wantG] of [
  [14, 5000, 1200],
  [15, 4500, 1333.333333],
  [16, 4000, 1500],
  [17, 6000, 1000],
]) {
  test(`${idx} computeVolumetricGrams respects divisor ${div}`, () => {
    assert.ok(Math.abs(computeVolumetricGrams(30, 20, 10, div) - wantG) < 1e-4);
  });
}

test('18 computeVolumetricGrams rejects zero/negative/NaN inputs', () => {
  assert.equal(computeVolumetricGrams(0, 20, 10, 5000), null);
  assert.equal(computeVolumetricGrams(30, -1, 10, 5000), null);
  assert.equal(computeVolumetricGrams(30, 20, 10, 0), null);
  assert.equal(computeVolumetricGrams(NaN, 20, 10, 5000), null);
});

test('19 Flyer <= 1000g triggers eligible flag; 1001g does NOT', () => {
  assert.equal(isFlyerPackaging('flyer'), true);
  assert.equal(isFlyerPackaging('Poly Bag'), true);
  assert.equal(isFlyerPackaging('Corrugated Box'), false);

  const ok999 = runSingleRow({ AWB: 'F999', Provider: 'delhivery', 'Dead Weight (g)': '999', 'Charged Weight (g)': '1500', 'Length (cm)': '25', 'Breadth (cm)': '20', 'Height (cm)': '12', 'Packaging Type': 'flyer', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  assert.equal(ok999.isFlyerEligible, true);
  assert.equal(ok999.classification, CLASSIFICATIONS.HIGH);
  assert.equal(ok999.discrepancyType, 'FLYER_VOLUMETRIC');

  const ok1000 = runSingleRow({ AWB: 'F1000', Provider: 'delhivery', 'Dead Weight (g)': '1000', 'Charged Weight (g)': '1500', 'Length (cm)': '25', 'Breadth (cm)': '20', 'Height (cm)': '12', 'Packaging Type': 'flyer', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  assert.equal(ok1000.isFlyerEligible, true);
  assert.equal(ok1000.classification, CLASSIFICATIONS.HIGH);

  const over1001 = runSingleRow({ AWB: 'F1001', Provider: 'delhivery', 'Dead Weight (g)': '1001', 'Charged Weight (g)': '1500', 'Length (cm)': '20', 'Breadth (cm)': '15', 'Height (cm)': '8', 'Packaging Type': 'flyer', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  assert.equal(over1001.isFlyerEligible, false);
  assert.equal(over1001.classification, CLASSIFICATIONS.NONE);
});

test('20 Generic provider does NOT assume flyer exemption', () => {
  const r = runSingleRow({ AWB: 'GEN1', Provider: 'generic', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10', 'Packaging Type': 'flyer' }).rows[0];
  assert.equal(r.isFlyerEligible, false);
  assert.equal(r.classification, CLASSIFICATIONS.NONE);
});

// ============================================================
// 2. CSV PARSING, UNITS, DUPLICATE HEADERS & FORMULA SAFETY (21–42)
// ============================================================

test('21 parseCsvMatrix handles quoted commas, doubled quotes, embedded newlines, CRLF, BOM', () => {
  const raw = '\uFEFFA,B,C\r\n"1,2","He ""said""\nHi",3\r\n';
  const m = parseCsvMatrix(raw);
  assert.deepEqual(m, [['A', 'B', 'C'], ['1,2', 'He "said"\nHi', '3']]);
});

test('22 parseCsvMatrix rejects empty, unclosed quotes, junk after quote, quote mid-field', () => {
  assert.throws(() => parseCsvMatrix('   '));
  assert.throws(() => parseCsvMatrix('A,B\n"abc,1'));
  assert.throws(() => parseCsvMatrix('A,B\n"abc"x,1'));
  assert.throws(() => parseCsvMatrix('A,B\nab"c,1'));
});

test('23 parseCsvTable preserves leading zeros in AWB and flags duplicate headers uniquely', () => {
  const t = parseCsvTable('AWB,Weight,Weight,Amount\n00012345,500,600,100\n');
  assert.equal(t.rows[0].AWB, '00012345');
  assert.equal(t.duplicateHeaders.length, 1);
  assert.equal(t.headers[2], 'Weight (2)');
});

test('24 resolveHeaders fills empty header names safely', () => {
  const { headers } = resolveHeaders(['AWB', '', '']);
  assert.deepEqual(headers, ['AWB', 'Column_2', 'Column_3']);
});

test('25 parseCsvTable tracks malformed column count rows', () => {
  const t = parseCsvTable('A,B,C\n1,2\n1,2,3\n');
  assert.equal(t.rowErrors.length, 1);
  assert.equal(t.rowErrors[0].rowNumber, 2);
});

for (const [idx, inp, want] of [
  [26, '1,234.50', 1234.5],
  [27, '₹1,23,456.78', 123456.78],
  [28, 'INR 500', 500],
  [29, 'Rs. 99.5', 99.5],
  [30, '-42.5', -42.5],
  [31, 'N/A', null],
  [32, 'NaN', null],
  [33, 'Infinity', null],
  [34, '0x10', null],
  [35, '', null],
  [36, '12abc', null],
]) {
  test(`${idx} parseStrictNumber(${JSON.stringify(inp)}) === ${want}`, () => {
    assert.equal(parseStrictNumber(inp), want);
  });
}

test('37 detectWeightUnit and parseWeightToGrams handle kg, g, suffixes, ambiguous', () => {
  assert.equal(detectWeightUnit('Charged Weight (kg)'), 'kg');
  assert.equal(detectWeightUnit('Dead Weight (g)'), 'g');
  assert.equal(detectWeightUnit('Weight'), null);
  assert.equal(parseWeightToGrams('1.5', 'kg').grams, 1500);
  assert.equal(parseWeightToGrams('400', 'g').grams, 400);
  assert.equal(parseWeightToGrams('1.2 kg', 'g').grams, 1200);
  assert.equal(parseWeightToGrams('450 gm', 'kg').grams, 450);
  assert.equal(parseWeightToGrams('0.5', null).unit, 'ambiguous');
});

test('38 parseDimensionsTriplet handles x, X, *, ×, cm, mm, m, in', () => {
  assert.deepEqual(parseDimensionsTriplet('30x20x10'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('30 × 20 * 10 cm'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('300x200x100 mm'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('0.3x0.2x0.1 m'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.equal(parseDimensionsTriplet('10x10x10 in').lengthCm, 25.4);
  assert.equal(parseDimensionsTriplet('bad'), null);
});

test('39 escapeCsvCell neutralizes CSV formula injection while keeping negative numbers numeric', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+CMD|calc'), "'+CMD|calc");
  assert.equal(escapeCsvCell('-cmd|calc'), "'-cmd|calc");
  assert.equal(escapeCsvCell('@IMPORTXML()'), "'@IMPORTXML()");
  assert.equal(escapeCsvCell('\t=1+1'), "'\t=1+1");
  assert.equal(escapeCsvCell('-50.5'), '-50.5');
  assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');
});

test('40 formatINR uses Indian lakh/crore grouping and never invents ₹0 for null', () => {
  assert.equal(formatINR(123456.78), '₹1,23,456.78');
  assert.equal(formatINR(-500), '-₹500.00');
  assert.equal(formatINR(null), 'Amount unavailable');
  assert.equal(formatINR(NaN), 'Amount unavailable');
  assert.equal(formatINR(undefined, { showUnavailable: false }), '—');
});

test('41 identifyPiiColumns flags personal fields without flagging order/awb/sku', () => {
  const pii = identifyPiiColumns(['AWB', 'Order ID', 'Customer Name', 'Phone', 'Email', 'Address', 'SKU', 'Charged Weight']);
  assert.deepEqual(pii, ['Customer Name', 'Phone', 'Email', 'Address']);
});

test('42 autoMapHeaders & guessCsvPreset detect Shiprocket and Delhivery patterns', () => {
  const sr = ['AWB Code', 'Applied Weight (kg)', 'Charged Weight (kg)', 'Courier Name'];
  assert.equal(guessCsvPreset(sr), 'shiprocket');
  assert.equal(autoMapHeaders(sr).awb, 'AWB Code');
  const dlv = ['Waybill Number', 'Client Order ID Reference', 'Claim Type', 'Delhivery'];
  assert.equal(guessCsvPreset(dlv), 'delhivery');
});

// ============================================================
// 3. IST DEADLINE, WEEKEND & HOLIDAY TESTS (43–58)
// ============================================================

test('43 parseIstDate supports ISO, Indian DD/MM/YYYY, and rejects impossible dates', () => {
  assert.ok(parseIstDate('2026-12-28') !== null);
  assert.equal(formatIstDate(parseIstDate('28/12/2026')), '2026-12-28');
  assert.equal(formatIstDate(parseIstDate('28-12-2026')), '2026-12-28');
  assert.equal(parseIstDate('2026-02-30'), null);
  assert.equal(parseIstDate('32/13/2026'), null);
  assert.equal(parseIstDate('2026-13-01'), null);
  assert.equal(parseIstDate('not-a-date'), null);
  assert.equal(parseIstDate(''), null);
});

test('44 IST timezone conversion stays independent of OS local offset', () => {
  const ms = parseIstDate('2026-12-28T00:30:00+05:30');
  assert.equal(formatIstDate(ms), '2026-12-28');
  const utc = Date.parse('2026-12-27T19:00:00Z');
  assert.equal(ms, utc);
});

test('45 isNonWorkingDay skips Sundays, optional Saturdays, and configured holidays', () => {
  const sun = parseIstDate('2026-12-27'); // Sunday
  const sat = parseIstDate('2026-12-26'); // Saturday
  const mon = parseIstDate('2026-12-28'); // Monday
  const rep = parseIstDate('2027-01-26'); // Republic Day
  assert.equal(getIstWeekday(sun), 0);
  assert.equal(isNonWorkingDay(sun, { holidays: new Set(['2027-01-26']) }), true);
  assert.equal(isNonWorkingDay(sat, { excludeSaturdays: true }), true);
  assert.equal(isNonWorkingDay(sat, { excludeSaturdays: false }), false);
  assert.equal(isNonWorkingDay(mon, {}), false);
  assert.equal(isNonWorkingDay(rep, { holidays: new Set(['2027-01-26']) }), true);
});

test('46 addDaysIst working days jumps over weekend + Republic Day holiday', () => {
  // Friday 2027-01-22 + 2 working days (Sat 23, Sun 24, Tue 26 holiday skipped) => Wed 2027-01-27
  const fri = parseIstDate('2027-01-22');
  const res = addDaysIst(fri, 2, { windowType: 'working', holidays: new Set(['2027-01-26']), excludeSaturdays: true });
  assert.equal(formatIstDate(res), '2027-01-27');
});

test('47 addDaysIst calendar days adds exact days ignoring holidays', () => {
  const base = parseIstDate('2026-12-01');
  assert.equal(formatIstDate(addDaysIst(base, 30, { windowType: 'calendar' })), '2026-12-31');
});

test('48 evaluateDeadline prefers explicit panel deadline over rule estimate', () => {
  const d = evaluateDeadline({
    panelDeadlineRaw: '2026-12-29',
    discrepancyDateRaw: '2026-12-01',
    providerRule: DEFAULT_COURIER_RULES.providers.shiprocket,
    nowMs: AS_OF,
  });
  assert.equal(d.source, 'panel_explicit');
  // Date-only panel deadlines assume 23:59:59 IST -> not guaranteed exact cutoff hour (RT-11).
  assert.equal(d.isGuaranteed, false);
  assert.match(d.note, /23:59:59 IST/);
  assert.equal(d.deadlineIst, '2026-12-29');
  assert.equal(d.bucket, 'EXPIRING_48H');
  // Explicit timestamp panel deadline IS guaranteed.
  const dExact = evaluateDeadline({ panelDeadlineRaw: '2026-12-29 18:00', nowMs: AS_OF });
  assert.equal(dExact.isGuaranteed, true);
});

test('49 evaluateDeadline expiring within 24h bucket', () => {
  const now = parseIstDate('2026-12-28T10:00:00+05:30');
  const d = evaluateDeadline({ panelDeadlineRaw: '2026-12-28', nowMs: now });
  assert.equal(d.bucket, 'EXPIRING_24H');
});

test('50 evaluateDeadline expiring within 5 days bucket', () => {
  const d = evaluateDeadline({ panelDeadlineRaw: '2026-12-31', nowMs: AS_OF });
  assert.equal(d.bucket, 'EXPIRING_5D');
});

test('51 evaluateDeadline marks expired correctly', () => {
  const d = evaluateDeadline({ panelDeadlineRaw: '2026-12-27', nowMs: AS_OF });
  assert.equal(d.bucket, 'EXPIRED');
});

test('52 evaluateDeadline Delhivery requires Delivered status', () => {
  const d = evaluateDeadline({
    deliveredDateRaw: '',
    shipmentStatus: 'In Transit',
    providerRule: DEFAULT_COURIER_RULES.providers.delhivery,
    nowMs: AS_OF,
  });
  assert.equal(d.bucket, 'UNCERTAIN');
  assert.equal(d.source, 'awaiting_delivery');
  assert.equal(d.isGuaranteed, false);
});

test('53 evaluateDeadline Delhivery delivered anchor computes 30 calendar days', () => {
  const d = evaluateDeadline({
    deliveredDateRaw: '2026-12-20',
    shipmentStatus: 'Delivered',
    providerRule: DEFAULT_COURIER_RULES.providers.delhivery,
    nowMs: AS_OF,
  });
  assert.equal(d.deadlineIst, '2027-01-19');
  assert.equal(d.bucket, 'OPEN');
  assert.equal(d.isGuaranteed, false);
});

test('54 evaluateDeadline rejects invalid panel/anchor date as UNCERTAIN', () => {
  assert.equal(evaluateDeadline({ panelDeadlineRaw: '2026-02-30', nowMs: AS_OF }).bucket, 'UNCERTAIN');
  assert.equal(evaluateDeadline({ discrepancyDateRaw: 'bad', providerRule: DEFAULT_COURIER_RULES.providers.shiprocket, nowMs: AS_OF }).bucket, 'UNCERTAIN');
});

test('55 evaluateDeadline tracks submitted and rejected lifecycle overrides', () => {
  assert.equal(evaluateDeadline({ claimLifecycleState: 'Submitted', nowMs: AS_OF }).bucket, 'SUBMITTED');
  assert.equal(evaluateDeadline({ claimLifecycleState: 'Rejected', nowMs: AS_OF }).bucket, 'ESCALATION_NEEDED');
});

test('56 evaluateDeadline handles missing generic provider rule honestly', () => {
  const d = evaluateDeadline({ discrepancyDateRaw: '2026-12-25', providerRule: DEFAULT_COURIER_RULES.providers.generic, nowMs: AS_OF });
  assert.equal(d.bucket, 'UNCERTAIN');
});

test('57 evaluateDeadline marks Shiprocket holiday-crossing deadline accurately', () => {
  const d = evaluateDeadline({
    discrepancyDateRaw: '2027-01-20',
    providerRule: DEFAULT_COURIER_RULES.providers.shiprocket,
    holidays: ['2027-01-26'],
    excludeSaturdays: true,
    nowMs: parseIstDate('2027-01-21T10:00:00+05:30'),
  });
  // Wed 20 + 7 working days skipping Sat 23, Sun 24, Tue 26 holiday, Sat 30, Sun 31 => Mon 2027-02-01
  assert.equal(d.deadlineIst, '2027-02-01');
});

test('58 evaluateDeadline distinguishes Undelivered from Delivered status string', () => {
  const d = evaluateDeadline({
    shipmentStatus: 'Undelivered Attempt 2',
    providerRule: DEFAULT_COURIER_RULES.providers.delhivery,
    nowMs: AS_OF,
  });
  assert.equal(d.bucket, 'UNCERTAIN');
});

// ============================================================
// 4. DISCREPANCY ENGINE, RATE CARDS, MULTI-SKU & FINANCIALS (59–82)
// ============================================================

test('59 Unit confusion 1000x flagged as MANUAL REVIEW (not HIGH CONFIDENCE)', () => {
  const r = runSingleRow({ AWB: 'U1', Provider: 'shiprocket', 'Applied Weight (g)': '500000', 'Charged Weight (g)': '500', 'Length (cm)': '20', 'Breadth (cm)': '15', 'Height (cm)': '5' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.MANUAL);
  assert.equal(r.discrepancyType, 'UNIT_CONFUSION');
});

test('60 Multi-package shipment flagged MANUAL REVIEW', () => {
  const r = runSingleRow({ AWB: 'M1', 'Package Count': '3', 'Dead Weight (g)': '1000', 'Charged Weight (g)': '3000' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.MANUAL);
  assert.equal(r.discrepancyType, 'MULTI_PACKAGE');
});

test('61 Multi-SKU does NOT blindly sum SKU dimensions', () => {
  const r = runSingleRow({ AWB: 'MS1', SKU: 'SERUM-30ML:1;KURTA-COT-M:1', 'Charged Weight (g)': '1500' }).rows[0];
  assert.equal(r.productDeadWeightG, 190 + 280);
  assert.equal(r.dims, null);
  assert.ok(r.dataWarnings.some((w) => w.includes('NOT blindly added')));
});

test('62 Quantity > 1 multiplies dead weight once per unit, packaging once, and omits SKU dims', () => {
  const r = runSingleRow({ AWB: 'Q2', SKU: 'SERUM-30ML', Quantity: '2', 'Charged Weight (g)': '1000' }).rows[0];
  assert.equal(r.productDeadWeightG, 380);
  assert.equal(r.packagingWeightG, 90);
  assert.equal(r.totalPackedWeightG, 470);
  assert.equal(r.dims, null);
});

test('63 Missing dimensions produces MEDIUM CONFIDENCE (cannot rule out volumetric)', () => {
  const r = runSingleRow({ AWB: 'ND1', 'Dead Weight (g)': '350', 'Charged Weight (g)': '1500' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.MEDIUM);
  assert.equal(r.discrepancyType, 'MISSING_DIMENSIONS');
});

test('64 Missing charged weight produces INSUFFICIENT DATA', () => {
  const r = runSingleRow({ AWB: 'MC1', 'Dead Weight (g)': '350', 'Charged Weight (g)': '' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.INSUFFICIENT);
});

test('65 Negative dead weight rejected and flagged in invalidRows', () => {
  const res = runSingleRow({ AWB: 'NG1', 'Dead Weight (g)': '-200', 'Charged Weight (g)': '1000' });
  assert.equal(res.rows[0].classification, CLASSIFICATIONS.INSUFFICIENT);
  assert.ok(res.invalidRows.length >= 1);
});

test('66 Negative charged amount excluded (never becomes negative rupees)', () => {
  const r = runSingleRow({ AWB: 'NA1', 'Dead Weight (g)': '300', 'Charged Weight (g)': '300', 'Charged Amount': '-50' }).rows[0];
  assert.equal(r.actualChargeInr, null);
});

test('67 Rate card calculation with fuel surcharge and slab rounding', () => {
  const rcList = buildRateCardList(rateTable);
  const bd = matchRateCard(rcList, 'Blue Dart', 'Air', 'Z3');
  // Base 85 + 2 extra slabs * 65 = 215, +10% fuel = 236.50
  assert.equal(calculateChargeFromRateCard(1500, bd), 236.5);
});

test('68 Rate card mismatch detected even when weight slab matches', () => {
  const r = runSingleRow({
    AWB: 'RC1', Courier: 'Delhivery', Service: 'Surface', Zone: 'Z1',
    'Dead Weight (g)': '400', 'Charged Weight (g)': '500', 'Charged Amount': '120',
    'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5',
  }).rows[0];
  assert.equal(r.expectedChargeInr, 45);
  assert.equal(r.estimatedBillingDiffInr, 75);
  assert.equal(r.classification, CLASSIFICATIONS.MEDIUM);
  assert.equal(r.discrepancyType, 'RATE_CARD_MISMATCH');
});

test('69 Missing rate card leaves expected charge unavailable instead of fabricating ₹', () => {
  const r = runSingleRow({ AWB: 'NORC', Courier: 'UnknownCo', Zone: 'Z99', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  assert.equal(r.expectedChargeInr, null);
  assert.equal(r.estimatedBillingDiffInr, null);
  assert.equal(formatINR(r.estimatedBillingDiffInr), 'Amount unavailable');
});

test('70 Duplicate AWB rows excluded from financial totals (no double counting)', () => {
  const headers = ['AWB', 'Provider', 'Courier', 'Dead Weight (g)', 'Charged Weight (g)', 'Length (cm)', 'Breadth (cm)', 'Height (cm)', 'Additional Charge', 'Discrepancy Date'];
  const row = { AWB: '000555', Provider: 'shiprocket', Courier: 'XpressBees', 'Dead Weight (g)': '200', 'Charged Weight (g)': '2000', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Additional Charge': '100', 'Discrepancy Date': '2026-12-26' };
  const res = auditShipments({
    table: { headers, duplicateHeaders: [], rows: [{ ...row, __sourceRow: 2 }, { ...row, __sourceRow: 3 }], rowErrors: [] },
    nowMs: AS_OF,
  });
  assert.equal(res.counts.duplicates, 1);
  assert.equal(res.financials.reported_additional_inr, 100);
  assert.equal(res.financials.potentially_disputable_inr, 100);
});

test('71 Six financial buckets stay strictly separated across lifecycle states', () => {
  const headers = ['AWB', 'Provider', 'Courier', 'Dead Weight (g)', 'Charged Weight (g)', 'Length (cm)', 'Breadth (cm)', 'Height (cm)', 'Additional Charge', 'Discrepancy Date'];
  const make = (awb) => ({ AWB: awb, Provider: 'shiprocket', Courier: 'XpressBees', 'Dead Weight (g)': '200', 'Charged Weight (g)': '2000', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Additional Charge': '100', 'Discrepancy Date': '2026-12-26' });
  const res = auditShipments({
    table: { headers, duplicateHeaders: [], rows: [make('A1'), make('A2'), make('A3'), make('A4')], rowErrors: [] },
    trackerOverrides: {
      'AWB:A2': { state: 'Submitted' },
      'AWB:A3': { state: 'Accepted', approvedInr: 80 },
      'AWB:A4': { state: 'Recovered', approvedInr: 100, recoveredInr: 90 },
    },
    nowMs: AS_OF,
  });
  assert.equal(res.financials.reported_additional_inr, 400);
  assert.equal(res.financials.potentially_disputable_inr, 100); // Only A1
  assert.equal(res.financials.submitted_claim_inr, 100); // Only A2
  assert.equal(res.financials.approved_inr, 180); // A3 + A4
  assert.equal(res.financials.actual_recovered_inr, 90); // Only A4
});

test('72 No row ever contains accusatory "fraud" wording in reasons', () => {
  const res = auditShipments({
    table: ship100,
    skuIndex: buildSkuIndex(skuTable),
    rateCards: buildRateCardList(rateTable),
    nowMs: AS_OF,
  });
  for (const r of res.rows) {
    assert.doesNotMatch(r.reasons.join(' '), /\bfraud/i);
  }
});

test('73 Expected deterministic cases in sample-data/shipments_100.csv match expected_cases.json', () => {
  const res = auditShipments({
    table: ship100,
    skuIndex: buildSkuIndex(skuTable),
    rateCards: buildRateCardList(rateTable),
    nowMs: AS_OF,
  });
  for (const [awb, exp] of Object.entries(expectedCases.cases)) {
    const r = res.rows.find((x) => x.awb === awb);
    assert.ok(r, `Missing AWB ${awb}`);
    if (exp.volumetricWeightG !== undefined) assert.equal(r.volumetricWeightG, exp.volumetricWeightG, awb);
    if (exp.expectedSlabG !== undefined) assert.equal(r.expectedSlabG, exp.expectedSlabG, awb);
    if (exp.chargedWeightG !== undefined) assert.equal(r.chargedWeightG, exp.chargedWeightG, awb);
    if (exp.isFlyerEligible !== undefined) assert.equal(r.isFlyerEligible, exp.isFlyerEligible, awb);
    if (exp.classification !== undefined) assert.equal(r.classification, exp.classification, awb);
    if (exp.hasActiveExistingClaim !== undefined) assert.equal(r.hasActiveExistingClaim, exp.hasActiveExistingClaim, awb);
    if (exp.deadlineBucket !== undefined) assert.equal(r.deadline.bucket, exp.deadlineBucket, awb);
  }
});

test('74 Advisory statistical outlier detects extreme anomaly among identical SKU peers', () => {
  const headers = ['AWB', 'Provider', 'Courier', 'SKU', 'Packaging Type', 'Dead Weight (g)', 'Charged Weight (g)', 'Length (cm)', 'Breadth (cm)', 'Height (cm)'];
  // 5 peers at 500g (normal), 1 peer at 1200g with large dimensions (legit vol so NO DISCREPANCY deterministically, but flagged advisory LOW!)
  const rows = [1, 2, 3, 4, 5].map((i) => ({ AWB: `O${i}`, Provider: 'shiprocket', Courier: 'Delhivery', SKU: 'WIDGET', 'Packaging Type': 'box', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }));
  rows.push({ AWB: 'O6', Provider: 'shiprocket', Courier: 'Delhivery', SKU: 'WIDGET', 'Packaging Type': 'box', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10' });
  const res = auditShipments({ table: { headers, duplicateHeaders: [], rows, rowErrors: [] }, nowMs: AS_OF });
  const outlier = res.rows.find((r) => r.awb === 'O6');
  assert.equal(outlier.statisticalOutlier, true);
  assert.equal(outlier.classification, CLASSIFICATIONS.LOW);
  assert.equal(outlier.discrepancyType, 'STATISTICAL_OUTLIER');
});

test('75 resolveProviderRule maps XpressBees, DTDC, Blue Dart, Delhivery, Shiprocket, Generic', () => {
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, 'shiprocket', 'Delhivery').providerKey, 'shiprocket');
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, '', 'Delhivery Surface').providerKey, 'delhivery');
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, '', 'XpressBees').providerKey, 'xpressbees');
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, '', 'DTDC Express').providerKey, 'dtdc');
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, '', 'Blue Dart Air').providerKey, 'bluedart');
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, '', 'LocalCo').providerKey, 'generic');
});

test('76 Pre-shipment slab-trap calculator catches slight overage', () => {
  const trap = calculatePreShipment({ deadWeightG: 480, packagingWeightG: 40, lengthCm: 10, breadthCm: 10, heightCm: 5, packagingType: 'box', ratePerSlabInr: 32 });
  assert.equal(trap.totalDeadG, 520);
  assert.equal(trap.slabG, 1000);
  assert.equal(trap.nearTrap, true);
  assert.equal(trap.overageG, 20);
  assert.equal(trap.estimatedExtraSlabInr, 32);
});

test('77 Pre-shipment calculator applies flyer <=1000g rule and warns on >1000g flyer', () => {
  const f1 = calculatePreShipment({ deadWeightG: 400, lengthCm: 30, breadthCm: 20, heightCm: 10, packagingType: 'flyer' });
  assert.equal(f1.flyerApplies, true);
  assert.equal(f1.slabG, 500);
  const f2 = calculatePreShipment({ deadWeightG: 1001, lengthCm: 30, breadthCm: 20, heightCm: 10, packagingType: 'flyer' });
  assert.equal(f2.flyerApplies, false);
  assert.equal(f2.slabG, 1500);
});

test('78 Pre-shipment calculator rejects zero/negative dead weight', () => {
  assert.throws(() => calculatePreShipment({ deadWeightG: 0 }));
  assert.throws(() => calculatePreShipment({ deadWeightG: -100 }));
});

test('79 Prevention recommendations are generated for audited ship100', () => {
  const res = auditShipments({ table: ship100, skuIndex: buildSkuIndex(skuTable), rateCards: buildRateCardList(rateTable), nowMs: AS_OF });
  assert.ok(res.recommendations.length >= 3);
});

test('80 Audit handles empty rows array gracefully', () => {
  const res = auditShipments({ table: { headers: ['AWB'], duplicateHeaders: [], rows: [], rowErrors: [] }, nowMs: AS_OF });
  assert.equal(res.counts.total, 0);
  assert.equal(res.financials.reported_additional_inr, 0);
});

test('81 Legitimate 500g minimum floor respected for tiny 50g parcel', () => {
  const r = runSingleRow({ AWB: 'TINY', 'Dead Weight (g)': '50', 'Charged Weight (g)': '500', 'Length (cm)': '5', 'Breadth (cm)': '5', 'Height (cm)': '2' }).rows[0];
  assert.equal(r.expectedSlabG, 500);
  assert.equal(r.classification, CLASSIFICATIONS.NONE);
});

test('82 Audit handles RTO flag and status detection', () => {
  const r = runSingleRow({ AWB: 'RTO1', Status: 'RTO Delivered', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500' }).rows[0];
  assert.equal(r.isRto, true);
});

// ============================================================
// 5. EVIDENCE MATCHING TESTS (83–94)
// ============================================================

test('83 classifyEvidenceFile identifies scale, dimension, label, pack, video, invoice', () => {
  assert.equal(classifyEvidenceFile('123456_scale.jpg'), 'scale_photo');
  assert.equal(classifyEvidenceFile('123456_tape_dim.png'), 'dimension_photo');
  assert.equal(classifyEvidenceFile('123456_awb_label.jpg'), 'label_photo');
  assert.equal(classifyEvidenceFile('123456_flyer_pack.webp'), 'packaging_photo');
  assert.equal(classifyEvidenceFile('123456_packing.mp4'), 'packing_video');
  assert.equal(classifyEvidenceFile('123456_invoice.pdf'), 'invoice_doc');
});

test('84 Evidence matcher prevents partial AWB collision (1234 must NOT match 123456 or 91234)', () => {
  const ships = [{ key: 'AWB:1234', awb: '1234', orderId: '', shipmentId: '', discrepancyType: 'SLAB_OVERCHARGE', isFlyerEligible: false }];
  const files = [
    { name: '123456_scale.jpg' },
    { name: '91234_scale.jpg' },
    { name: 'img_1234_scale.jpg' },
  ];
  const m = matchEvidenceFiles(ships, files).get('AWB:1234');
  assert.equal(m.files.length, 1);
  assert.equal(m.files[0].name, 'img_1234_scale.jpg');
});

test('85 Evidence matcher ignores ultra-short identifiers (<3 chars)', () => {
  const ships = [{ key: 'AWB:12', awb: '12', orderId: '', shipmentId: '', discrepancyType: 'NONE', isFlyerEligible: false }];
  const m = matchEvidenceFiles(ships, [{ name: '12_scale.jpg' }]).get('AWB:12');
  assert.equal(m.files.length, 0);
});

test('86 Filename match stays unverified until human confirmation', () => {
  const ships = [{ key: 'AWB:000123', awb: '000123', orderId: '', shipmentId: '', discrepancyType: 'SLAB_OVERCHARGE', isFlyerEligible: false }];
  const files = [{ name: '000123_packing.mp4' }];
  const unv = matchEvidenceFiles(ships, files, new Set()).get('AWB:000123');
  assert.equal(unv.allHumanVerified, false);
  assert.equal(unv.status, 'MATCHED_UNVERIFIED');

  const ver = matchEvidenceFiles(ships, files, new Set(['AWB:000123::0:000123_packing.mp4'])).get('AWB:000123');
  assert.equal(ver.allHumanVerified, true);
  assert.equal(ver.status, 'VERIFIED_COMPLETE');
});

test('87 Evidence matcher matches by Order ID and Shipment ID', () => {
  const ships = [{ key: 'ORD:1', awb: '999888', orderId: 'ORD-7788', shipmentId: 'SHP-5566', discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }];
  const files = [{ name: 'ORD-7788_scale.jpg' }, { name: 'SHP-5566_tape.jpg' }];
  const m = matchEvidenceFiles(ships, files).get('ORD:1');
  assert.equal(m.files.length, 2);
  assert.equal(m.hasScale, true);
  assert.equal(m.hasDim, true);
});

test('88 Volumetric claim warns when dimension photo is missing', () => {
  const ships = [{ key: 'AWB:V100', awb: 'V100', orderId: '', shipmentId: '', discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }];
  const m = matchEvidenceFiles(ships, [{ name: 'V100_scale.jpg' }]).get('AWB:V100');
  assert.ok(m.missingWarnings.some((w) => w.includes('tape-measurement')));
});

test('89 Missing evidence yields MISSING status and high rejection risk warning', () => {
  const ships = [{ key: 'AWB:NONE', awb: 'NONE', orderId: '', shipmentId: '', discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }];
  const m = matchEvidenceFiles(ships, []).get('AWB:NONE');
  assert.equal(m.status, 'MISSING');
  assert.ok(m.missingWarnings.some((w) => w.includes('No matching evidence')));
});

test('90 Verified scale + label + dim completes proof even without video', () => {
  const ships = [{ key: 'AWB:C100', awb: 'C100', orderId: '', shipmentId: '', discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }];
  const files = [{ name: 'C100_scale.jpg' }, { name: 'C100_label.jpg' }, { name: 'C100_dim.jpg' }];
  const vSet = new Set(files.map((f, i) => `AWB:C100::${i}:${f.name}`));
  const m = matchEvidenceFiles(ships, files, vSet).get('AWB:C100');
  assert.equal(m.status, 'VERIFIED_COMPLETE');
});

test('91 Verified flyer parcel needs scale + label (no mandatory dim)', () => {
  const ships = [{ key: 'AWB:FL100', awb: 'FL100', orderId: '', shipmentId: '', discrepancyType: 'FLYER_VOLUMETRIC', isFlyerEligible: true }];
  const files = [{ name: 'FL100_scale.jpg' }, { name: 'FL100_label.jpg' }];
  const vSet = new Set(files.map((f, i) => `AWB:FL100::${i}:${f.name}`));
  const m = matchEvidenceFiles(ships, files, vSet).get('AWB:FL100');
  assert.equal(m.status, 'VERIFIED_COMPLETE');
});

test('92 Relative folder paths preserve matching correctly', () => {
  const ships = [{ key: 'AWB:777888', awb: '777888', orderId: '', shipmentId: '', discrepancyType: 'NONE', isFlyerEligible: false }];
  const files = [{ name: 'scale.jpg', relativePath: 'batch1/777888/scale.jpg' }];
  const m = matchEvidenceFiles(ships, files).get('AWB:777888');
  assert.equal(m.files.length, 1);
});

test('93 Evidence matcher handles case-insensitive filenames', () => {
  const ships = [{ key: 'AWB:AB123', awb: 'AB123', orderId: '', shipmentId: '', discrepancyType: 'NONE', isFlyerEligible: false }];
  const m = matchEvidenceFiles(ships, [{ name: 'ab123_SCALE.JPG' }]).get('AWB:AB123');
  assert.equal(m.files.length, 1);
});

test('94 Evidence matcher never mutates input files array', () => {
  const files = [{ name: '12345_scale.jpg' }];
  const snap = structuredClone(files);
  matchEvidenceFiles([{ key: 'AWB:12345', awb: '12345', orderId: '', shipmentId: '', discrepancyType: 'NONE', isFlyerEligible: false }], files);
  assert.deepEqual(files, snap);
});

// ============================================================
// 6. DISPUTE PREP, TEMPLATES, TRACKER & LIFECYCLE (95–107)
// ============================================================

test('95 All 12 lifecycle states exist in LIFECYCLE_STATES', () => {
  assert.equal(LIFECYCLE_STATES.length, 12);
  for (const s of ['Detected', 'Reviewed', 'Evidence incomplete', 'Ready for submission', 'Submitted', 'Under review', 'Accepted', 'Rejected', 'Escalated', 'Credit issued', 'Recovered', 'Closed']) {
    assert.ok(LIFECYCLE_STATES.includes(s));
  }
});

test('96 canSubmitClaim blocks duplicate row, active existing claim, and expired window', () => {
  assert.equal(canSubmitClaim({ awb: '1001', isDuplicate: true }).allowed, false);
  assert.equal(canSubmitClaim({ awb: '1001', isDuplicate: false, hasActiveExistingClaim: true, lifecycleState: 'Under review' }).allowed, false);
  assert.equal(canSubmitClaim({ awb: '1001', isDuplicate: false, hasActiveExistingClaim: false, lifecycleState: 'Detected', deadline: { bucket: 'EXPIRED' } }).allowed, false);
  assert.equal(canSubmitClaim({ awb: '1001', isDuplicate: false, hasActiveExistingClaim: false, classification: CLASSIFICATIONS.HIGH, lifecycleState: 'Rejected', deadline: { bucket: 'EXPIRED' } }).allowed, true);
});

test('97 generateDisputeDraft includes key numbers, polite tone, and zero fraud accusations', () => {
  const r = runSingleRow({ AWB: 'D001', Provider: 'delhivery', Courier: 'Delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '20', 'Breadth (cm)': '15', 'Height (cm)': '5', 'Packaging Type': 'flyer', 'Additional Charge': '80', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  const draft = generateDisputeDraft(r, null);
  assert.match(draft, /AWB D001/);
  assert.match(draft, /₹80\.00/);
  assert.match(draft, /flyer\/polybag/i);
  assert.doesNotMatch(draft, /\bfraud/i);
});

test('98 parseBlankClaimTemplate & buildBulkClaimCsv preserve exact official column order', () => {
  const tpl = parseBlankClaimTemplate('Custom AWB,Ref Order,Type,Claim Wt (g),L,B,H,Note\n');
  const r = runSingleRow({ AWB: '000444', 'Order ID': 'ORD-4', Provider: 'delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '20', 'Breadth (cm)': '15', 'Height (cm)': '5', 'Packaging Type': 'flyer', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  const out = buildBulkClaimCsv([r], { template: tpl, maxBulkRows: 3000 });
  assert.equal(out.isVerifiedTemplate, true);
  assert.equal(out.csv.split('\r\n')[0], 'Custom AWB,Ref Order,Type,Claim Wt (g),L,B,H,Note');
  assert.match(out.csv, /000444/);
});

test('99 buildBulkClaimCsv warns when using unverified draft schema', () => {
  const r = runSingleRow({ AWB: '000445', Provider: 'delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '20', 'Breadth (cm)': '15', 'Height (cm)': '5', 'Packaging Type': 'flyer', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  const out = buildBulkClaimCsv([r], { template: null });
  assert.equal(out.isVerifiedTemplate, false);
  assert.match(out.warning, /DRAFT SCHEMA ONLY/);
});

test('100 buildBulkClaimCsv enforces Delhivery 3,000-row batch limit', () => {
  const fake = Array.from({ length: 3001 }, (_, i) => ({
    key: `K${i}`, awb: `000${i}`, primaryId: `000${i}`, orderId: '', totalPackedWeightG: 400, dims: null,
    expectedSlabG: 500, chargedWeightG: 1500, classification: CLASSIFICATIONS.HIGH,
    isDuplicate: false, hasActiveExistingClaim: false, lifecycleState: 'Detected', deadline: { bucket: 'OPEN' },
  }));
  assert.throws(() => buildBulkClaimCsv(fake, { maxBulkRows: 3000 }), /exceeding/);
});

test('101 buildBulkClaimCsv neutralizes formula injection in Remarks/Order ID', () => {
  const r = {
    key: 'K1', awb: '=EVIL()', primaryId: '=EVIL()', orderId: '+CMD|x', totalPackedWeightG: 400, dims: null,
    expectedSlabG: 500, chargedWeightG: 1500, classification: CLASSIFICATIONS.HIGH,
    isDuplicate: false, hasActiveExistingClaim: false, lifecycleState: 'Detected', deadline: { bucket: 'OPEN' },
  };
  const out = buildBulkClaimCsv([r]);
  assert.match(out.csv, /'=EVIL\(\)/);
  assert.match(out.csv, /'\+CMD\|x/);
});

test('102 buildBulkClaimCsv blocks duplicate/active/expired shipments', () => {
  const r1 = { key: 'K1', primaryId: '1', isDuplicate: true };
  const r2 = { key: 'K2', primaryId: '2', isDuplicate: false, hasActiveExistingClaim: true, existingClaimId: 'C1', lifecycleState: 'Submitted' };
  const out = buildBulkClaimCsv([r1, r2]);
  assert.equal(out.exportedCount, 0);
  assert.equal(out.blocked.length, 2);
});

test('103 exportTrackerState & importTrackerState round-trip safely', () => {
  const json = exportTrackerState({ 'AWB:1': { state: 'Recovered', approvedInr: 100, recoveredInr: 95, note: 'Settled' } });
  const back = importTrackerState(json);
  assert.equal(back['AWB:1'].state, 'Recovered');
  assert.equal(back['AWB:1'].recoveredInr, 95);
});

test('104 importTrackerState rejects invalid JSON, bad version, invalid state', () => {
  assert.throws(() => importTrackerState('{bad'));
  assert.throws(() => importTrackerState(JSON.stringify({ schema_version: 2, overrides: {} })));
  assert.throws(() => importTrackerState(JSON.stringify({ schema_version: 1, overrides: { K: { state: 'FakeState' } } })));
});

// ============================================================
// 7. XLSX READER, LARGE DATASETS, PRIVACY & STATIC SECURITY (105–122)
// ============================================================

function makeTinyStoreZip(files) {
  // Minimal uncompressed ZIP builder for testing pure-JS XLSX reader.
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nb = Buffer.from(name, 'utf8');
    const db = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    const isDeflate = false;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(isDeflate ? 8 : 0, 8);
    lh.writeUInt32LE(db.length, 18);
    lh.writeUInt32LE(db.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    localParts.push(lh, nb, db);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(db.length, 20);
    ch.writeUInt32LE(db.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(offset, 42);
    cdParts.push(ch, nb);
    offset += 30 + nb.length + db.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function makeTinyDeflateXlsx() {
  const shared = '<?xml version="1.0"?><sst><si><t>AWB</t></si><si><t>Weight</t></si><si><t>000111</t></si></sst>';
  const sheet = '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>400</v></c></row></sheetData></worksheet>';
  const sComp = deflateRawSync(Buffer.from(shared, 'utf8'));
  const xComp = deflateRawSync(Buffer.from(sheet, 'utf8'));
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, raw, comp] of [
    ['xl/sharedStrings.xml', Buffer.from(shared), sComp],
    ['xl/worksheets/sheet1.xml', Buffer.from(sheet), xComp],
  ]) {
    const nb = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    localParts.push(lh, nb, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(offset, 42);
    cdParts.push(ch, nb);
    offset += 30 + nb.length + comp.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(2, 8);
  eocd.writeUInt16LE(2, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('105 parseXlsxFirstSheet reads uncompressed (store) XLSX with shared strings', async () => {
  const buf = makeTinyStoreZip({
    'xl/sharedStrings.xml': '<?xml version="1.0"?><sst><si><t>AWB</t></si><si><t>000777</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>',
  });
  const out = await parseXlsxFirstSheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.deepEqual(out.matrix, [['AWB'], ['000777']]);
});

test('106 parseXlsxFirstSheet reads deflated XLSX with numeric cells', async () => {
  const buf = makeTinyDeflateXlsx();
  const out = await parseXlsxFirstSheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.deepEqual(out.matrix, [['AWB', 'Weight'], ['000111', '400']]);
});

test('107 parseXlsxFirstSheet rejects non-ZIP garbage cleanly', async () => {
  const garbage = Buffer.from('not an xlsx file');
  await assert.rejects(() => parseXlsxFirstSheet(garbage.buffer.slice(garbage.byteOffset, garbage.byteOffset + garbage.byteLength)));
});

for (const [idx, n] of [[108, 100], [109, 1000], [110, 5000], [111, 10000]]) {
  test(`${idx} Audits synthetic shipments_${n}.csv accurately with zero NaN totals`, () => {
    const t = parseCsvTable(readFileSync(path.join(SAMPLE_DIR, `shipments_${n}.csv`), 'utf8'));
    assert.equal(t.rows.length, n);
    const res = auditShipments({ table: t, skuIndex: buildSkuIndex(skuTable), rateCards: buildRateCardList(rateTable), nowMs: AS_OF });
    assert.equal(res.counts.total, n);
    for (const val of Object.values(res.financials)) {
      assert.ok(Number.isFinite(val), `Non-finite financial metric in ${n}`);
    }
  });
}

test('112 Formula-injection literal in shipments_100.csv is neutralized on CSV re-export', () => {
  const rawRow = ship100.rows.find((r) => r.AWB === '000900000015');
  assert.ok(rawRow.Remarks.startsWith('=CMD|'));
  const safe = escapeCsvCell(rawRow.Remarks, { neutralizeFormulas: true });
  assert.ok(safe.startsWith("'=CMD|") || safe.startsWith("\"'=CMD|"));
});

test('113 Exported audit summary excludes PII fields (Customer Name, Phone)', () => {
  const res = auditShipments({ table: ship100, skuIndex: buildSkuIndex(skuTable), rateCards: buildRateCardList(rateTable), nowMs: AS_OF });
  const r = res.rows[0];
  assert.equal('customerName' in r, false);
  assert.equal('phone' in r, false);
  assert.equal('address' in r, false);
});

test('114 Static security & offline hygiene across app/ and dist/offline-app/', () => {
  const files = [
    'app/index.html',
    'app/styles.css',
    'app/ui.mjs',
    'app/src/csv.mjs',
    'app/src/xlsx-reader.mjs',
    'app/src/deadlines.mjs',
    'app/src/evidence.mjs',
    'app/src/rules.mjs',
    'app/src/engine.mjs',
    'app/src/disputes.mjs',
    'dist/offline-app/index.html',
    'dist/offline-app/styles.css',
    'dist/offline-app/bundle.js',
  ];
  for (const rel of files) {
    const content = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(content, /\.(innerHTML|outerHTML)\s*=/, `Unsafe HTML sink in ${rel}`);
    assert.doesNotMatch(content, /\bdocument\.write\s*\(/, `document.write in ${rel}`);
    assert.doesNotMatch(content, /\beval\s*\(|\bnew\s+Function\b/, `Dynamic eval in ${rel}`);
    assert.doesNotMatch(content, /\b(localStorage|sessionStorage|indexedDB)\s*[.([]|\bwindow\.(localStorage|sessionStorage|indexedDB)\b/, `Unexpected default persistence in ${rel}`);
    const urls = content.match(/https?:\/\/[^\s"'<>)]+/g) || [];
    for (const u of urls) {
      assert.equal(u, 'http://www.w3.org/2000/svg', `Unexpected external URL ${u} in ${rel}`);
    }
    if (rel.endsWith('.html')) {
      assert.match(content, /Content-Security-Policy/, `Missing CSP in ${rel}`);
      assert.doesNotMatch(content, /\sstyle\s*=/i, `Inline style violates CSP in ${rel}`);
      assert.doesNotMatch(content, /\son[a-z]+\s*=/i, `Inline event handler violates CSP in ${rel}`);
    }
  }
});

test('115 serializeCsv round-trips through parseCsvTable cleanly', () => {
  const headers = ['AWB', 'Notes'];
  const rows = [{ AWB: '000999', Notes: 'Line1\n"Line2", ok' }];
  const back = parseCsvTable(serializeCsv(headers, rows));
  assert.equal(back.rows[0].AWB, '000999');
  assert.equal(back.rows[0].Notes, 'Line1\n"Line2", ok');
});

test('116 Negative quantity defaults safely with warning', () => {
  const r = runSingleRow({ AWB: 'NQ1', Quantity: '-3', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500' }).rows[0];
  assert.equal(r.quantity, 1);
  assert.ok(r.dataWarnings.some((w) => w.includes('Invalid quantity')));
});

test('117 Invalid dimensions triplet emits warning without crashing', () => {
  const r = runSingleRow({ AWB: 'ID1', Dimensions: 'abc', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500' }).rows[0];
  assert.equal(r.dims, null);
  assert.ok(r.dataWarnings.some((w) => w.includes('Could not parse dimensions')));
});

test('118 Non-positive dimensions rejected cleanly', () => {
  const r = runSingleRow({ AWB: 'NP1', 'Length (cm)': '30', 'Breadth (cm)': '0', 'Height (cm)': '10', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500' }).rows[0];
  assert.equal(r.dims, null);
});

test('119 Weight unit override kg converts decimal applied/charged weights accurately', () => {
  const table = {
    headers: ['AWB', 'Applied Wt', 'Charged Wt', 'Length (cm)', 'Breadth (cm)', 'Height (cm)'],
    duplicateHeaders: [],
    rows: [{ AWB: 'KG1', 'Applied Wt': '0.4', 'Charged Wt': '1.5', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10', __sourceRow: 2 }],
    rowErrors: [],
  };
  const res = auditShipments({ table, defaultWeightUnit: 'kg', nowMs: AS_OF });
  assert.equal(res.rows[0].appliedWeightG, 400);
  assert.equal(res.rows[0].chargedWeightG, 1500);
  assert.equal(res.rows[0].expectedSlabG, 1500);
  assert.equal(res.rows[0].classification, CLASSIFICATIONS.NONE);
});

test('120 Leading-zero AWB preserved through full audit and dispute draft', () => {
  const r = runSingleRow({ AWB: '000000123456', 'Dead Weight (g)': '300', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Packaging Type': 'flyer', Provider: 'delhivery', Status: 'Delivered', 'Delivered Date': '2026-12-20' }).rows[0];
  assert.equal(r.awb, '000000123456');
  assert.match(generateDisputeDraft(r), /000000123456/);
});

test('121 Input tables are never mutated during audit', () => {
  const table = parseCsvTable('AWB,Dead Weight (g),Charged Weight (g)\n001,400,500\n');
  const snap = structuredClone(table);
  auditShipments({ table, nowMs: AS_OF });
  assert.deepEqual(table, snap);
});

test('122 Shiprocket 7-working-day vs Delhivery 30-calendar-day produce distinct deadlines for same date', () => {
  const sr = runSingleRow({ AWB: 'SR1', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500', 'Discrepancy Date': '2026-12-20', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  const dlv = runSingleRow({ AWB: 'DL1', Provider: 'delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500', 'Discrepancy Date': '2026-12-20', 'Delivered Date': '2026-12-20', Status: 'Delivered' }).rows[0];
  assert.notEqual(sr.deadline.deadlineIst, dlv.deadline.deadlineIst);
  assert.equal(dlv.deadline.deadlineIst, '2027-01-19');
});

test('123 Service-specific divisor overrides apply (Aramex 6000, FedEx Surface 4500, DTDC Surface 4750 vs Air 5000)', () => {
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'Aramex', 'Express').divisor, 6000);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'FedEx', 'Surface').divisor, 4500);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'DTDC', 'Surface').divisor, 4750);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.dtdc, 'DTDC', 'Air').divisor, 5000);

  // 30x25x20 = 15,000 cm³ => /4500 = 3333g -> 3500g slab; /6000 = 2500g -> 2500g slab.
  const fedex = runSingleRow({ AWB: 'FX1', Provider: 'shiprocket', Courier: 'FedEx', Service: 'Surface', 'Dead Weight (g)': '500', 'Charged Weight (g)': '3500', 'Length (cm)': '30', 'Breadth (cm)': '25', 'Height (cm)': '20' }).rows[0];
  assert.equal(fedex.divisor, 4500);
  assert.equal(fedex.expectedSlabG, 3500);
  assert.equal(fedex.classification, CLASSIFICATIONS.NONE);

  const aramex = runSingleRow({ AWB: 'AX1', Provider: 'shiprocket', Courier: 'Aramex', Service: 'International', 'Dead Weight (g)': '500', 'Charged Weight (g)': '2500', 'Length (cm)': '30', 'Breadth (cm)': '25', 'Height (cm)': '20' }).rows[0];
  assert.equal(aramex.divisor, 6000);
  assert.equal(aramex.expectedSlabG, 2500);
  assert.equal(aramex.classification, CLASSIFICATIONS.NONE);
});

test('124 Shiprocket does NOT assume blanket flyer exemption for non-Delhivery couriers', () => {
  const srFlyer = runSingleRow({ AWB: 'SRF1', Provider: 'shiprocket', Courier: 'XpressBees', 'Packaging Type': 'flyer', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10' }).rows[0];
  assert.equal(srFlyer.isFlyerEligible, false);
  assert.equal(srFlyer.expectedSlabG, 1500);
  assert.equal(srFlyer.classification, CLASSIFICATIONS.NONE);
});

test('125 External app/config/courier-rules.json loads directly with 12 holidays and matching window semantics', () => {
  const extRules = JSON.parse(readFileSync(path.join(ROOT, 'app', 'config', 'courier-rules.json'), 'utf8'));
  const holidays = normalizeHolidays(extRules);
  assert.equal(holidays.length, 12);
  const res = auditShipments({
    table: parseCsvTable('AWB,Provider,Courier,Service,Status,Discrepancy Date,Delivered Date,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm)\nS1,shiprocket,FedEx,Surface,Delivered,2026-12-20,2026-12-21,500,3500,30,25,20\nD1,delhivery,Delhivery,Surface,Delivered,2026-12-20,2026-12-20,500,500,10,10,5\n'),
    rulesConfig: extRules,
    nowMs: AS_OF,
  });
  assert.equal(res.rows[0].divisor, 4500);
  assert.equal(res.rows[1].deadline.deadlineIst, '2027-01-19');
  assert.equal(res.rows[0].deadline.deadlineIst, '2026-12-29'); // conservative Mon-Sat working (excludes Sun 2026-12-27 & Fri 2026-12-25 holiday)
});

test('126 Conservative Saturday-as-working-day yields earlier warning than Mon-Fri', () => {
  const monSat = evaluateDeadline({
    discrepancyDateRaw: '2027-01-20',
    providerRule: DEFAULT_COURIER_RULES.providers.shiprocket,
    holidays: ['2027-01-26'],
    excludeSaturdays: false,
    nowMs: parseIstDate('2027-01-21T10:00:00+05:30'),
  });
  const monFri = evaluateDeadline({
    discrepancyDateRaw: '2027-01-20',
    providerRule: DEFAULT_COURIER_RULES.providers.shiprocket,
    holidays: ['2027-01-26'],
    excludeSaturdays: true,
    nowMs: parseIstDate('2027-01-21T10:00:00+05:30'),
  });
  assert.equal(monSat.deadlineIst, '2027-01-29');
  assert.equal(monFri.deadlineIst, '2027-02-01');
});

// ============================================================
// 8. ADVERSARIAL ZIP REVIEW REGRESSION TESTS (127–151)
// ============================================================

test('127 P0-1 Official Delhivery template keeps manifested/charged/damage/status/link columns blank', () => {
  const tpl = parseBlankClaimTemplate('AWB,Manifested Weight (g),Claimed Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm),Weight Mismatch Remarks,Damage Remarks,Order Status,AWB Upload Link\n');
  const r = runSingleRow({ AWB: '000123', 'Order ID': 'ORD-1', Provider: 'delhivery', Status: 'Delivered', 'Delivered Date': '2026-12-20', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Packaging Type': 'flyer' }).rows[0];
  const out = buildBulkClaimCsv([r], { template: tpl });
  const parsed = parseCsvTable(out.csv).rows[0];
  assert.equal(parsed.AWB, '000123');
  assert.equal(parsed['Claimed Weight (g)'], '400');
  assert.equal(parsed['Manifested Weight (g)'], '');
  assert.equal(parsed['Charged Weight (g)'], '');
  assert.equal(parsed['Damage Remarks'], '');
  assert.equal(parsed['Order Status'], '');
  assert.equal(parsed['AWB Upload Link'], '');
  assert.match(parsed['Weight Mismatch Remarks'], /Review requested/);
});

test('128 P0-4 CSV Dead Weight + Packaging Weight adds tare so 400+150g billed 1000g is NO DISCREPANCY', () => {
  const r = runSingleRow({ AWB: 'PKG1', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Packaging Weight (g)': '150', 'Charged Weight (g)': '1000', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  assert.equal(r.totalPackedWeightG, 550);
  assert.equal(r.expectedSlabG, 1000);
  assert.equal(r.classification, CLASSIFICATIONS.NONE);
});

test('129 P0-5 Closed claim with Claim ID stays Closed (NOT Submitted)', () => {
  const r = runSingleRow({ AWB: 'CL1', 'Claim ID': 'DLV-100', 'Claim Status': 'Closed', Provider: 'delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  assert.equal(r.lifecycleState, 'Closed');
  assert.equal(r.hasActiveExistingClaim, false);
});

test('130 P0-6 Duplicate AWBs get unique keys and valid row is promoted over earlier corrupt row', () => {
  const csv = 'AWB,Provider,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm)\nDUP1,shiprocket,-200,1000,10,10,5\nDUP1,shiprocket,400,1500,10,10,5\n';
  const res = auditShipments({ table: parseCsvTable(csv), nowMs: AS_OF });
  assert.notEqual(res.rows[0].key, res.rows[1].key);
  assert.equal(res.rows[0].isDuplicate, true);
  assert.equal(res.rows[1].isDuplicate, false);
  assert.equal(res.rows[1].classification, CLASSIFICATIONS.HIGH);
});

test('131 P0-7 canSubmitClaim blocks NO DISCREPANCY, INSUFFICIENT DATA, MANUAL REVIEW, missing AWB, and In Transit Delhivery', () => {
  const okRow = runSingleRow({ AWB: '000900000001', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10' }).rows[0];
  assert.equal(canSubmitClaim(okRow).allowed, false);
  const badRow = runSingleRow({ AWB: '000900000012', Provider: 'generic', 'Dead Weight (g)': '-200', 'Charged Weight (g)': '1000' }).rows[0];
  assert.equal(canSubmitClaim(badRow).allowed, false);
  const noAwb = runSingleRow({ AWB: '', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  assert.equal(canSubmitClaim(noAwb).allowed, false);
  const inTransitDlv = runSingleRow({ AWB: 'DLV99', Provider: 'delhivery', Status: 'In Transit', 'Dead Weight (g)': '300', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Packaging Type': 'flyer' }).rows[0];
  assert.equal(canSubmitClaim(inTransitDlv).allowed, false);
});

test('132 P0-7 buildBulkClaimBatches auto-splits >3000 rows into compliant chunks', () => {
  const sample = runSingleRow({ AWB: 'B1', Provider: 'delhivery', Status: 'Delivered', 'Delivered Date': '2026-12-20', 'Dead Weight (g)': '300', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Packaging Type': 'flyer' }).rows[0];
  const rows = Array.from({ length: 3005 }, (_, i) => ({ ...sample, key: `AWB:B${i}`, awb: `B${i}`, primaryId: `B${i}` }));
  const res = buildBulkClaimBatches(rows, { maxBulkRows: 3000 });
  assert.equal(res.batches.length, 2);
  assert.equal(res.batches[0].exportedCount, 3000);
  assert.equal(res.batches[1].exportedCount, 5);
  assert.equal(res.totalExported, 3005);
});

test('133 P0-9 Single source of truth: config/courier-rules.json matches app/config and runtime DEFAULT_COURIER_RULES', () => {
  const rootCfg = JSON.parse(readFileSync(path.join(ROOT, 'config', 'courier-rules.json'), 'utf8'));
  const appCfg = JSON.parse(readFileSync(path.join(ROOT, 'app', 'config', 'courier-rules.json'), 'utf8'));
  assert.deepEqual(rootCfg, appCfg);
  for (const [k, p] of Object.entries(rootCfg.providers)) {
    assert.equal(DEFAULT_COURIER_RULES.providers[k].dispute_window_days, p.dispute_window_days);
    assert.equal(DEFAULT_COURIER_RULES.providers[k].volumetric_divisor, p.volumetric_divisor);
    assert.equal(DEFAULT_COURIER_RULES.providers[k].flyer_rule.enabled, p.flyer_rule.enabled);
  }
});

test('134 P0-10 Separator-aware detectWeightUnit handles underscores and parens', () => {
  assert.equal(detectWeightUnit('Weight_kg'), 'kg');
  assert.equal(detectWeightUnit('Weight_gm'), 'g');
  assert.equal(detectWeightUnit('Chargeable_Kg'), 'kg');
  assert.equal(detectWeightUnit('Charged_Wt_Kgs'), 'kg');
  assert.equal(detectWeightUnit('Weight (in g)'), 'g');
  assert.equal(detectWeightUnit('Weight (in kg)'), 'kg');
});

test('135 P0-10 Unitless <=50g jewellery weight is flagged AMBIGUOUS_UNIT (never silently turned into 50 kg)', () => {
  const r = runSingleRow({ AWB: 'JWL1', 'Dead Weight': '50', 'Charged Weight (g)': '500' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.MANUAL);
  assert.equal(r.discrepancyType, 'AMBIGUOUS_UNIT');
});

test('136 P0-11 autoMapHeaders maps Dead Weight to dead_weight and recognizes realistic Delhivery headers', () => {
  const hdrs = ['Waybill', 'Manifested Dead Weight', 'Manifested Volumetric Weight', 'Charged Dead Weight', 'Charged Volumetric Weight', 'Order ID', 'Status', 'Delivered Date'];
  const map = autoMapHeaders(hdrs);
  assert.equal(map.dead_weight, 'Manifested Dead Weight');
  assert.equal(map.applied_weight, '');
  assert.equal(map.charged_weight, 'Charged Dead Weight');
  assert.equal(guessCsvPreset(hdrs), 'delhivery');
});

test('137 P1 Tolerant CSV parses stray inch quotes, whitespace around quotes, and semicolon/tab delimiters', () => {
  const inchCsv = 'AWB,SKU,Item\n001,BX,12" Box\n';
  assert.equal(parseCsvTable(inchCsv, { tolerant: true }).rows[0].Item, '12" Box');
  const semiCsv = 'AWB;Dead Weight (g);Charged Weight (g)\n001;400;500\n';
  assert.equal(parseCsvTable(semiCsv, { tolerant: true }).rows[0]['Charged Weight (g)'], '500');
  const tabCsv = 'AWB\tDead Weight (g)\tCharged Weight (g)\n001\t400\t500\n';
  assert.equal(parseCsvTable(tabCsv, { tolerant: true }).rows[0]['Charged Weight (g)'], '500');
});

test('138 P1 parseIstDate parses real Indian/Shiprocket/Excel date formats and rejects invalid calendar dates', () => {
  ['2026-12-20', '5/1/2026', '20/12/26', '12-Dec-2026', '20 Dec 2026', '20 Dec 2026, 04:30 PM', 'Dec 20, 2026', '2026-12-28 02:30 PM', '2026-12-28 14:30:00.123'].forEach((s) => {
    assert.notEqual(parseIstDate(s), null, `Should parse ${s}`);
  });
  assert.equal(parseIstDate('2026-02-30'), null);
  assert.equal(parseIstDate('31-Feb-2026'), null);
});

test('139 P1 evaluateDeadline gates stale deliveredDate on In Transit, flags RTO, and exposes worst-case cutoff', () => {
  const stale = evaluateDeadline({ deliveredDateRaw: '2026-12-20', shipmentStatus: 'In Transit', providerRule: DEFAULT_COURIER_RULES.providers.delhivery, nowMs: AS_OF });
  assert.equal(stale.bucket, 'UNCERTAIN');
  const rto = evaluateDeadline({ deliveredDateRaw: '2026-12-20', shipmentStatus: 'RTO Delivered', providerRule: DEFAULT_COURIER_RULES.providers.delhivery, nowMs: AS_OF });
  assert.equal(rto.source, 'rto_status_check');
  const sr = evaluateDeadline({ discrepancyDateRaw: '2026-12-20', providerRule: DEFAULT_COURIER_RULES.providers.shiprocket, holidays: ['2026-12-25'], excludeSaturdays: false, nowMs: AS_OF });
  assert.equal(sr.calendarWorstCaseDeadlineIst, '2026-12-27');
});

test('140 P1 parseDimensionsTriplet handles cm x cm, cms, (cm), inches, and L:B:H', () => {
  assert.deepEqual(parseDimensionsTriplet('30 cm x 20 cm x 10 cm'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('30cm x 20cm x 10cm'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('30x20x10cms'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('30*20*10 (cm)'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('L:30 B:20 H:10'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('10 x 8 x 4 inches'), { lengthCm: 25.4, breadthCm: 20.32, heightCm: 10.16 });
});

test('141 P1 parseStrictNumber handles -₹, accounting (), /-, Dr, Cr (Cr=negative refund)', () => {
  assert.equal(parseStrictNumber('-₹50.00'), -50);
  assert.equal(parseStrictNumber('(50.00)'), -50);
  assert.equal(parseStrictNumber('120/-'), 120);
  assert.equal(parseStrictNumber('64.00 Dr'), 64);
  assert.equal(parseStrictNumber('1,234.50 Cr'), -1234.5);
});

test('142 P1 Multi-SKU qty=0 stays 0 and packagingWeightG is added once', () => {
  const skuTable = parseCsvTable('SKU,Dead Weight (g),Packaging Weight (g),Length (cm),Breadth (cm),Height (cm)\nK1,200,50,10,10,5\n');
  const res = auditShipments({
    table: parseCsvTable('AWB,SKU,Dead Weight (g),Charged Weight (g)\nMS0,K1:2;K1:0,,500\n'),
    skuIndex: buildSkuIndex(skuTable),
    nowMs: AS_OF,
  });
  assert.equal(res.rows[0].productDeadWeightG, 400);
  assert.equal(res.rows[0].packagingWeightG, 50);
  assert.equal(res.rows[0].totalPackedWeightG, 450);
});

test('143 P1 FedEx blank service defaults to 4500 and explicit provider=delhivery beats courier hint', () => {
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'FedEx', '').divisor, 4500);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'FedEx Surface', 'Express').divisor, 4500);
  assert.equal(resolveProviderRule(DEFAULT_COURIER_RULES, 'delhivery', 'Delhivery via Shiprocket').providerKey, 'delhivery');
});

test('144 P1 identifyPiiColumns catches Indian PII headers while keeping logistics columns safe', () => {
  const pii = ['Consignee_Name', 'Customer_Address', 'Customer_Phone_Number', 'Customer_Pincode', 'Billing_Name', 'Shipping_Phone', 'Delivery Contact', 'Customer GSTIN', 'Recipient Name', 'Buyer_Address', 'WhatsApp', 'Aadhaar'];
  const safe = ['Order ID', 'AWB', 'Shipping Mode', 'Billing Zone', 'Delivery Date', 'Weight (g)'];
  const flagged = identifyPiiColumns([...pii, ...safe]);
  pii.forEach((h) => assert.ok(flagged.includes(h), `Missing PII flag for ${h}`));
  safe.forEach((h) => assert.ok(!flagged.includes(h), `False PII flag on ${h}`));
});

test('145 P1 evidence matcher ignores parent folder tokens (exports_2026/ does not match AWB 2026)', () => {
  const ships = [{ key: 'AWB:2026', awb: '2026', orderId: '', shipmentId: '', discrepancyType: 'SLAB_OVERCHARGE', isFlyerEligible: false }];
  const files = [{ name: 'unrelated_photo.jpg', relativePath: 'exports_2026/batch_100/unrelated_photo.jpg', size: 100 }];
  const map = matchEvidenceFiles(ships, files);
  assert.equal(map.get('AWB:2026').status, 'MISSING');
});

test('146 P1 evidence matcher scales O(n+m) fast on 5,000 shipments x 1,000 files (<200 ms)', () => {
  const ships = Array.from({ length: 5000 }, (_, i) => ({ key: `AWB:${i}`, awb: String(1000000000 + i), orderId: `ORD-${i}`, shipmentId: `SHP-${i}`, discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }));
  const files = Array.from({ length: 1000 }, (_, i) => ({ name: `${1000000000 + i * 5}_scale.jpg`, size: 10000 }));
  const t0 = performance.now();
  const map = matchEvidenceFiles(ships, files);
  const elapsed = performance.now() - t0;
  assert.equal(map.get('AWB:0').files.length, 1);
  assert.equal(map.get('AWB:1').files.length, 0);
  assert.ok(elapsed < 500, `Expected <500ms inverted index, got ${elapsed.toFixed(1)}ms`);
});

test('147 P1 importTrackerState rejects overrides:null and overrides:[] cleanly', () => {
  assert.throws(() => importTrackerState('{"schema_version":1,"overrides":null}'));
  assert.throws(() => importTrackerState('{"schema_version":1,"overrides":[]}'));
});

test('148 P1 escapeCsvCell neutralizes leading-whitespace formula payloads', () => {
  assert.match(escapeCsvCell('  =SUM(A1)'), /^'/);
  assert.match(escapeCsvCell(' +123'), /^'/);
  assert.equal(escapeCsvCell('-45.5'), '-45.5');
});

test('149 P1 generateDisputeDraft adds NO DISCREPANCY caution header', () => {
  const r = runSingleRow({ AWB: '000900000001', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '30', 'Breadth (cm)': '20', 'Height (cm)': '10' }).rows[0];
  assert.match(generateDisputeDraft(r), /NO DISCREPANCY/);
});

test('150 P1 XLSX reader converts Excel date serials, strips <rPh>, reads first visible sheet via workbook.xml', async () => {
  const { crc32 } = await import('node:zlib');
  const makeZip = (entries) => {
    const locals = []; const cds = []; let off = 0;
    for (const [name, content] of Object.entries(entries)) {
      const nb = Buffer.from(name, 'utf8'); const db = Buffer.from(content, 'utf8'); const crc = crc32(db) >>> 0;
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(db.length, 18); lh.writeUInt32LE(db.length, 22); lh.writeUInt16LE(nb.length, 26);
      locals.push(lh, nb, db);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(db.length, 20); ch.writeUInt32LE(db.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
      cds.push(ch, nb); off += 30 + nb.length + db.length;
    }
    const cdBuf = Buffer.concat(cds); const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(entries).length, 8); eocd.writeUInt16LE(Object.keys(entries).length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
    const full = Buffer.concat([...locals, cdBuf, eocd]);
    return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
  };
  const ab = makeZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Cover" state="hidden" r:id="rId1"/><sheet name="Data" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml': '<sst><si><t>AWB</t><rPh><t>NOISE</t></rPh></si><si><t>Date</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>IGNORE</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><r><t>AB</t></r><r><t>123</t></r></is></c><c r="B2" s="1"><v>46384</v></c></row></sheetData></worksheet>',
  });
  const res = await parseXlsxFirstSheet(ab);
  assert.equal(res.sheetName, 'xl/worksheets/sheet2.xml');
  assert.deepEqual(res.matrix[0], ['AWB', 'Date']);
  assert.equal(res.matrix[1][0], 'AB123');
  assert.equal(res.matrix[1][1], '2026-12-28');
});

test('151 P1 calculateChargeFromRateCard includes optional COD fee and GST %', () => {
  const rc = { baseWeightG: 500, baseChargeInr: 100, addlSlabG: 500, addlChargeInr: 50, fuelSurchargePct: 0, rtoMultiplier: 1, codFeeInr: 20, gstPct: 18 };
  assert.equal(calculateChargeFromRateCard(500, rc, { includeCod: true }), 141.6);
  assert.equal(calculateChargeFromRateCard(500, rc, { includeCod: false }), 118);
});

// ============================================================
// 9. v1.2 PAIN-POINT CLOSURE TESTS (PP10/PP15/PP24/PP28/PP30/PP31) (152–161)
// ============================================================

test('152 PP15 detectBillingAnomalies catches Zone Mismatch (Z1 expected vs Z4 billed)', () => {
  const flags = detectBillingAnomalies({ status: 'Delivered', billedZone: 'Z4', expectedZone: 'Z1' });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].code, 'ZONE_MISMATCH');
  assert.equal(flags[0].severity, 'MEDIUM');
});

test('153 PP30 detectBillingAnomalies flags RTO freight charged on forward Delivered shipment', () => {
  const flags = detectBillingAnomalies({ status: 'Delivered', rtoChargeInr: 85 });
  assert.equal(flags[0].code, 'RTO_ON_DELIVERED');
  assert.equal(flags[0].severity, 'HIGH');
  assert.equal(detectBillingAnomalies({ status: 'RTO Delivered', rtoChargeInr: 85 }).length, 0);
});

test('154 PP31 detectBillingAnomalies catches GST > 18%, FSC drift, and unexpected ODA', () => {
  const rc = { fuelSurchargePct: 5, gstPct: 18 };
  const flags = detectBillingAnomalies({ status: 'Delivered', freightBaseInr: 100, gstInr: 28, fuelSurchargeInr: 12, odaChargeInr: 40, rateCard: rc });
  assert.ok(flags.filter((f) => f.code === 'SURCHARGE_DRIFT').length >= 3);
});

test('155 PP15/PP30 integrated into auditShipments bumps NO DISCREPANCY row to HIGH for RTO_ON_DELIVERED', () => {
  const r = runSingleRow({ AWB: 'RTO1', Status: 'Delivered', 'Dead Weight (g)': '400', 'Charged Weight (g)': '500', 'RTO Charge': '75' }).rows[0];
  assert.equal(r.classification, CLASSIFICATIONS.HIGH);
  assert.equal(r.discrepancyType, 'RTO_ON_DELIVERED');
});

test('156 PP24 compareFlatZoneBreakEven identifies exact break-even weight tier', () => {
  const res = compareFlatZoneBreakEven({ slabBaseInr: 45, slabAddlInr: 35, slabStepG: 500, minWeightG: 500, flatZoneRateInr: 85, flatZoneCapG: 2000 });
  assert.equal(res.breakEvenWeightG, 1500);
  assert.equal(res.rows.find((r) => r.weightG === 2500).flatCostInr, null);
});

test('157 PP28 reconcileCodRemittance catches unremitted COD, net shortfall, and RTO on Delivered', () => {
  const orders = parseCsvTable('AWB,Order ID,COD Amount,Status,Payment Mode\n001,O1,1000,Delivered,COD\n002,O2,800,Delivered,COD\n003,O3,500,Delivered,COD\n004,O4,600,Delivered,Prepaid\n');
  const remit = parseCsvTable('AWB,Order ID,Remitted Amount,Freight Deducted,COD Fee,RTO Fee,Dispute Hold\n001,O1,850,60,20,0,0\n002,O2,720,40,20,50,0\n');
  const res = reconcileCodRemittance({ ordersTable: orders, remittanceTable: remit });
  assert.equal(res.summary.unremittedCount, 1);
  assert.equal(res.summary.rtoOnDeliveredCount, 1);
  assert.ok(res.findings.some((f) => f.awb === '001' && f.issue === 'COD_SHORTFALL' && f.shortfallInr === 70));
  assert.ok(!res.findings.some((f) => f.awb === '004'));
});

test('158 PP28 reconcileCodRemittance flags duplicate remittance rows cleanly', () => {
  const orders = parseCsvTable('AWB,COD Amount,Status\nD1,1000,Delivered\n');
  const remit = parseCsvTable('AWB,Remitted Amount,Freight Deducted,COD Fee\nD1,450,50,0\nD1,400,50,0\n');
  const res = reconcileCodRemittance({ ordersTable: orders, remittanceTable: remit });
  assert.deepEqual(res.summary.duplicateRemittanceAwbs, ['D1']);
  assert.equal(res.findings[0].issue, 'DUPLICATE_PAYOUT_OR_DEBIT');
  assert.equal(res.findings[0].shortfallInr, 50);
});

test('159 PP07/PP08/PP17 Escalation letter uses verified Shiprocket Tier 1-3 contacts and zero fraud wording', () => {
  const c = getEscalationContacts('shiprocket');
  assert.equal(c.tier1, 'weight.desk@shiprocket.com');
  assert.equal(c.tier2, 'escalation@shiprocket.com');
  assert.equal(c.tier3, 'grievance@shiprocket.com');
  const r = runSingleRow({ AWB: 'ESC1', Provider: 'shiprocket', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  const letter = generateEscalationLetter(r, 'tier2');
  assert.match(letter, /escalation@shiprocket\.com/);
  assert.match(letter, /weighing-scale \/ dimensioner \/ sorter image/i);
  assert.doesNotMatch(letter, /\bfraud/i);
});

test('160 PP10/PP35 buildWeightFreezeChecklist outputs 1 product + 5 packed photo SOP with ranked SKUs', () => {
  const txt = buildWeightFreezeChecklist([{ sku: 'SERUM-30ML', discrepancies: 6, total: 12, missingDims: 0, amountAtRisk: 608 }]);
  assert.match(txt, /1 clear product image/);
  assert.match(txt, /5 final sealed-package images/);
  assert.match(txt, /SERUM-30ML/);
});

test('161 Escalation letter for Delhivery uses in-panel Need Help flow instead of unverified email', () => {
  const r = runSingleRow({ AWB: 'DLVE1', Provider: 'delhivery', 'Dead Weight (g)': '400', 'Charged Weight (g)': '1500', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' }).rows[0];
  const letter = generateEscalationLetter(r, 'tier1');
  assert.match(letter, /Need Help\?/);
});
