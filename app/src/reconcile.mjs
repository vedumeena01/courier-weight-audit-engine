/**
 * WeightGuard v1.2 — Billing anomaly extensions (Zone Mismatch PP15,
 * RTO-on-Delivered PP30, Surcharge/FSC/ODA/GST Drift PP31), Flat-Zone
 * Break-Even Comparator (PP24), and Local 3-Hop COD Remittance Reconciler (PP28).
 *
 * Pure ES module, zero external deps, zero fabricated numbers.
 */

import { autoMapHeaders, parseStrictNumber } from './csv.mjs';
import { roundToBillingSlab } from './engine.mjs';

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const ZONE_RANK_RE = /^z(?:one)?\s*([a-z0-9])$/i;
const ZONE_ORDER = Object.freeze({
  a: 1, '1': 1, local: 1, intra: 1,
  b: 2, '2': 2, regional: 2,
  c: 3, '3': 3, metro: 3,
  d: 4, '4': 4, roi: 4, 'rest of india': 4,
  e: 5, '5': 5, special: 5, 'north east': 5, ne: 5, jk: 5,
  f: 6, '6': 6,
});

export function normalizeZoneLabel(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getZoneRank(z) {
  const norm = normalizeZoneLabel(z);
  if (!norm) return null;
  if (norm in ZONE_ORDER) return ZONE_ORDER[norm];
  const m = norm.match(ZONE_RANK_RE);
  if (m && m[1] in ZONE_ORDER) return ZONE_ORDER[m[1]];
  return null;
}

/**
 * Deterministic check for extra billing discrepancies beyond dead/volumetric weight:
 * - PP15: Zone mismatch (billed zone != expected/declared zone)
 * - PP30: RTO freight billed on forward-Delivered shipment
 * - PP31: Surcharge drift (GST > 18%, FSC > rate card %, unexpected ODA/handling fee)
 */
export function detectBillingAnomalies({
  status = '',
  billedZone = '',
  expectedZone = '',
  rtoChargeInr = null,
  fuelSurchargeInr = null,
  odaChargeInr = null,
  handlingFeeInr = null,
  gstInr = null,
  freightBaseInr = null,
  taxableBaseInr = null,
  rateCard = null,
  isOdaExpected = false,
}) {
  const flags = [];
  const statusNorm = String(status || '').toLowerCase();
  const isForwardDelivered =
    statusNorm.includes('delivered') &&
    !statusNorm.includes('undelivered') &&
    !/\b(?:rto|return(?:ed)?\s+(?:to\s+origin|delivered)|reverse)\b/.test(statusNorm);

  // 1. PP15 — Zone Mismatch
  const bNorm = normalizeZoneLabel(billedZone);
  const eNorm = normalizeZoneLabel(expectedZone);
  if (bNorm && eNorm && bNorm !== eNorm) {
    const bRank = getZoneRank(bNorm);
    const eRank = getZoneRank(eNorm);
    const higher = bRank !== null && eRank !== null ? bRank > eRank : true;
    flags.push({
      code: 'ZONE_MISMATCH',
      severity: higher ? 'MEDIUM' : 'LOW',
      reason: higher
        ? `Billed zone "${billedZone}" differs from expected zone "${expectedZone}" — verify origin/destination pincode matrix.`
        : `Billed zone "${billedZone}" differs from expected zone "${expectedZone}" (lower/alternate tier; verify contract).`,
    });
  }

  // 2. PP30 — RTO Freight Billed on Forward-Delivered Shipment
  if (isForwardDelivered && typeof rtoChargeInr === 'number' && Number.isFinite(rtoChargeInr) && rtoChargeInr > 0) {
    flags.push({
      code: 'RTO_ON_DELIVERED',
      severity: 'HIGH',
      reason: `Shipment status is forward Delivered, yet RTO charge of ₹${round2(rtoChargeInr).toFixed(2)} is present. Verify whether this is an erroneous return debit.`,
      amountInr: round2(rtoChargeInr),
    });
  }

  // 3. PP31 — Hidden Surcharge / FSC / ODA / GST Drift
  // GST is benchmarked against pre-tax taxableBaseInr (base freight + FSC + COD), NOT tax-inclusive total!
  const gstBase = typeof taxableBaseInr === 'number' && taxableBaseInr > 0 ? taxableBaseInr : freightBaseInr;
  if (typeof gstInr === 'number' && gstInr > 0 && typeof gstBase === 'number' && gstBase > 0) {
    const effGstPct = (gstInr / gstBase) * 100;
    const expectedGst = rateCard?.gstPct > 0 ? rateCard.gstPct : 18;
    if (effGstPct > expectedGst + 1.5) {
      flags.push({
        code: 'SURCHARGE_DRIFT',
        severity: 'MEDIUM',
        reason: `GST ₹${round2(gstInr).toFixed(2)} is ${round2(effGstPct)}% of pre-tax freight base ₹${round2(gstBase).toFixed(2)} (exceeds ${expectedGst}% benchmark). Check tax base / compounding.`,
      });
    }
  }
  if (
    rateCard &&
    typeof fuelSurchargeInr === 'number' &&
    fuelSurchargeInr > 0 &&
    typeof freightBaseInr === 'number' &&
    freightBaseInr > 0
  ) {
    const effFscPct = (fuelSurchargeInr / freightBaseInr) * 100;
    if (effFscPct > rateCard.fuelSurchargePct + 1.0) {
      flags.push({
        code: 'SURCHARGE_DRIFT',
        severity: 'MEDIUM',
        reason: `Fuel surcharge ₹${round2(fuelSurchargeInr).toFixed(2)} (${round2(effFscPct)}%) exceeds rate-card FSC (${rateCard.fuelSurchargePct}%).`,
      });
    }
  }
  if (!isOdaExpected && typeof odaChargeInr === 'number' && odaChargeInr > 0) {
    flags.push({
      code: 'SURCHARGE_DRIFT',
      severity: 'LOW',
      reason: `ODA / remote-area surcharge ₹${round2(odaChargeInr).toFixed(2)} billed — verify destination pincode against carrier ODA list.`,
      amountInr: round2(odaChargeInr),
    });
  }
  if (typeof handlingFeeInr === 'number' && handlingFeeInr > 0) {
    flags.push({
      code: 'SURCHARGE_DRIFT',
      severity: 'LOW',
      reason: `Additional handling/accessorial fee ₹${round2(handlingFeeInr).toFixed(2)} billed — confirm against signed rate card.`,
      amountInr: round2(handlingFeeInr),
    });
  }

  return flags;
}

/**
 * PP24 — Compare slab-based courier pricing vs flat-zone pricing (e.g. Shadowfax 360-style)
 * across common parcel weight tiers to find exact break-even weight.
 */
export function compareFlatZoneBreakEven({
  slabBaseInr = 45,
  slabAddlInr = 35,
  slabStepG = 500,
  minWeightG = 500,
  flatZoneRateInr = 85,
  flatZoneCapG = 2000,
  weightsG = [500, 1000, 1500, 2000, 2500],
}) {
  if (![slabBaseInr, slabAddlInr, slabStepG, minWeightG, flatZoneRateInr, flatZoneCapG].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new Error('All pricing comparison inputs must be finite non-negative numbers.');
  }
  const rows = weightsG.map((w) => {
    const slabG = roundToBillingSlab(w, minWeightG, slabStepG);
    const extraG = Math.max(0, slabG - minWeightG);
    const extraSlabs = extraG > 1e-9 ? Math.ceil((extraG - 1e-9) / slabStepG) : 0;
    const slabCostInr = round2(slabBaseInr + extraSlabs * slabAddlInr);
    const eligible = w <= flatZoneCapG;
    const flatCostInr = eligible ? round2(flatZoneRateInr) : null;
    const savingsWithFlatInr = eligible ? round2(slabCostInr - flatCostInr) : null;
    return {
      weightG: w,
      slabG,
      slabCostInr,
      flatCostInr,
      savingsWithFlatInr,
      recommendation: !eligible
        ? `Exceeds ${flatZoneCapG} g flat-zone cap`
        : savingsWithFlatInr > 0
          ? `Flat saves ₹${savingsWithFlatInr.toFixed(2)}`
          : savingsWithFlatInr < 0
            ? `Slab saves ₹${Math.abs(savingsWithFlatInr).toFixed(2)}`
            : 'Break-even (₹0.00 diff)',
    };
  });
  const breakEvenRow = rows.find((r) => r.savingsWithFlatInr !== null && r.savingsWithFlatInr >= 0) || null;
  return {
    rows,
    breakEvenWeightG: breakEvenRow ? breakEvenRow.weightG : null,
  };
}

/**
 * PP28 & PP30 — Local 3-hop COD remittance shortfall reconciler.
 * Joins optional Orders CSV (expected COD) against Remittance CSV (payout + deductions)
 * by AWB / Order ID with zero uploads and strict non-double-counting.
 */
export function reconcileCodRemittance({ ordersTable, remittanceTable, toleranceInr = 1.0 }) {
  if (!ordersTable || !Array.isArray(ordersTable.rows) || !remittanceTable || !Array.isArray(remittanceTable.rows)) {
    throw new Error('Both Orders table and COD Remittance table are required.');
  }
  const om = autoMapHeaders(ordersTable.headers, {
    awb: ['awb', 'awb code', 'awb number', 'waybill', 'tracking number'],
    order_id: ['order id', 'channel order id', 'client order id', 'reference id'],
    cod_amount: ['cod amount', 'order value', 'collectible amount', 'collectable amount', 'cod payable', 'cod collectible', 'invoice value', 'amount'],
    status: ['status', 'shipment status', 'delivery status', 'order status'],
    payment_mode: ['payment mode', 'payment method', 'order type', 'payment'],
  });
  const rm = autoMapHeaders(remittanceTable.headers, {
    awb: ['awb', 'awb code', 'awb number', 'waybill', 'tracking number'],
    order_id: ['order id', 'channel order id', 'client order id', 'reference id'],
    remitted: ['remitted amount', 'remittance amount', 'remitted', 'payout amount', 'net payout', 'net remittance', 'settled amount'],
    freight: ['freight deducted', 'freight charge', 'freight', 'shipping charge', 'shipping charges', 'forward freight'],
    cod_fee: ['cod fee', 'cod charge', 'cod charges', 'cod collection fee', 'cod handling fee'],
    rto_fee: ['rto fee', 'rto charge', 'rto charges', 'return freight', 'rto deducted'],
    dispute_hold: ['dispute hold', 'weight hold', 'weight discrepancy', 'hold amount', 'other deduction', 'adjustment'],
    utr: ['utr', 'utr number', 'payout ref', 'settlement id'],
    payout_date: ['payout date', 'remittance date', 'settlement date', 'utr date'],
  });

  const remByKey = new Map();
  const remByOrderId = new Map();
  const warnings = [];
  for (const row of remittanceTable.rows) {
    const awb = String(row[rm.awb] || '').trim();
    const orderId = String(row[rm.order_id] || '').trim();
    const k = awb ? `AWB:${awb}` : orderId ? `ORD:${orderId}` : '';
    if (!k) continue;
    const rawRemitted = parseStrictNumber(row[rm.remitted]) ?? 0;
    let freight = parseStrictNumber(row[rm.freight]) ?? 0;
    let codFee = parseStrictNumber(row[rm.cod_fee]) ?? 0;
    let rtoFee = parseStrictNumber(row[rm.rto_fee]) ?? 0;
    let disputeHold = parseStrictNumber(row[rm.dispute_hold]) ?? 0;
    const rec = {
      awb,
      orderId,
      remitted: rawRemitted,
      freight,
      codFee,
      rtoFee,
      disputeHold,
      utr: String(row[rm.utr] || '').trim(),
      payoutDate: String(row[rm.payout_date] || '').trim(),
    };
    if (remByKey.has(k)) {
      const isReversal = rec.remitted < 0 || rec.freight < 0 || rec.codFee < 0 || rec.rtoFee < 0 || rec.disputeHold < 0;
      const prev = remByKey.get(k);
      if (isReversal) {
        prev.duplicateCount = Math.max(1, prev.duplicateCount - 1);
      } else {
        prev.duplicateCount += 1;
      }
      prev.freight += rec.freight;
      prev.remitted += rec.remitted;
      prev.codFee += rec.codFee;
      prev.rtoFee += rec.rtoFee;
      prev.disputeHold += rec.disputeHold;
    } else {
      // Standalone negative fees without a prior debit row must not inflate expected net COD!
      if (freight < 0) {
        warnings.push(`Negative freight (${freight}) on ${awb || orderId} clamped to 0 for standalone row.`);
        rec.freight = 0;
      }
      if (codFee < 0) {
        warnings.push(`Negative COD fee (${codFee}) on ${awb || orderId} clamped to 0 for standalone row.`);
        rec.codFee = 0;
      }
      if (rtoFee < 0) {
        warnings.push(`Negative RTO fee (${rtoFee}) on ${awb || orderId} clamped to 0 for standalone row.`);
        rec.rtoFee = 0;
      }
      if (disputeHold < 0) {
        warnings.push(`Negative dispute hold (${disputeHold}) on ${awb || orderId} clamped to 0 for standalone row.`);
        rec.disputeHold = 0;
      }
      const entry = { ...rec, duplicateCount: 1 };
      remByKey.set(k, entry);
      if (orderId && !remByOrderId.has(orderId)) {
        remByOrderId.set(orderId, { key: k, entry });
      }
    }
  }

  const findings = [];
  let totalExpectedCodInr = 0;
  let totalRemittedInr = 0;
  let totalShortfallInr = 0;
  let unremittedCount = 0;
  let rtoOnDeliveredCount = 0;
  const matchedKeys = new Set();
  const seenOrderKeys = new Set();
  const duplicateOrderIds = [];

  for (const row of ordersTable.rows) {
    const awb = String(row[om.awb] || '').trim();
    const orderId = String(row[om.order_id] || '').trim();
    const mode = String(row[om.payment_mode] || '').trim().toLowerCase();
    if (mode && mode.includes('prepaid')) continue;

    const status = String(row[om.status] || '').trim();
    const statusNorm = status.toLowerCase();
    const isDelivered =
      statusNorm.includes('delivered') &&
      !statusNorm.includes('undelivered') &&
      !/\b(?:rto|return(?:ed)?\s+(?:to\s+origin|delivered)|reverse)\b/.test(statusNorm);
    const codExpected = parseStrictNumber(row[om.cod_amount]);
    if (codExpected === null || codExpected <= 0) continue;

    // Deduplicate multi-line-item orders sharing the same AWB / Order ID (prevent double counting!).
    const orderDedupKey = awb ? `AWB:${awb}` : orderId ? `ORD:${orderId}` : '';
    if (orderDedupKey) {
      if (seenOrderKeys.has(orderDedupKey)) {
        duplicateOrderIds.push(awb || orderId);
        warnings.push(`Duplicate/multi-line COD order row for ${awb || orderId} skipped to prevent double-counting.`);
        continue;
      }
      seenOrderKeys.add(orderDedupKey);
    }

    let k = '';
    let rem = null;
    if (awb && remByKey.has(`AWB:${awb}`)) {
      k = `AWB:${awb}`;
      rem = remByKey.get(k);
    } else if (orderId && remByKey.has(`ORD:${orderId}`)) {
      k = `ORD:${orderId}`;
      rem = remByKey.get(k);
    } else if (orderId && remByOrderId.has(orderId)) {
      const hit = remByOrderId.get(orderId);
      k = hit.key;
      rem = hit.entry;
    }
    if (k) matchedKeys.add(k);

    if (isDelivered) totalExpectedCodInr += codExpected;
    if (rem) totalRemittedInr += rem.remitted;

    if (isDelivered && !rem) {
      unremittedCount += 1;
      totalShortfallInr += codExpected;
      findings.push({
        awb: awb || orderId,
        orderId,
        issue: 'UNREMITTED_COD',
        expectedCodInr: round2(codExpected),
        expectedNetInr: round2(codExpected),
        remittedInr: 0,
        shortfallInr: round2(codExpected),
        reason: 'Forward Delivered COD order has no matching payout row in Remittance CSV (check settlement cycle or hold).',
      });
      continue;
    }
    if (!rem) continue;

    let rtoAccounted = 0;
    if (isDelivered && rem.rtoFee > 0) {
      rtoOnDeliveredCount += 1;
      rtoAccounted = round2(rem.rtoFee);
      findings.push({
        awb: awb || orderId,
        orderId,
        issue: 'RTO_ON_DELIVERED',
        expectedCodInr: round2(codExpected),
        expectedNetInr: round2(codExpected - rem.freight - rem.codFee - rem.disputeHold),
        remittedInr: round2(rem.remitted),
        shortfallInr: rtoAccounted,
        reason: `RTO fee ₹${rtoAccounted.toFixed(2)} deducted on a Delivered order.`,
      });
    }

    if (isDelivered) {
      const expectedNet = round2(codExpected - rem.freight - rem.codFee - rem.rtoFee - rem.disputeHold);
      const diff = round2(expectedNet - rem.remitted);
      // Include erroneous RTO fee in totalShortfallInr exactly once (no double counting!).
      const netShortfallWithoutBadRto = round2(codExpected - rem.freight - rem.codFee - rem.disputeHold - rem.remitted);
      if (diff > toleranceInr) {
        totalShortfallInr += Math.max(diff, netShortfallWithoutBadRto);
        findings.push({
          awb: awb || orderId,
          orderId,
          issue: rem.duplicateCount > 1 ? 'DUPLICATE_PAYOUT_OR_DEBIT' : 'COD_SHORTFALL',
          expectedCodInr: round2(codExpected),
          expectedNetInr: expectedNet,
          remittedInr: round2(rem.remitted),
          shortfallInr: diff,
          reason: `Expected net ₹${expectedNet.toFixed(2)} (COD ₹${codExpected.toFixed(2)} − freight/fees/hold ₹${round2(codExpected - expectedNet).toFixed(2)}), remitted ₹${rem.remitted.toFixed(2)} → shortfall ₹${diff.toFixed(2)}.`,
        });
      } else if (rtoAccounted > 0) {
        // Seller remitted net-of-RTO (diff ≈ 0), so count the erroneous RTO deduction once here.
        totalShortfallInr += Math.min(rtoAccounted, Math.max(0, netShortfallWithoutBadRto > 0 ? netShortfallWithoutBadRto : rtoAccounted));
      }
    }
  }

  return {
    summary: {
      totalOrdersMatched: matchedKeys.size,
      totalExpectedCodInr: round2(totalExpectedCodInr),
      totalRemittedInr: round2(totalRemittedInr),
      totalShortfallInr: round2(totalShortfallInr),
      unremittedCount,
      rtoOnDeliveredCount,
      duplicateOrderIds,
      duplicateRemittanceAwbs: Array.from(remByKey.values())
        .filter((v) => v.duplicateCount > 1)
        .map((v) => v.awb || v.orderId),
      warnings,
      findingCount: findings.length,
    },
    findings,
  };
}
