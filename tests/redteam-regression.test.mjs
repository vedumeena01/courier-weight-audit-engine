/**
 * WeightGuard v2.0.0 — Red-Team, Jury & Cheater Regression Suite
 * Covers every live-reproduced defect from docs/reports/RED_TEAM_JURY_FAILURE_AUDIT.md.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import {
  escapeCsvCell,
  identifyPiiColumns,
  parseCsvTable,
  parseDimensionsTriplet,
  parsePercentNumber,
  parseStrictNumber,
  parseWeightToGrams,
} from '../app/src/csv.mjs';
import { evaluateDeadline, isAmbiguousSlashDate, parseIstDate } from '../app/src/deadlines.mjs';
import { parseXlsxFirstSheet } from '../app/src/xlsx-reader.mjs';
import {
  CLASSIFICATIONS,
  auditShipments,
  buildRateCardList,
  buildSkuIndex,
  calculatePreShipment,
} from '../app/src/engine.mjs';
import { detectBillingAnomalies, reconcileCodRemittance } from '../app/src/reconcile.mjs';
import { buildBulkClaimCsv, canSubmitClaim, importTrackerState, parseBlankClaimTemplate } from '../app/src/disputes.mjs';
import { classifyEvidenceFile, matchEvidenceFiles } from '../app/src/evidence.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, contentStr, deflate = false] of entries) {
    const nb = Buffer.from(name, 'utf8');
    const raw = Buffer.from(contentStr, 'utf8');
    const method = deflate ? 8 : 0;
    const data = deflate ? deflateRawSync(raw) : raw;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    locals.push(lh, nb, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nb);
    offset += lh.length + nb.length + data.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  const buf = Buffer.concat([...locals, ...centrals, eocd]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

test('RT-01b importTrackerState uses null prototype and rejects __proto__/constructor/prototype', () => {
  assert.throws(() =>
    importTrackerState('{"schema_version":1,"overrides":{"__proto__":{"state":"Recovered","recoveredInr":555}}}')
  );
  assert.throws(() =>
    importTrackerState('{"schema_version":1,"overrides":{"constructor":{"state":"Recovered"}}}')
  );
  const ok = importTrackerState('{"schema_version":1,"overrides":{"AWB:1":{"state":"Recovered","approvedInr":50,"recoveredInr":50}}}');
  assert.equal(Object.getPrototypeOf(ok), null);
  assert.equal(ok['AWB:1'].recoveredInr, 50);
});

test('RT-02 importTrackerState rejects forged recovery on Detected state or exceeding approved', () => {
  assert.throws(() =>
    importTrackerState('{"schema_version":1,"overrides":{"AWB:1":{"state":"Detected","recoveredInr":9999}}}')
  );
  assert.throws(() =>
    importTrackerState('{"schema_version":1,"overrides":{"AWB:1":{"state":"Recovered","approvedInr":0,"recoveredInr":9999999}}}')
  );
  assert.throws(() =>
    importTrackerState('{"schema_version":1,"overrides":{"AWB:1":{"state":"Recovered","approvedInr":100,"recoveredInr":250}}}')
  );
});

test('RT-03 Credit note suffix Cr parses negative while Dr stays positive', () => {
  assert.equal(parseStrictNumber('₹500.00 Cr'), -500);
  assert.equal(parseStrictNumber('₹500.00 Cr.'), -500);
  assert.equal(parseStrictNumber('₹500.00 Dr'), 500);
  assert.equal(parsePercentNumber('15%'), 15);
  assert.equal(parsePercentNumber('18.5 %'), 18.5);
  assert.equal(parseStrictNumber('15%'), null);
});

test('RT-04 Rate card maps cod_fee_inr and parses percentage FSC/GST strings', () => {
  const rcTbl = parseCsvTable(
    'Courier,Service,Zone,Base Weight (g),Base Charge,Addl Slab (g),Addl Charge,COD Fee (INR),Fuel Surcharge Pct,GST %\nDelhivery,Surface,Z1,500,40,500,30,35,15%,18%'
  );
  const cards = buildRateCardList(rcTbl);
  assert.equal(cards[0].codFeeInr, 35);
  assert.equal(cards[0].fuelSurchargePct, 15);
  assert.equal(cards[0].gstPct, 18);
});

test('RT-05 engine passes pre-tax base freight & taxable base to billing anomaly detector', () => {
  const rcTbl = parseCsvTable(
    'Courier,Service,Zone,Base Weight (g),Base Charge,Addl Slab (g),Addl Charge,Fuel Surcharge Pct,GST %\nDelhivery,Surface,Z1,500,100,500,50,10%,18%'
  );
  const rateCards = buildRateCardList(rcTbl);
  const tbl = parseCsvTable(
    'AWB,Provider,Courier,Service,Zone,Status,Dead Weight (g),Charged Weight (g),Fuel Surcharge,GST Amount\n' +
    'GST1,delhivery,Delhivery,Surface,Z1,Delivered,400,500,14,26'
  );
  const res = auditShipments({ table: tbl, rateCards });
  const codes = res.rows[0].billingFlags.map((f) => f.code);
  assert.equal(codes.filter((c) => c === 'SURCHARGE_DRIFT').length, 2);
  // Direct helper check with separate taxableBaseInr
  const direct = detectBillingAnomalies({
    status: 'Delivered',
    gstInr: 25,
    freightBaseInr: 100,
    taxableBaseInr: 110,
    fuelSurchargeInr: 14,
    rateCard: { gstPct: 18, fuelSurchargePct: 10 },
  });
  assert.equal(direct.length, 2);
});

test('RT-06 COD reconciler counts RTO_ON_DELIVERED shortfall once, joins Order ID, skips Return Delivered, dedups multi-line orders, clamps standalone neg fee & handles neg remitted reversal', () => {
  const orders = parseCsvTable(
    'AWB,Order ID,COD Amount,Status,Payment Mode\n' +
    'AWB1,ORD1,1000,Delivered,COD\n' +
    ',ORD2,500,Delivered,COD\n' +
    'AWB3,ORD3,800,Return Delivered,COD\n' +
    'AWB4,ORD4,600,Delivered,COD\n' +
    'AWB4,ORD4,600,Delivered,COD'
  );
  const rem = parseCsvTable(
    'AWB,Order ID,Remitted Amount,Freight,COD Fee,RTO Fee,Dispute Hold\n' +
    'AWB1,ORD1,815,100,0,85,0\n' +
    'AWB2,ORD2,450,50,0,0,0\n' +
    'AWB4,ORD4,550,50,0,0,0'
  );
  const res = reconcileCodRemittance({ ordersTable: orders, remittanceTable: rem });
  assert.equal(res.summary.totalExpectedCodInr, 2100); // 1000 + 500 + 600 (no Return Delivered, no dup AWB4!)
  assert.equal(res.summary.totalShortfallInr, 85); // ORD2 matched via Order ID! AWB1 bad RTO ₹85 counted once!
  assert.equal(res.summary.duplicateOrderIds.length, 1);
  assert.ok(!res.findings.some((f) => f.awb === 'ORD2'));
  assert.ok(!res.findings.some((f) => f.awb === 'AWB3'));

  // Negative remitted reversal clears duplicate flag
  const rev = reconcileCodRemittance({
    ordersTable: parseCsvTable('AWB,COD Amount,Status\nA1,1000,Delivered'),
    remittanceTable: parseCsvTable('AWB,Remitted Amount,Freight\nA1,900,100\nA1,-900,0'),
  });
  assert.deepEqual(rev.summary.duplicateRemittanceAwbs, []);

  // Standalone negative freight clamped to 0 (cannot inflate expectedNet to ₹1,500!)
  const neg = reconcileCodRemittance({
    ordersTable: parseCsvTable('AWB,COD Amount,Status\nA2,1000,Delivered'),
    remittanceTable: parseCsvTable('AWB,Remitted Amount,Freight\nA2,0,-500'),
  });
  assert.equal(neg.findings[0].expectedNetInr, 1000);
  assert.ok(neg.summary.warnings.some((w) => w.includes('Negative freight')));
});

test('RT-07 PII detector catches phone/email/address even alongside rto/zone/charge keywords', () => {
  const flagged = identifyPiiColumns([
    'AWB',
    'Customer Phone (for RTO)',
    'Delivery Address Zone',
    'Buyer Email - Billing Charge',
    'Billing Zone',
    'RTO Charge',
  ]);
  assert.ok(flagged.includes('Customer Phone (for RTO)'));
  assert.ok(flagged.includes('Delivery Address Zone'));
  assert.ok(flagged.includes('Buyer Email - Billing Charge'));
  assert.ok(!flagged.includes('Billing Zone'));
  assert.ok(!flagged.includes('RTO Charge'));
});

test('CSV_FORMULA escapes hidden zero-width formula prefix', () => {
  assert.match(escapeCsvCell('\u200b=1+1'), /^'/);
  assert.equal(escapeCsvCell('-123.45'), '-123.45');
});

test('RT-08 Top banner row above semicolon headers is skipped cleanly in tolerant mode', () => {
  const raw = 'Shiprocket Export Report - Dec 2026\nAWB;Order ID;Dead Weight (g);Charged Weight (g)\n00123;ORD1;400;1500\n';
  const tbl = parseCsvTable(raw, { tolerant: true });
  assert.equal(tbl.headers.length, 4);
  assert.equal(tbl.skippedBannerRows.length, 1);
  assert.equal(tbl.rows[0].AWB, '00123');
});

test('RT-09 Comma weights, trailing dots, lb/oz, labeled per-unit dims & mixed-unit dims', () => {
  assert.equal(parseWeightToGrams('1,250 g', 'g').grams, 1250);
  assert.equal(parseWeightToGrams('0.5 kg.', null).grams, 500);
  assert.ok(Math.abs(parseWeightToGrams('2 lb', null).grams - 907.185) < 0.01);
  assert.deepEqual(parseDimensionsTriplet('L:30cm B:20cm H:10cm'), { lengthCm: 30, breadthCm: 20, heightCm: 10 });
  assert.deepEqual(parseDimensionsTriplet('30cm x 20cm x 10in'), { lengthCm: 30, breadthCm: 20, heightCm: 25.4 });
});

test('RT-10 & RT-11 & FUTURE_DATE_DL date ambiguity, date-only cutoff & future anchor warnings', () => {
  assert.equal(isAmbiguousSlashDate('12/05/2026'), true);
  assert.equal(isAmbiguousSlashDate('25/05/2026'), false);
  const now = parseIstDate('2026-12-28T11:00:00+05:30');
  const dlAmb = evaluateDeadline({ panelDeadlineRaw: '12/05/2026', nowMs: now });
  assert.equal(dlAmb.isAmbiguousDate, true);
  assert.equal(dlAmb.isGuaranteed, false);
  const dlDateOnly = evaluateDeadline({ panelDeadlineRaw: '2026-12-28', nowMs: now });
  assert.equal(dlDateOnly.isGuaranteed, false);
  const dlExact = evaluateDeadline({ panelDeadlineRaw: '2026-12-28 18:00', nowMs: now });
  assert.equal(dlExact.isGuaranteed, true);
  const dlFuture = evaluateDeadline({ discrepancyDateRaw: '2027-01-15', providerRule: { dispute_window_days: 7, window_type: 'working_days' }, nowMs: now });
  assert.equal(dlFuture.isFutureAnchor, true);
});

test('RT-12, EV-01, EV-02, EV_PARENT_HIT evidence security & accuracy checks', () => {
  const ship = [{ key: 'k1', awb: '1234567890', orderId: '', shipmentId: '', discrepancyType: 'VOLUMETRIC', isFlyerEligible: false }];
  assert.equal(matchEvidenceFiles(ship, [{ name: 'AWB1234567890_scale.jpg', size: 12000 }]).get('k1').status, 'PARTIAL_MISSING_KEY_PROOF');
  const zeroRes = matchEvidenceFiles(ship, [{ name: '1234567890_scale.jpg', size: 0 }], new Set(['k1::0:1234567890_scale.jpg'])).get('k1');
  assert.equal(zeroRes.status, 'MISSING');
  assert.ok(zeroRes.missingWarnings.some((w) => /0-byte/i.test(w)));
  assert.equal(classifyEvidenceFile('99887766_scale.jpg.exe'), 'suspicious_ignored');
  assert.equal(classifyEvidenceFile('99887766_not_a_billing_scale.jpg'), 'scale_photo');
  const parentShip = [{ key: 'p1', awb: 'delhivery', orderId: '', shipmentId: '', discrepancyType: 'SLAB', isFlyerEligible: false }];
  assert.equal(matchEvidenceFiles(parentShip, [{ name: 'random.jpg', relativePath: 'exports/delhivery/random.jpg', size: 100 }]).get('p1').status, 'MISSING');
});

test('RT-13, RT-14, DSP-01 bulk claim type, template aliases & missing-amount gating', () => {
  const rtoTbl = parseCsvTable('AWB,Order ID,Provider,Status,Dead Weight (g),Charged Weight (g),RTO Charge\n00999888777,ORD9,delhivery,Delivered,400,500,85');
  const rtoAudit = auditShipments({ table: rtoTbl });
  const expRto = buildBulkClaimCsv(rtoAudit.rows);
  assert.ok(expRto.csv.includes('RTO Billing Dispute'));
  assert.ok(!expRto.csv.includes('Weight Mismatch'));

  const tmpl = parseBlankClaimTemplate('Waybill,Client Order ID Reference,Claim Type,Client Weight (g),Correct Weight (g),Remarks\n');
  const wtTbl = parseCsvTable('AWB,Order ID,Provider,Status,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm),Additional Charge\n00999888778,ORD10,delhivery,Delivered,300,1500,12,10,5,65');
  const wtAudit = auditShipments({ table: wtTbl });
  const expTmpl = buildBulkClaimCsv(wtAudit.rows, { template: tmpl });
  assert.ok(expTmpl.csv.includes(',300,300,'));

  const noAmt = { ...wtAudit.rows[0], candidateDisputeInr: null };
  assert.equal(canSubmitClaim(noAmt, { requireKnownAmount: true }).allowed, false);
});

test('RT-15a–d & RT-16 XLSX hardening: entities, namespaces, Mac date1904, sparse col cap, escaped fmt, dup ZIP', async () => {
  const badCp = makeZip([['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&#x110000;</t></is></c></row></sheetData></worksheet>']]);
  assert.equal((await parseXlsxFirstSheet(badCp)).matrix[0][0], '\uFFFD');

  const nsZip = makeZip([['xl/worksheets/sheet1.xml', '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>AWB</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>']]);
  assert.equal((await parseXlsxFirstSheet(nsZip)).matrix[0][0], 'AWB');

  const macZip = makeZip([
    ['xl/workbook.xml', '<workbook><workbookPr date1904="1"/><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="14"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" s="0"><v>44926</v></c></row></sheetData></worksheet>'],
  ]);
  assert.equal((await parseXlsxFirstSheet(macZip)).matrix[0][0], '2027-01-01');

  const sparseZip = makeZip([['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="ZZZ1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>']]);
  await assert.rejects(() => parseXlsxFirstSheet(sparseZip), /column limit/);

  const escFmt = makeZip([
    ['xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0 \\d\\a\\y\\s"/></numFmts><cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" s="0"><v>5</v></c></row></sheetData></worksheet>'],
  ]);
  assert.equal((await parseXlsxFirstSheet(escFmt)).matrix[0][0], '5');

  const dupZip = makeZip([
    ['xl/worksheets/sheet1.xml', '<worksheet/>'],
    ['xl/worksheets/sheet1.xml', '<worksheet/>'],
  ]);
  await assert.rejects(() => parseXlsxFirstSheet(dupZip), /duplicate ZIP entry/);
});

test('RT-20, RT-21, RC-01, MULTISKU_ABC, RT-22, SR-01, AWB_SCI_CSV engine safeguards', () => {
  const sep = auditShipments({
    table: parseCsvTable('AWB,Dead Weight (g),Charged Weight (g),Additional Charge\nAWB99,400,500,0\nAWB99,400,2000,150'),
  });
  assert.equal(sep.rows[1].isDuplicate, false);
  assert.equal(sep.rows[1].isSeparateLedgerEntry, true);
  assert.equal(sep.financials.reported_additional_inr, 150);

  const skuIdx = buildSkuIndex(parseCsvTable('SKU,Dead Weight (g)\nTEE-01,200\nTEE-01,900'));
  assert.deepEqual(skuIdx.duplicateSkus, ['TEE-01']);

  const rcList = buildRateCardList(parseCsvTable('Courier,Service,Zone,Base Weight (g),Base Charge,Addl Slab (g),Addl Charge\nDelhivery,Surface,Z1,500,40,500,30\nDelhivery,Surface,Z1,500,99,500,99'));
  assert.equal(rcList.duplicateKeys.length, 1);

  const msBad = auditShipments({
    table: parseCsvTable('AWB,SKU,Dead Weight (g),Charged Weight (g)\nA3,TEE-01:abc;TEE-01:2,,1000'),
    skuIndex: skuIdx,
  });
  assert.equal(msBad.rows[0].classification, CLASSIFICATIONS.MANUAL);

  assert.throws(() => calculatePreShipment({ deadWeightG: 400, divisor: -5000 }));
  assert.throws(() => calculatePreShipment({ deadWeightG: 400, lengthCm: -10, breadthCm: 10, heightCm: 10 }));

  const srDlv = auditShipments({
    table: parseCsvTable('AWB,Provider,Courier,Packaging Type,Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm)\nF1,shiprocket,Delhivery Surface,flyer,380,1500,30,20,10'),
  });
  assert.ok(srDlv.rows[0].dataWarnings.some((w) => /Shiprocket \+ Delhivery flyer/i.test(w)));

  const sci = auditShipments({ table: parseCsvTable('AWB,Dead Weight (g),Charged Weight (g)\n8.90123E+12,400,500') });
  assert.ok(sci.rows[0].dataWarnings.some((w) => /scientific notation/i.test(w)));
});

test('RT-23 UI clearAllData/resetAuxSessionState wipes COD state & DOM outputs', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'app/ui.mjs'), 'utf8');
  const fn = ui.slice(ui.indexOf('function resetAuxSessionState'), ui.indexOf('// Wire navigation'));
  assert.ok(fn.includes('codOrdersTable = null'));
  assert.ok(fn.includes('codRemitTable = null'));
  assert.ok(fn.includes('lastCodResult = null'));
  assert.ok(fn.includes('cod-export-btn'));
});

test('RT-18 wg-cli rejects invalid --as-of date and missing file cleanly', () => {
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'engine-v2/wg-cli.mjs'), 'audit', path.join(ROOT, 'sample-data/shipments_100.csv'), '--as-of', 'not-a-date'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Invalid --as-of date/);

  const miss = spawnSync(process.execPath, [path.join(ROOT, 'engine-v2/wg-cli.mjs'), 'audit', path.join(ROOT, 'does_not_exist.csv')], { encoding: 'utf8' });
  assert.notEqual(miss.status, 0);
  assert.match(miss.stderr, /File not found/);
});

test('SRV-01 launch_weightguard.py blocks Host spoofing, blocks .py exposure, and emits security headers', () => {
  const script = `
import pathlib, sys, threading, urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
sys.path.insert(0, r'${path.join(ROOT, 'dist/offline-app').replace(/\\/g, '\\\\')}')
import launch_weightguard as lw
here = pathlib.Path(r'${path.join(ROOT, 'dist/offline-app').replace(/\\/g, '\\\\')}')
srv = ThreadingHTTPServer(('127.0.0.1', 0), BaseHTTPRequestHandler)
port = srv.server_address[1]
srv.RequestHandlerClass = lw.make_handler(here, port)
t = threading.Thread(target=srv.serve_forever, daemon=True)
t.start()
try:
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/index.html', timeout=3) as r:
        assert r.status == 200
        assert r.headers.get('X-Content-Type-Options') == 'nosniff'
        assert r.headers.get('X-Frame-Options') == 'DENY'
        assert r.headers.get('Cache-Control') == 'no-store'
        assert 'default-src' in (r.headers.get('Content-Security-Policy') or '')
        assert r.headers.get('Server') == 'WeightGuard-Local'
    for bad_path in ['/launch_weightguard.py', '/../config/courier-rules.json']:
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{port}{bad_path}', timeout=3)
            raise AssertionError(f'{bad_path} should fail')
        except urllib.error.HTTPError as e:
            assert e.code == 404
    req = urllib.request.Request(f'http://127.0.0.1:{port}/index.html', headers={'Host': 'evil.attacker.com'})
    try:
        urllib.request.urlopen(req, timeout=3)
        raise AssertionError('spoof host should fail')
    except urllib.error.HTTPError as e:
        assert e.code == 403
    print('SRV_OK')
finally:
    srv.shutdown()
    srv.server_close()
`;
  const py = execFileSync('python', ['-c', script], { encoding: 'utf8' });
  assert.match(py, /SRV_OK/);
});
