import fs from 'node:fs';
import { autoMapHeaders, guessCsvPreset, detectWeightUnit } from '../app/src/csv.mjs';
import { resolveProviderRule, resolveServiceDivisor, DEFAULT_COURIER_RULES } from '../app/src/rules.mjs';
import { calculateChargeFromRateCard } from '../app/src/engine.mjs';
import { reconcileCodRemittance } from '../app/src/reconcile.mjs';

const hdrs = JSON.parse(fs.readFileSync('validation-loop/WILD_HEADERS.json', 'utf8'));
console.log('=== WILD HEADER AUTO-MAP PROBE (11 BILLING/DISCREPANCY LAYOUTS) ===');
for (const h of hdrs) {
  if (h.report_type === 'linehaul_trip_telemetry_csv') continue;
  const clean = h.headers.map((x) => x.split(' / ')[0].trim());
  const map = autoMapHeaders(clean);
  const preset = guessCsvPreset(clean);
  const mappedVals = new Set(Object.values(map).filter(Boolean));
  const unmappedKey = clean.filter(
    (c) =>
      !mappedVals.has(c) &&
      /awb|docket|cn |waybill|wt|weight|amount|charge|zone|gst|cod|rto|fuel|oda|ras|caf|risk|remit|crf|utr|days|diff|excess|cost|type of shipment|taxable/i.test(c)
  );
  console.log(`- [${h.provider} | ${h.report_type}] preset=${preset}, mapped=${mappedVals.size}/${clean.length}`);
  if (unmappedKey.length) console.log(`    MISSED: ${JSON.stringify(unmappedKey)}`);
}

console.log('\n=== WILD EDGE-CASE PROBE ===');
console.log('WC-14 Blue Dart Surface divisor:', resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.bluedart, 'Blue Dart', 'Surfaceline'));
console.log('WC-10 DTDC Surface divisor:', resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.dtdc, 'DTDC', 'Surface'));
console.log('WC-12 FedEx Surface divisor:', resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'FedEx', 'Surface'));
console.log('WC-13 Aramex divisor:', resolveServiceDivisor(DEFAULT_COURIER_RULES.providers.shiprocket, 'Aramex', 'Express'));
console.log('WC-15 India Post provider:', resolveProviderRule(DEFAULT_COURIER_RULES, 'India Post', 'Speed Post').providerKey);
console.log('WC-19 detectWeightUnit("Chg. Wt (in Kgs)"):', detectWeightUnit('Chg. Wt (in Kgs)'));
console.log('WC-19 detectWeightUnit("Declared Weight Basis"):', detectWeightUnit('Declared Weight Basis'));
console.log(
  'WC-27 GST 18% on Freight+FSC+COD (500+75+40):',
  calculateChargeFromRateCard(
    500,
    { baseWeightG: 500, baseChargeInr: 500, addlSlabG: 500, addlChargeInr: 0, fuelSurchargePct: 15, rtoMultiplier: 1, codFeeInr: 40, gstPct: 18 },
    { includeCod: true }
  ),
  '(expected=725.7)'
);
const orders = { headers: ['AWB', 'COD Amount', 'Status'], rows: [{ AWB: 'REV1', 'COD Amount': '1000', Status: 'Delivered' }] };
const remit = {
  headers: ['AWB', 'Remitted Amount', 'Freight Deducted', 'COD Fee'],
  rows: [
    { AWB: 'REV1', 'Remitted Amount': '950', 'Freight Deducted': '50', 'COD Fee': '0' },
    { AWB: 'REV1', 'Remitted Amount': '0', 'Freight Deducted': '50', 'COD Fee': '0' },
    { AWB: 'REV1', 'Remitted Amount': '0', 'Freight Deducted': '-50', 'COD Fee': '0' },
  ],
};
console.log('WC-26 Passbook debit+reversal pair:', JSON.stringify(reconcileCodRemittance({ ordersTable: orders, remittanceTable: remit }).summary));

const cases = JSON.parse(fs.readFileSync('validation-loop/WILD_TEST_CASES.json', 'utf8'));
console.log('WILD_TEST_CASES type/count:', Array.isArray(cases) ? cases.length : Object.keys(cases));
if (!Array.isArray(cases)) console.log('Keys:', Object.keys(cases), 'cases len:', cases.cases?.length || cases.test_cases?.length);
