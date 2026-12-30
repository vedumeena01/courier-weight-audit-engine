/**
 * WeightGuard India — Wild-World Test Suite (PUBLIC-SOURCE RECONSTRUCTIONS)
 *
 * Tests WeightGuard against real public headers (WILD_HEADERS.json) and real
 * numeric/policy edge cases discovered from YouTube, GitHub, Reddit, Voxya,
 * Shopify reviews, and official carrier docs (WILD_TEST_CASES.json).
 *
 * NOT private seller data — every case is clearly documented in
 * validation-loop/WILD_CASES_SOURCE_LOG.csv.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { autoMapHeaders, detectWeightUnit, guessCsvPreset, parseCsvTable, parseDimensionsTriplet } from '../app/src/csv.mjs';
import { DEFAULT_COURIER_RULES, resolveServiceDivisor } from '../app/src/rules.mjs';
import { CLASSIFICATIONS, auditShipments, calculateChargeFromRateCard, computeVolumetricGrams, roundToBillingSlab } from '../app/src/engine.mjs';
import { evaluateDeadline, parseIstDate } from '../app/src/deadlines.mjs';
import { canSubmitClaim } from '../app/src/disputes.mjs';
import { reconcileCodRemittance } from '../app/src/reconcile.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const AS_OF = parseIstDate('2026-12-29T12:00:00+05:30');

function auditRow(rowObj) {
  const headers = Object.keys(rowObj);
  const table = { headers, duplicateHeaders: [], rows: [{ ...rowObj, __sourceRow: 2 }], rowErrors: [] };
  return auditShipments({ table, nowMs: AS_OF }).rows[0];
}

// ---- Wild Headers Coverage (from WILD_HEADERS.json) ----

test('WH-01 WILD_HEADERS corpus loads cleanly and has 12 entries', () => {
  const hdrs = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation-loop', 'WILD_HEADERS.json'), 'utf8'));
  assert.equal(hdrs.length, 12);
});

test('WH-02 Shiprocket API fields map awb_code, entered_weight, charged_weight, excess_amount', () => {
  const map = autoMapHeaders(['shipment_id', 'order_id', 'awb_code', 'courier_name', 'entered_weight', 'charged_weight', 'excess_amount', 'status']);
  assert.equal(map.awb, 'awb_code');
  assert.equal(map.dead_weight, 'entered_weight');
  assert.equal(map.charged_weight, 'charged_weight');
  assert.equal(map.additional_charge, 'excess_amount');
  assert.equal(guessCsvPreset(['awb_code', 'entered_weight', 'charged_weight']), 'shiprocket');
});

test('WH-03 Delhivery One Weight Recon headers map cleanly and guess preset=delhivery', () => {
  const hdrs = ['Waybill', 'Order ID', 'Updated On', 'Declared Weight', 'Declared Weight Basis', 'Charged Weight', 'Cost Difference', 'Weight Proof', 'Status'];
  const map = autoMapHeaders(hdrs);
  assert.equal(map.awb, 'Waybill');
  assert.equal(map.applied_weight, 'Declared Weight');
  assert.equal(map.additional_charge, 'Cost Difference');
  assert.equal(guessCsvPreset(hdrs), 'delhivery');
});

test('WH-04 Cointab benchmark headers do NOT misclassify as Shiprocket and map Billing Amount / Type of Shipment', () => {
  const hdrs = ['AWB Code', 'Order ID', 'Charged Weight', 'Warehouse Pincode', 'Customer Pincode', 'Zone', 'Type of Shipment', 'Billing Amount (Rs.)'];
  const map = autoMapHeaders(hdrs);
  assert.equal(map.charged_amount, 'Billing Amount (Rs.)');
  assert.equal(map.service, 'Type of Shipment');
  assert.equal(guessCsvPreset(hdrs), 'generic');
});

test('WH-05 Trailing punctuation headers (AWB No., Docket No., Chg. Wt (in Kgs)) map and detect kg unit', () => {
  const map = autoMapHeaders(['AWB No.', 'Order No.', 'Gross Weight', 'Chg. Wt (in Kgs)', 'Basic Freight', 'FSC', 'RAS', 'IGST']);
  assert.equal(map.awb, 'AWB No.');
  assert.equal(map.order_id, 'Order No.');
  assert.equal(map.dead_weight, 'Gross Weight');
  assert.equal(map.charged_weight, 'Chg. Wt (in Kgs)');
  assert.equal(map.fuel_surcharge, 'FSC');
  assert.equal(map.oda_charge, 'RAS');
  assert.equal(map.gst_amount, 'IGST');
  assert.equal(detectWeightUnit('Chg. Wt (in Kgs)'), 'kg');
});

test('WH-06 DTDC Docket No. / CN Number map cleanly to awb', () => {
  assert.equal(autoMapHeaders(['Docket No.', 'Charged Weight']).awb, 'Docket No.');
  assert.equal(autoMapHeaders(['CN Number', 'Charged Weight']).awb, 'CN Number');
});

// ---- Wild Numeric & Policy Edge Cases (WC-01..WC-34) ----

test('WC-01 Extreme real-world case: 100g fan (₹95 item) billed 1kg / ₹455 flagged HIGH CONFIDENCE', () => {
  const r = auditRow({ AWB: 'SHP-FAR', Provider: 'shiprocket', Courier: 'Delhivery', 'Dead Weight (g)': '100', 'Charged Weight (g)': '1000', 'Length (cm)': '12', 'Breadth (cm)': '10', 'Height (cm)': '5', 'Charged Amount': '455', 'Applied Amount': '60' });
  assert.equal(r.classification, CLASSIFICATIONS.HIGH);
  assert.equal(r.expectedSlabG, 500);
  assert.equal(r.weightDiffG, 500);
});

test('WC-02 PointNXT 280g sunglasses flyer billed 1600g triggers Delhivery flyer <=1kg HIGH CONFIDENCE', () => {
  const r = auditRow({ AWB: 'PNX-280', Provider: 'delhivery', Courier: 'Delhivery', 'Packaging Type': 'flyer', Status: 'Delivered', 'Delivered Date': '2026-12-20', 'Dead Weight (g)': '280', 'Charged Weight (g)': '1600', 'Length (cm)': '22', 'Breadth (cm)': '18', 'Height (cm)': '20' });
  assert.equal(r.isFlyerEligible, true);
  assert.equal(r.expectedSlabG, 500);
  assert.equal(r.classification, CLASSIFICATIONS.HIGH);
});

test('WC-06 Box 1 cm overshoot: 25x25x25cm = 3.125kg => 3.5kg slab (500g step) vs 24x24x24cm = 2.765kg => 3.0kg slab', () => {
  assert.equal(roundToBillingSlab(computeVolumetricGrams(25, 25, 25, 5000), 500, 500), 3500);
  assert.equal(roundToBillingSlab(computeVolumetricGrams(24, 24, 24, 5000), 500, 500), 3000);
  assert.equal(roundToBillingSlab(computeVolumetricGrams(25, 25, 25, 5000), 500, 1000), 4000);
});

test('WC-10 DTDC 4750 vs 5000 crossover: 40x30x25cm = 6.0kg @5000 vs 6.316kg -> 6.5kg @4750', () => {
  assert.equal(roundToBillingSlab(computeVolumetricGrams(40, 30, 25, 5000), 500, 500), 6000);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.dtdc, 'DTDC', 'Surface').divisor, 4750);
  assert.equal(roundToBillingSlab(computeVolumetricGrams(40, 30, 25, 4750), 500, 500), 6500);
});

test('WC-12/WC-13 Shiprocket FedEx Surface = 4500 & Aramex = 6000', () => {
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'FedEx', 'Surface').divisor, 4500);
  assert.equal(resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'Aramex', 'International').divisor, 6000);
});

test('WC-14 Blue Dart Surface/CFT emits 2,700 vs 27,000 CFT warning when rate card lacks divisor', () => {
  const r = auditRow({ AWB: 'BD-CFT', Provider: 'bluedart', Courier: 'Blue Dart', Service: 'Surfaceline', 'Dead Weight (g)': '5000', 'Charged Weight (g)': '10000', 'Length (cm)': '30', 'Breadth (cm)': '30', 'Height (cm)': '30' });
  assert.ok(r.dataWarnings.some((w) => w.includes('2,700') && w.includes('27,000')));
  assert.equal(computeVolumetricGrams(30, 30, 30, 2700), 10000);
});

test('WC-15 India Post cap warning triggers on >35kg, >150cm length, or >300cm (L + girth)', () => {
  const overLen = auditRow({ AWB: 'IP-1', Provider: 'generic', Courier: 'India Post Speed Post', 'Dead Weight (g)': '2000', 'Charged Weight (g)': '5000', 'Length (cm)': '160', 'Breadth (cm)': '20', 'Height (cm)': '20' });
  assert.ok(overLen.dataWarnings.some((w) => w.includes('India Post cap check')));
  const overGirth = auditRow({ AWB: 'IP-2', Provider: 'generic', Courier: 'India Post', 'Dead Weight (g)': '2000', 'Charged Weight (g)': '15000', 'Length (cm)': '120', 'Breadth (cm)': '50', 'Height (cm)': '50' });
  assert.ok(overGirth.dataWarnings.some((w) => w.includes('India Post cap check')));
});

test('WC-18 Inches vs cm conversion catches 16.4x error (10x8x6 in -> 25.4x20.32x15.24 cm -> 2.0kg slab)', () => {
  const cmDims = parseDimensionsTriplet('10 x 8 x 6 inches');
  assert.ok(Math.abs(cmDims.lengthCm - 25.4) < 1e-6);
  const volG = computeVolumetricGrams(cmDims.lengthCm, cmDims.breadthCm, cmDims.heightCm, 5000);
  assert.equal(roundToBillingSlab(volG, 500, 500), 2000);
});

test('WC-20 Delhivery claimed < manifested weight warns AND blocks bulk claim export', () => {
  const r = auditRow({ AWB: 'DLV-FLOOR', Provider: 'delhivery', Courier: 'Delhivery', Status: 'Delivered', 'Delivered Date': '2026-12-20', 'Applied Weight (g)': '1000', 'Dead Weight (g)': '500', 'Charged Weight (g)': '2000', 'Length (cm)': '10', 'Breadth (cm)': '10', 'Height (cm)': '5' });
  assert.ok(r.dataWarnings.some((w) => w.includes('lower than manifested')));
  assert.equal(canSubmitClaim(r).allowed, false);
});

test('WC-26 Passbook debit + reversal pair nets cleanly to ₹0 shortfall with zero false duplicate flag', () => {
  const orders = parseCsvTable('AWB,COD Amount,Status\nREV1,1000,Delivered\n');
  const remit = parseCsvTable('AWB,Remitted Amount,Freight Deducted,COD Fee\nREV1,950,50,0\nREV1,0,50,0\nREV1,0,-50,0\n');
  const res = reconcileCodRemittance({ ordersTable: orders, remittanceTable: remit });
  assert.equal(res.summary.totalShortfallInr, 0);
  assert.equal(res.summary.findingCount, 0);
  assert.deepEqual(res.summary.duplicateRemittanceAwbs, []);
});

test('WC-27 SAC 996812 GST 18% applies to (Freight + FSC + COD Fee) => ₹725.70 exact', () => {
  const rc = { baseWeightG: 500, baseChargeInr: 500, addlSlabG: 500, addlChargeInr: 0, fuelSurchargePct: 15, rtoMultiplier: 1, codFeeInr: 40, gstPct: 18 };
  assert.equal(calculateChargeFromRateCard(500, rc, { includeCod: true }), 725.7);
});

test('WC-30 Retroactive Shiprocket zombie discrepancy clock anchors on Discrepancy Date, NOT Delivered Date', () => {
  const d = evaluateDeadline({
    deliveredDateRaw: '2026-11-15',
    discrepancyDateRaw: '2026-12-26',
    shipmentStatus: 'Delivered',
    providerRule: DEFAULT_COURIER_RULES.providers.shiprocket,
    holidays: [],
    excludeSaturdays: false,
    nowMs: AS_OF,
  });
  // Must NOT be EXPIRED even though delivery was 44 days ago!
  assert.equal(d.bucket, 'OPEN');
  assert.equal(d.deadlineIst, '2027-01-04');
});

test('WC-33 WILD_TEST_CASES.json corpus loads cleanly with 34 distinct public-source reconstructions', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation-loop', 'WILD_TEST_CASES.json'), 'utf8'));
  assert.equal(data.cases.length, 34);
  const ids = new Set(data.cases.map((c) => c.id || c.case_id));
  assert.equal(ids.size, 34);
});
