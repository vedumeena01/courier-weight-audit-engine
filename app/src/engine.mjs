/**
 * WeightGuard — Deterministic Weight Audit Engine, Explainable Discrepancy Detector,
 * Financial Rollup (zero double-counting), Prevention Engine & Pre-Shipment Calculator.
 *
 * Pure ES module (Node 20+ and browsers, zero external dependencies).
 * Financial decisions are 100% deterministic. Statistical anomaly checks are strictly
 * advisory (LOW CONFIDENCE / MANUAL REVIEW) and never replace exact formulas.
 * Never accuses any courier of fraud.
 */

import {
  autoMapHeaders,
  detectWeightUnit,
  parseDimensionsTriplet,
  parsePercentNumber,
  parseStrictNumber,
  parseWeightToGrams,
} from './csv.mjs';
import { evaluateDeadline } from './deadlines.mjs';
import { DEFAULT_COURIER_RULES, normalizeHolidays, resolveProviderRule, resolveServiceDivisor } from './rules.mjs';
import { detectBillingAnomalies } from './reconcile.mjs';
import { PRE_CLAIM_STATES } from './disputes.mjs';

const EPS = 1e-6;

export const CLASSIFICATIONS = Object.freeze({
  HIGH: 'HIGH CONFIDENCE',
  MEDIUM: 'MEDIUM CONFIDENCE',
  LOW: 'LOW CONFIDENCE',
  MANUAL: 'MANUAL REVIEW',
  INSUFFICIENT: 'INSUFFICIENT DATA',
  NONE: 'NO DISCREPANCY',
});

export const FLYER_TYPES = new Set([
  'flyer',
  'polybag',
  'poly bag',
  'poly-bag',
  'pouch',
  'courier bag',
  'mailer',
  'tamper proof bag',
  'tamper-proof bag',
]);

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round3(n) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

export function isFlyerPackaging(rawType) {
  const norm = String(rawType || '').trim().toLowerCase();
  if (!norm) return false;
  if (FLYER_TYPES.has(norm)) return true;
  return /\b(flyer|poly\s*-?\s*bag|courier\s*bag)\b/.test(norm);
}

/**
 * Ceiling-round weight in grams to billing slab with minimum weight floor.
 * Includes floating-point epsilon guard so exact 1000g never rounds to 1500g.
 */
export function roundToBillingSlab(weightG, minWeightG = 500, slabStepG = 500) {
  if (typeof weightG !== 'number' || !Number.isFinite(weightG) || weightG <= 0) {
    return null;
  }
  const minW = Number.isFinite(minWeightG) && minWeightG > 0 ? minWeightG : 500;
  const step = Number.isFinite(slabStepG) && slabStepG > 0 ? slabStepG : 500;
  const floored = Math.max(weightG, minW);
  return Math.ceil((floored - 1e-6) / step) * step;
}

export function computeVolumetricGrams(lengthCm, breadthCm, heightCm, divisor = 5000) {
  if (![lengthCm, breadthCm, heightCm, divisor].every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    return null;
  }
  const kg = (lengthCm * breadthCm * heightCm) / divisor;
  return Math.round(kg * 1e9) / 1e6; // Clean precision to 0.000001 g
}

export function buildSkuIndex(skuTable, mapping = null) {
  const map = new Map();
  if (!skuTable || !Array.isArray(skuTable.rows)) return map;
  const m = mapping || autoMapHeaders(skuTable.headers, {
    sku: ['sku', 'sku code', 'item sku', 'product sku'],
    dead_weight: ['dead weight', 'dead weight (g)', 'dead weight (kg)', 'weight', 'weight (g)', 'weight (kg)', 'product weight', 'unit weight'],
    packaging_weight: ['packaging weight', 'packaging weight (g)', 'box weight', 'tare weight'],
    length_cm: ['length', 'length (cm)', 'length cm', 'l (cm)', 'l'],
    breadth_cm: ['breadth', 'width', 'breadth (cm)', 'width (cm)', 'b (cm)', 'w (cm)', 'b'],
    height_cm: ['height', 'height (cm)', 'height cm', 'h (cm)', 'h'],
    packaging_type: ['packaging type', 'package type', 'pack type'],
  });
  const dwUnit = detectWeightUnit(m.dead_weight || '');
  const pwUnit = detectWeightUnit(m.packaging_weight || '') || 'g';

  const duplicateSkus = [];
  for (const row of skuTable.rows) {
    const sku = String(row[m.sku] || '').trim();
    if (!sku) continue;
    const skuKey = sku.toLowerCase();
    if (map.has(skuKey)) {
      duplicateSkus.push(sku);
    }
    const dw = parseWeightToGrams(row[m.dead_weight], dwUnit || 'g');
    const pw = parseWeightToGrams(row[m.packaging_weight], pwUnit);
    map.set(skuKey, {
      sku,
      deadWeightG: dw.grams !== null && dw.grams > 0 ? dw.grams : null,
      packagingWeightG: pw.grams !== null && pw.grams >= 0 ? pw.grams : 0,
      lengthCm: parseStrictNumber(row[m.length_cm]),
      breadthCm: parseStrictNumber(row[m.breadth_cm]),
      heightCm: parseStrictNumber(row[m.height_cm]),
      packagingType: String(row[m.packaging_type] || '').trim(),
    });
  }
  Object.defineProperty(map, 'duplicateSkus', { value: duplicateSkus, enumerable: false });
  return map;
}

export function buildRateCardList(rateTable, mapping = null) {
  if (!rateTable || !Array.isArray(rateTable.rows)) return [];
  const m = mapping || autoMapHeaders(rateTable.headers, {
    courier: ['courier', 'courier name', 'carrier', 'provider'],
    service: ['service', 'service type', 'mode'],
    zone: ['zone', 'billing zone'],
    base_weight_g: ['base weight (g)', 'base weight', 'base_weight_g', 'min weight (g)', 'min_weight_g'],
    base_charge_inr: ['base charge', 'base charge (inr)', 'base_charge_inr', 'base rate', 'base freight'],
    addl_slab_g: ['addl slab (g)', 'addl_slab_g', 'slab step (g)', 'additional weight (g)', 'step (g)'],
    addl_charge_inr: ['addl charge', 'addl charge (inr)', 'addl_charge_inr', 'additional rate', 'step rate'],
    divisor: ['divisor', 'volumetric divisor', 'vol divisor'],
    min_weight_g: ['min weight (g)', 'min_weight_g', 'minimum weight (g)'],
    fuel_surcharge_pct: ['fuel surcharge pct', 'fuel_surcharge_pct', 'fuel %', 'fsc %', 'fuel surcharge %', 'fuel surcharge'],
    rto_multiplier: ['rto multiplier', 'rto_multiplier'],
    cod_fee_inr: ['cod fee', 'cod fee (inr)', 'cod_fee_inr', 'cod charge', 'cod charges'],
    gst_pct: ['gst %', 'gst pct', 'gst_pct', 'tax %', 'gst'],
  });
  const baseUnit = detectWeightUnit(m.base_weight_g || '') || 'g';
  const slabUnit = detectWeightUnit(m.addl_slab_g || '') || 'g';
  const minUnit = detectWeightUnit(m.min_weight_g || '') || baseUnit;

  const list = [];
  const seenKeys = new Set();
  const duplicateKeys = [];
  for (const row of rateTable.rows) {
    const baseW = parseWeightToGrams(row[m.base_weight_g], baseUnit).grams;
    const baseC = parseStrictNumber(row[m.base_charge_inr]);
    if (baseW === null || baseW <= 0 || baseC === null || baseC < 0) continue;
    const addlW = parseWeightToGrams(row[m.addl_slab_g], slabUnit).grams || baseW;
    const addlC = parseStrictNumber(row[m.addl_charge_inr]);
    const minW = parseWeightToGrams(row[m.min_weight_g], minUnit).grams || baseW;
    const div = parseStrictNumber(row[m.divisor]);
    const fscRaw = parsePercentNumber(row[m.fuel_surcharge_pct]);
    const fsc = fscRaw !== null && fscRaw >= 0 ? fscRaw : 0;
    const rtoMult = parseStrictNumber(row[m.rto_multiplier]);
    const codFee = parseStrictNumber(row[m.cod_fee_inr]) || 0;
    const gstRaw = parsePercentNumber(row[m.gst_pct]);
    const gstPct = gstRaw !== null && gstRaw >= 0 ? gstRaw : 0;

    const courier = String(row[m.courier] || '').trim().toLowerCase();
    const service = String(row[m.service] || '').trim().toLowerCase();
    const zone = String(row[m.zone] || '').trim().toLowerCase();
    const keySig = `${courier}|${service}|${zone}`;
    if (seenKeys.has(keySig)) duplicateKeys.push(keySig);
    else seenKeys.add(keySig);

    list.push({
      courier,
      service,
      zone,
      baseWeightG: baseW,
      baseChargeInr: baseC,
      addlSlabG: addlW > 0 ? addlW : baseW,
      addlChargeInr: addlC !== null && addlC >= 0 ? addlC : baseC,
      divisor: div !== null && div > 0 ? div : null,
      minWeightG: minW > 0 ? minW : baseW,
      fuelSurchargePct: fsc,
      rtoMultiplier: rtoMult !== null && rtoMult >= 0 ? rtoMult : 1,
      codFeeInr: codFee >= 0 ? codFee : 0,
      gstPct,
    });
  }
  Object.defineProperty(list, 'duplicateKeys', { value: duplicateKeys, enumerable: false });
  return list;
}

export function matchRateCard(rateCards, courier, service, zone) {
  if (!Array.isArray(rateCards) || rateCards.length === 0) return null;
  const c = String(courier || '').trim().toLowerCase();
  const s = String(service || '').trim().toLowerCase();
  const z = String(zone || '').trim().toLowerCase();

  let best = null;
  let bestScore = -1;
  for (const rc of rateCards) {
    if (rc.courier && rc.courier !== c && !c.includes(rc.courier) && !rc.courier.includes(c)) continue;
    if (rc.zone && rc.zone !== z) continue;
    if (rc.service && rc.service !== s && !s.includes(rc.service)) continue;
    const score = (rc.courier ? 4 : 0) + (rc.service ? 2 : 0) + (rc.zone ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = rc;
    }
  }
  return best;
}

export function calculateChargeBreakdown(slabWeightG, rateCard, { isRto = false, includeCod = false } = {}) {
  if (!rateCard || !Number.isFinite(slabWeightG) || slabWeightG <= 0) return null;
  const extraG = Math.max(0, slabWeightG - rateCard.baseWeightG);
  const extraSlabs = extraG > 1e-9 ? Math.ceil((extraG - 1e-9) / rateCard.addlSlabG) : 0;
  let freight = rateCard.baseChargeInr + extraSlabs * rateCard.addlChargeInr;
  if (isRto && rateCard.rtoMultiplier > 0) {
    freight *= rateCard.rtoMultiplier;
  }
  const baseFreightInr = round2(freight);
  const fscInr = round2(freight * (rateCard.fuelSurchargePct / 100));
  const codFeeInr = includeCod && rateCard.codFeeInr > 0 ? round2(rateCard.codFeeInr) : 0;
  const taxableBaseInr = round2(freight + fscInr + codFeeInr);
  const gstInr = rateCard.gstPct > 0 ? round2(taxableBaseInr * (rateCard.gstPct / 100)) : 0;
  return {
    baseFreightInr,
    fscInr,
    codFeeInr,
    taxableBaseInr,
    gstInr,
    totalInr: round2(taxableBaseInr + gstInr),
  };
}

export function calculateChargeFromRateCard(slabWeightG, rateCard, opts = {}) {
  const bd = calculateChargeBreakdown(slabWeightG, rateCard, opts);
  return bd ? bd.totalInr : null;
}

function parseBoolFlag(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === 'y' || s === 'rto';
}

function computeMedian(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function mapTrackerState(claimStatusRaw, claimIdRaw) {
  const s = String(claimStatusRaw || '').trim().toLowerCase();
  if (s) {
    if (s.includes('close')) return 'Closed';
    if (s.includes('recover')) return 'Recovered';
    if (s.includes('credit')) return 'Credit issued';
    if (s.includes('accept') || s.includes('approv')) return 'Accepted';
    if (s.includes('reject') || s.includes('declin')) return 'Rejected';
    if (s.includes('escalat')) return 'Escalated';
    if (s.includes('review')) return 'Under review';
    if (s.includes('submit') || s.includes('active') || s.includes('open claim') || s.includes('pending')) {
      return 'Submitted';
    }
  }
  if (String(claimIdRaw || '').trim()) return 'Submitted';
  return 'Detected';
}

/**
 * Main audit runner. Deterministic calculations, zero mutation of input tables.
 */
export function auditShipments({
  table,
  mapping = null,
  skuIndex = new Map(),
  rateCards = [],
  rulesConfig = DEFAULT_COURIER_RULES,
  trackerOverrides = {},
  defaultProvider = 'generic',
  defaultWeightUnit = 'auto',
  nowMs = Date.now(),
  holidays = null,
  excludeSaturdays = null,
}) {
  if (!table || !Array.isArray(table.rows)) {
    throw new Error('Shipment table with rows[] is required.');
  }
  const colMap = mapping || autoMapHeaders(table.headers);
  const activeHolidays = holidays !== null ? holidays : normalizeHolidays(rulesConfig);
  const activeExSat =
    excludeSaturdays !== null
      ? excludeSaturdays
      : typeof rulesConfig.exclude_saturdays === 'boolean'
        ? rulesConfig.exclude_saturdays
        : false;

  // Detect header-declared weight units once.
  const appliedHeaderUnit =
    defaultWeightUnit !== 'auto' ? defaultWeightUnit : detectWeightUnit(colMap.applied_weight || '');
  const deadHeaderUnit =
    defaultWeightUnit !== 'auto' ? defaultWeightUnit : detectWeightUnit(colMap.dead_weight || '');
  const chargedHeaderUnit =
    defaultWeightUnit !== 'auto' ? defaultWeightUnit : detectWeightUnit(colMap.charged_weight || '');
  const packHeaderUnit = detectWeightUnit(colMap.packaging_weight || '') || 'g';

  const seenAwbCount = new Map();
  const seenChargeKeys = new Map();
  const awbPrimaryIdx = new Map();
  const results = [];
  const skuMeasurements = new Map(); // For advisory outlier check on identical SKU+packaging
  const invalidRows = [];

  for (let i = 0; i < table.rows.length; i++) {
    const raw = table.rows[i];
    const sourceRow = raw.__sourceRow || i + 2;
    const get = (field) => {
      const h = colMap[field];
      return h ? String(raw[h] ?? '').trim() : '';
    };

    const awb = get('awb');
    const orderId = get('order_id');
    const shipmentId = get('shipment_id');
    const primaryId = awb || orderId || shipmentId || `ROW-${sourceRow}`;
    const baseKey = awb ? `AWB:${awb}` : orderId ? `ORD:${orderId}:${sourceRow}` : `ROW:${sourceRow}`;
    const priorAwbCount = awb ? seenAwbCount.get(awb) || 0 : 0;
    const key = awb && priorAwbCount > 0 ? `${baseKey}#R${sourceRow}` : baseKey;

    const provider = get('provider') || defaultProvider;
    const courier = get('courier') || provider;
    const service = get('service');
    const zone = get('zone');
    const skuRaw = get('sku');
    const qtyRaw = get('quantity');
    const pkgCountRaw = get('package_count');
    const status = get('status');
    const isRto = parseBoolFlag(get('rto_flag')) || /\brto\b/i.test(status);

    const providerRule = resolveProviderRule(rulesConfig, provider, courier);
    const rateCard = matchRateCard(rateCards, courier, service, zone);

    const svcDiv = resolveServiceDivisor(providerRule, courier, service);
    const divisor = (rateCard && rateCard.divisor) || svcDiv.divisor || 5000;
    const minWeightG = (rateCard && rateCard.minWeightG) || providerRule.min_weight_g || 500;
    const slabStepG = (rateCard && rateCard.addlSlabG) || providerRule.slab_step_g || 500;
    const divisorSource = rateCard && rateCard.divisor ? 'rate_card' : svcDiv.source;

    const reasons = [];
    const dataWarnings = [];
    if (awb && /^\d+(?:\.\d+)?[eE]\+\d+$/.test(awb)) {
      dataWarnings.push(`AWB "${awb}" appears to be in Excel scientific notation — leading/trailing digits may already be lost; re-export as text CSV.`);
    }
    if (divisorSource === 'service_override_fedex_surface' && !service) {
      dataWarnings.push('FedEx service column is blank — assumed Surface divisor 4500. Verify whether shipment was Air/Priority (5000).');
    }

    // Quantity & multi-package parsing
    const qtyParsed = qtyRaw ? parseStrictNumber(qtyRaw) : 1;
    const quantity = qtyParsed !== null && Number.isInteger(qtyParsed) && qtyParsed >= 1 ? qtyParsed : 1;
    if (qtyRaw && (qtyParsed === null || !Number.isInteger(qtyParsed) || qtyParsed < 1)) {
      dataWarnings.push(`Invalid quantity "${qtyRaw}" — defaulted to 1 for preview; review manually.`);
    }
    const pkgCountParsed = pkgCountRaw ? parseStrictNumber(pkgCountRaw) : 1;
    const packageCount =
      pkgCountParsed !== null && Number.isInteger(pkgCountParsed) && pkgCountParsed >= 1 ? pkgCountParsed : 1;
    const isMultiPackage = packageCount > 1;
    const isMultiSku = skuRaw.includes(',') || skuRaw.includes(';') || skuRaw.includes('|');

    // SKU lookup (only single SKU auto-joined; multi-SKU summed when format "SKU1:2;SKU2:1" or SKU list)
    let skuDeadWeightG = null;
    let skuPackWeightG = 0;
    let skuDims = null;
    let skuPackType = '';
    if (skuRaw) {
      if (!isMultiSku) {
        const hit = skuIndex.get(skuRaw.toLowerCase());
        if (hit) {
          skuDeadWeightG = hit.deadWeightG !== null ? hit.deadWeightG * quantity : null;
          skuPackWeightG = hit.packagingWeightG || 0;
          if (quantity === 1 && hit.lengthCm > 0 && hit.breadthCm > 0 && hit.heightCm > 0) {
            skuDims = { lengthCm: hit.lengthCm, breadthCm: hit.breadthCm, heightCm: hit.heightCm };
          } else if (quantity > 1 && hit.lengthCm > 0) {
            dataWarnings.push('Multiple SKU quantity: SKU single-unit dimensions were NOT blindly summed. Provide actual packed dimensions.');
          }
          skuPackType = hit.packagingType || '';
        }
      } else {
        // Multi-SKU: sum dead weights if every SKU is found; never blindly sum dimensions or guess invalid qty.
        const tokens = skuRaw.split(/[;,|]/).map((t) => t.trim()).filter(Boolean);
        let sumW = 0;
        let maxPackW = 0;
        let allFound = tokens.length > 0;
        let badQtyToken = '';
        for (const tok of tokens) {
          const [code, qStr] = tok.split(':').map((x) => x.trim());
          const qParsed = qStr !== undefined && qStr !== '' ? parseStrictNumber(qStr) : 1;
          if (qStr !== undefined && qStr !== '' && (qParsed === null || qParsed < 0)) {
            badQtyToken = tok;
            allFound = false;
            break;
          }
          const q = qParsed !== null && qParsed >= 0 ? qParsed : 1;
          const hit = skuIndex.get(code.toLowerCase());
          if (!hit || hit.deadWeightG === null) {
            allFound = false;
            break;
          }
          sumW += hit.deadWeightG * q;
          if (hit.packagingWeightG > maxPackW) maxPackW = hit.packagingWeightG;
        }
        if (badQtyToken) {
          dataWarnings.push(`Invalid multi-SKU quantity in "${badQtyToken}" — manual verification required (never defaulted silently).`);
        } else if (allFound) {
          skuDeadWeightG = sumW;
          skuPackWeightG = maxPackW;
        }
        dataWarnings.push('Multi-SKU package: individual SKU dimensions were NOT blindly added. Actual packed dimensions required.');
      }
    }

    const packagingType = get('packaging_type') || skuPackType;
    const isFlyer = isFlyerPackaging(packagingType);

    // Weight parsing with explicit kg/g detection
    const appliedParsed = parseWeightToGrams(get('applied_weight'), appliedHeaderUnit);
    const deadParsed = parseWeightToGrams(get('dead_weight'), deadHeaderUnit);
    const chargedParsed = parseWeightToGrams(get('charged_weight'), chargedHeaderUnit);
    const packParsed = parseWeightToGrams(get('packaging_weight'), packHeaderUnit);

    let hasInvalidNegativeWeight = false;
    let hasAmbiguousWeightUnit = false;
    const resolveGrams = (parsed, label) => {
      if (parsed.grams === null) return null;
      if (parsed.grams < 0) {
        hasInvalidNegativeWeight = true;
        dataWarnings.push(`Negative ${label} (${parsed.raw}) rejected.`);
        invalidRows.push({ sourceRow, awb: primaryId, reason: `Negative ${label}` });
        return null;
      }
      if (parsed.unit === 'ambiguous') {
        hasAmbiguousWeightUnit = true;
        dataWarnings.push(`Ambiguous weight unit for ${label} "${parsed.raw}" (header omits g/kg). Select Weight Unit override before disputing.`);
        return null;
      }
      return parsed.grams;
    };

    const appliedWeightG = resolveGrams(appliedParsed, 'applied weight');
    const csvDeadWeightG = resolveGrams(deadParsed, 'dead weight');
    const chargedWeightG = resolveGrams(chargedParsed, 'charged weight');
    const csvPackWeightG = packParsed.grams !== null && packParsed.grams > 0 ? packParsed.grams : 0;
    const packWeightG = csvPackWeightG > 0 ? csvPackWeightG : skuPackWeightG;

    // Product dead weight + packaging weight = total packed dead weight.
    const productDeadWeightG = skuDeadWeightG !== null ? skuDeadWeightG : null;
    const totalPackedWeightG =
      csvDeadWeightG !== null
        ? csvDeadWeightG + csvPackWeightG
        : productDeadWeightG !== null
          ? productDeadWeightG + packWeightG
          : appliedWeightG;
    if (csvDeadWeightG !== null && csvPackWeightG > 0) {
      dataWarnings.push(`Added explicit CSV packaging weight (${csvPackWeightG} g) to dead weight (${csvDeadWeightG} g) => ${totalPackedWeightG} g packed. Verify CSV dead weight is product-only.`);
    }

    // Dimensions: prefer explicit packed dimensions from row, else single-unit SKU dimensions.
    let dims = null;
    let dimsSource = 'missing';
    const l = parseStrictNumber(get('length_cm'));
    const b = parseStrictNumber(get('breadth_cm'));
    const h = parseStrictNumber(get('height_cm'));
    if (l !== null && b !== null && h !== null) {
      if (l > 0 && b > 0 && h > 0) {
        dims = { lengthCm: l, breadthCm: b, heightCm: h };
        dimsSource = 'row_columns';
      } else {
        dataWarnings.push(`Invalid non-positive dimensions (${l}×${b}×${h} cm).`);
      }
    } else if (get('dimensions')) {
      const trip = parseDimensionsTriplet(get('dimensions'));
      if (trip) {
        dims = trip;
        dimsSource = 'row_triplet';
      } else {
        dataWarnings.push(`Could not parse dimensions "${get('dimensions')}".`);
      }
    } else if (skuDims) {
      dims = skuDims;
      dimsSource = 'sku_master';
    }

    const courierDims = get('charged_dimensions') ? parseDimensionsTriplet(get('charged_dimensions')) : null;
    const volumetricWeightG = dims ? computeVolumetricGrams(dims.lengthCm, dims.breadthCm, dims.heightCm, divisor) : null;
    const courierVolumetricG = courierDims
      ? computeVolumetricGrams(courierDims.lengthCm, courierDims.breadthCm, courierDims.heightCm, divisor)
      : null;

    // Flyer exception eligibility (e.g., Delhivery strictly flyer/polybag <= 1 kg)
    const flyerRule = providerRule.flyer_rule || {};
    const isFlyerEligible =
      Boolean(flyerRule.enabled) &&
      isFlyer &&
      totalPackedWeightG !== null &&
      totalPackedWeightG <= (flyerRule.max_dead_weight_g || 1000) + 1e-9;

    // Expected chargeable & billing slab
    let expectedChargeableG = null;
    if (totalPackedWeightG !== null) {
      if (isFlyerEligible) {
        // Strict flyer rule: dead weight only up to 1 kg.
        expectedChargeableG = totalPackedWeightG;
      } else if (volumetricWeightG !== null) {
        expectedChargeableG = Math.max(totalPackedWeightG, volumetricWeightG);
      } else {
        expectedChargeableG = totalPackedWeightG;
      }
    } else if (volumetricWeightG !== null) {
      expectedChargeableG = volumetricWeightG;
    }

    const expectedSlabG =
      expectedChargeableG !== null ? roundToBillingSlab(expectedChargeableG, minWeightG, slabStepG) : null;
    const appliedSlabG = appliedWeightG !== null ? roundToBillingSlab(appliedWeightG, minWeightG, slabStepG) : null;
    const chargedSlabG = chargedWeightG !== null ? roundToBillingSlab(chargedWeightG, minWeightG, slabStepG) : null;
    const weightDiffG =
      chargedWeightG !== null && expectedSlabG !== null ? round3(chargedWeightG - expectedSlabG) : null;

    // Financial fields — never fabricate amounts!
    const rawChargedAmt = parseStrictNumber(get('charged_amount'));
    const rawAppliedAmt = parseStrictNumber(get('applied_amount'));
    const rawAddlAmt = parseStrictNumber(get('additional_charge'));
    const includeCodFlag = parseBoolFlag(get('cod_flag'));

    if (rawChargedAmt !== null && rawChargedAmt < 0) {
      dataWarnings.push(`Negative charged amount (${rawChargedAmt}) excluded.`);
    }
    if (rawAddlAmt !== null && rawAddlAmt < 0) {
      dataWarnings.push(`Negative additional charge (${rawAddlAmt}) excluded.`);
    }
    if (isRto && rateCard && rateCard.rtoMultiplier === 1) {
      dataWarnings.push('RTO shipment matched a rate card with multiplier=1. Verify whether your contract charges forward + return (2×) freight.');
    }
    if (providerRule.providerKey === 'bluedart' && /surface|cft/i.test(`${courier} ${service}`) && !(rateCard && rateCard.divisor)) {
      dataWarnings.push('Blue Dart Surface/CFT note: 1 CFT = 30×30×30 cm = 27,000 cm³ = 10 kg => metric divisor is 2,700 (never divide by 27,000!). Verify contract divisor.');
    }
    if (/india\s*post|speed\s*post/i.test(`${provider} ${courier}`)) {
      const girthCheck = dims ? dims.lengthCm + 2 * (dims.breadthCm + dims.heightCm) : 0;
      if ((totalPackedWeightG && totalPackedWeightG > 35000) || (dims && (Math.max(dims.lengthCm, dims.breadthCm, dims.heightCm) > 150 || girthCheck > 300))) {
        dataWarnings.push('India Post cap check (FNPO Dec 2025): exceeds max 35 kg, 150 cm length, or 300 cm (L + girth). Verify eligibility.');
      }
    }
    if (providerRule.providerKey === 'delhivery' && totalPackedWeightG !== null && appliedWeightG !== null && totalPackedWeightG + 1 < appliedWeightG) {
      dataWarnings.push(`Delhivery claim-floor warning: claimed packed weight (${totalPackedWeightG} g) is lower than manifested/applied weight (${appliedWeightG} g). Delhivery's bulk claim portal rejects claims below manifested weight.`);
    }

    if (providerRule.providerKey === 'shiprocket' && /delhivery/i.test(courier) && isFlyer && totalPackedWeightG !== null && totalPackedWeightG <= 1000 + 1e-9) {
      dataWarnings.push('Shiprocket + Delhivery flyer note: Shiprocket has no blanket verified ≤1 kg flyer exemption — confirm directly in Shiprocket panel whether Delhivery dead-weight-only rule applies to your plan.');
    }
    if (appliedParsed.convertedFromImperial || deadParsed.convertedFromImperial || chargedParsed.convertedFromImperial) {
      dataWarnings.push('Imperial weight unit (lb/oz) converted to grams — verify converted values before filing.');
    }

    const actualChargeInr = rawChargedAmt !== null && rawChargedAmt >= 0 ? round2(rawChargedAmt) : null;
    const reportedAdditionalInr = rawAddlAmt !== null && rawAddlAmt >= 0 ? round2(rawAddlAmt) : null;
    const expectedBreakdown = rateCard && expectedSlabG !== null
      ? calculateChargeBreakdown(expectedSlabG, rateCard, { isRto, includeCod: includeCodFlag })
      : null;
    const expectedChargeFromCard = expectedBreakdown ? expectedBreakdown.totalInr : null;
    const expectedChargeInr =
      expectedChargeFromCard !== null
        ? expectedChargeFromCard
        : rawAppliedAmt !== null && rawAppliedAmt >= 0
          ? round2(rawAppliedAmt)
          : null;
    const expectedChargeSource =
      expectedChargeFromCard !== null ? 'rate_card' : rawAppliedAmt !== null && rawAppliedAmt >= 0 ? 'csv_applied' : 'unavailable';

    const estimatedBillingDiffInr =
      actualChargeInr !== null && expectedChargeInr !== null ? round2(actualChargeInr - expectedChargeInr) : null;

    // Duplicate detection (prevent double counting!) — promote valid row if earlier duplicate was corrupt.
    // Exact duplicate (same AWB + weight + amount) is excluded; different weight/amount/reversal on same AWB
    // is retained with a SEPARATE_LEDGER_ENTRY warning instead of silently erasing a real adjustment debit!
    const isRowCorrupt = hasInvalidNegativeWeight || hasAmbiguousWeightUnit || chargedWeightG === null;
    let isDuplicate = false;
    let isSeparateLedgerEntry = false;
    let duplicateReason = '';
    if (awb) {
      const chargeSig = `${awb}|${chargedWeightG ?? ''}|${reportedAdditionalInr ?? actualChargeInr ?? ''}`;
      if (priorAwbCount >= 1) {
        const primaryIdx = awbPrimaryIdx.get(awb);
        const primaryRow = primaryIdx !== undefined ? results[primaryIdx] : null;
        if (primaryRow && primaryRow.isRowCorrupt && !isRowCorrupt) {
          primaryRow.isDuplicate = true;
          primaryRow.duplicateReason = `Earlier corrupt row for AWB ${awb} demoted in favor of valid row ${sourceRow}.`;
          primaryRow.dataWarnings.push(primaryRow.duplicateReason);
          awbPrimaryIdx.set(awb, results.length);
        } else if (seenChargeKeys.has(chargeSig)) {
          isDuplicate = true;
          duplicateReason = `Duplicate AWB and identical charge entry for ${awb} (excluded from financial totals to prevent double counting).`;
        } else {
          isSeparateLedgerEntry = true;
          duplicateReason = `Repeated AWB ${awb} with DIFFERENT weight/charge (kept visible as separate ledger adjustment/reversal — verify before disputing).`;
        }
      } else {
        awbPrimaryIdx.set(awb, results.length);
      }
      seenAwbCount.set(awb, priorAwbCount + 1);
      seenChargeKeys.set(chargeSig, true);
    }

    // Lifecycle & claim state (per-row override first, then base AWB override for primary row only).
    const existingClaimStatus = get('claim_status');
    const existingClaimId = get('claim_id');
    const override = trackerOverrides[key] || (key !== baseKey ? {} : trackerOverrides[baseKey] || {});
    const lifecycleState = override.state || mapTrackerState(existingClaimStatus, existingClaimId);
    const hasActiveExistingClaim = ['Submitted', 'Under review', 'Escalated'].includes(lifecycleState);

    // Deadline calculation (IST)
    const deadline = evaluateDeadline({
      panelDeadlineRaw: get('panel_deadline'),
      discrepancyDateRaw: get('discrepancy_date'),
      deliveredDateRaw: get('delivered_date'),
      shipmentStatus: status,
      claimLifecycleState: lifecycleState,
      providerRule,
      holidays: activeHolidays,
      nowMs,
      excludeSaturdays: activeExSat,
    });

    // Suspicious 1000x unit-confusion check (g vs kg)
    const suspiciousUnitRatio =
      appliedWeightG !== null &&
      chargedWeightG !== null &&
      appliedWeightG > 0 &&
      chargedWeightG > 0 &&
      (chargedWeightG / appliedWeightG >= 800 || appliedWeightG / chargedWeightG >= 800);

    // Determine discrepancy classification with clear explainable reasons.
    let classification = CLASSIFICATIONS.NONE;
    let discrepancyType = 'NONE';
    const isGenuineVolumetric =
      !isFlyerEligible &&
      volumetricWeightG !== null &&
      totalPackedWeightG !== null &&
      volumetricWeightG > totalPackedWeightG + EPS &&
      chargedWeightG !== null &&
      expectedSlabG !== null &&
      chargedWeightG <= expectedSlabG + 1; // Matches legitimate ceiling slab!

    if (hasAmbiguousWeightUnit) {
      classification = CLASSIFICATIONS.MANUAL;
      discrepancyType = 'AMBIGUOUS_UNIT';
      reasons.push('Weight header omits g/kg unit. Choose the explicit Weight Unit override (grams or kg) and re-audit instead of guessing.');
    } else if (chargedWeightG === null) {
      classification = CLASSIFICATIONS.INSUFFICIENT;
      discrepancyType = 'MISSING_DATA';
      reasons.push('Courier charged weight is missing or invalid.');
    } else if (hasInvalidNegativeWeight) {
      classification = CLASSIFICATIONS.INSUFFICIENT;
      discrepancyType = 'INVALID_NEGATIVE_WEIGHT';
      reasons.push('Source row contained negative weight input(s); fix raw export values before evaluating discrepancies.');
    } else if (suspiciousUnitRatio) {
      classification = CLASSIFICATIONS.MANUAL;
      discrepancyType = 'UNIT_CONFUSION';
      reasons.push(
        `Applied (${appliedWeightG} g) and charged (${chargedWeightG} g) differ by ~1000× — possible grams/kilograms unit mismatch. Verify export units before disputing.`
      );
    } else if (isMultiPackage) {
      classification = CLASSIFICATIONS.MANUAL;
      discrepancyType = 'MULTI_PACKAGE';
      reasons.push(`Multi-package shipment (${packageCount} boxes). Verify combined vs per-box weights manually.`);
    } else if (dataWarnings.some((w) => w.startsWith('Invalid multi-SKU quantity'))) {
      classification = CLASSIFICATIONS.MANUAL;
      discrepancyType = 'INVALID_MULTI_SKU_QTY';
      reasons.push('Multi-SKU quantity token could not be parsed cleanly — verify item quantities manually.');
    } else if (totalPackedWeightG === null) {
      classification = CLASSIFICATIONS.INSUFFICIENT;
      discrepancyType = 'MISSING_DATA';
      reasons.push('Missing packed dead weight (no CSV dead/applied weight or matching SKU master).');
    } else if (isFlyerEligible && chargedWeightG > expectedSlabG + 1) {
      // Strictly flyer <= 1000 g charged above dead-weight slab!
      classification =
        providerRule.flyer_rule?.requires_strict_flyer_confirmation && !get('packaging_type')
          ? CLASSIFICATIONS.MEDIUM
          : CLASSIFICATIONS.HIGH;
      discrepancyType = 'FLYER_VOLUMETRIC';
      reasons.push(
        `Confirmed/mapped flyer parcel (${totalPackedWeightG} g <= ${flyerRule.max_dead_weight_g || 1000} g) was billed ${chargedWeightG} g vs expected dead-weight slab ${expectedSlabG} g. ${flyerRule.note || ''}`.trim()
      );
      if (isFlyer && totalPackedWeightG <= 1000 && providerRule.providerKey === 'delhivery') {
        dataWarnings.push('Check Delhivery manifested weight and duplicate-claim restrictions before filing.');
      }
    } else if (weightDiffG !== null && weightDiffG > 1) {
      if (dims === null) {
        // Without dimensions, courier may legitimately have applied volumetric billing!
        classification = CLASSIFICATIONS.MEDIUM;
        discrepancyType = 'MISSING_DIMENSIONS';
        reasons.push(
          `Charged ${chargedWeightG} g exceeds dead-weight slab ${expectedSlabG} g by ${weightDiffG} g, but packed L×B×H dimensions are missing (cannot rule out volumetric billing).`
        );
      } else if (dimsSource === 'sku_master' && isMultiSku) {
        classification = CLASSIFICATIONS.MANUAL;
        discrepancyType = 'MULTI_SKU';
        reasons.push('Multi-SKU parcel without actual packed dimensions; manual verification required.');
      } else {
        classification = CLASSIFICATIONS.HIGH;
        discrepancyType =
          volumetricWeightG !== null && chargedWeightG > (totalPackedWeightG || 0) && chargedWeightG > expectedSlabG
            ? 'VOLUMETRIC'
            : 'SLAB_OVERCHARGE';
        reasons.push(
          `Charged weight ${chargedWeightG} g exceeds expected billing slab ${expectedSlabG} g (packed=${totalPackedWeightG} g, vol=${volumetricWeightG !== null ? round2(volumetricWeightG) : 'N/A'} g, divisor=${divisor}, slab=${slabStepG} g) by ${weightDiffG} g.`
        );
      }
    } else if (estimatedBillingDiffInr !== null && estimatedBillingDiffInr > 1 && rateCard) {
      classification = CLASSIFICATIONS.MEDIUM;
      discrepancyType = 'RATE_CARD_MISMATCH';
      reasons.push(
        `Weight slab matches (${chargedWeightG} g ≤ ${expectedSlabG} g), but billed amount (₹${actualChargeInr}) exceeds rate-card estimate (₹${expectedChargeInr}) by ₹${estimatedBillingDiffInr}. Check zone, fuel surcharge, or RTO rules.`
      );
    } else if (isGenuineVolumetric) {
      classification = CLASSIFICATIONS.NONE;
      discrepancyType = 'LEGITIMATE_VOLUMETRIC';
      reasons.push(
        `Legitimate volumetric billing: ${dims.lengthCm}×${dims.breadthCm}×${dims.heightCm} cm ÷ ${divisor} = ${round3(volumetricWeightG / 1000)} kg, rounded up to ${round3(expectedSlabG / 1000)} kg slab. Matches charged weight ${round3(chargedWeightG / 1000)} kg.`
      );
    } else if (dims === null && !isFlyer && chargedWeightG <= (expectedSlabG ?? Infinity) + 1) {
      classification = CLASSIFICATIONS.NONE;
      discrepancyType = 'NONE';
      reasons.push('Charged weight is within expected dead-weight slab. Dimensions missing (no excess charge observed).');
    } else {
      classification = CLASSIFICATIONS.NONE;
      discrepancyType = 'NONE';
      reasons.push(`Charged weight (${chargedWeightG} g) is within expected billing slab (${expectedSlabG} g).`);
    }

    if (isDuplicate || isSeparateLedgerEntry) {
      dataWarnings.push(duplicateReason);
    }
    if (!packagingType && !isFlyer) {
      dataWarnings.push('Packaging type not specified (flyer/polybag exception cannot be checked).');
    }
    if (divisorSource === 'default_assumed' || providerRule.divisor_varies_by_service) {
      dataWarnings.push(`Volumetric divisor ${divisor} (${divisorSource}) — verify service-specific divisor in courier contract.`);
    }

    // Track for advisory statistical outlier scan (same SKU + packaging + courier)
    if (!isDuplicate && skuRaw && !isMultiSku && chargedWeightG !== null && chargedWeightG > 0) {
      const grp = `${skuRaw.toLowerCase()}|${packagingType.toLowerCase()}|${courier.toLowerCase()}`;
      if (!skuMeasurements.has(grp)) skuMeasurements.set(grp, []);
      skuMeasurements.get(grp).push({ index: i, chargedWeightG });
    }

    const billingFlags = detectBillingAnomalies({
      status,
      billedZone: zone,
      expectedZone: get('expected_zone'),
      rtoChargeInr: parseStrictNumber(get('rto_charge')),
      fuelSurchargeInr: parseStrictNumber(get('fuel_surcharge')),
      odaChargeInr: parseStrictNumber(get('oda_charge')),
      handlingFeeInr: parseStrictNumber(get('handling_fee')),
      gstInr: parseStrictNumber(get('gst_amount')),
      freightBaseInr: expectedBreakdown ? expectedBreakdown.baseFreightInr : expectedChargeInr,
      taxableBaseInr: expectedBreakdown ? expectedBreakdown.taxableBaseInr : expectedChargeInr,
      rateCard,
    });
    for (const bf of billingFlags) {
      dataWarnings.push(`[${bf.code}] ${bf.reason}`);
      if (classification === CLASSIFICATIONS.NONE) {
        if (bf.severity === 'HIGH') {
          classification = CLASSIFICATIONS.HIGH;
          discrepancyType = bf.code;
          reasons.push(bf.reason);
        } else if (bf.severity === 'MEDIUM') {
          classification = CLASSIFICATIONS.MEDIUM;
          discrepancyType = bf.code;
          reasons.push(bf.reason);
        } else {
          classification = CLASSIFICATIONS.LOW;
          discrepancyType = bf.code;
          reasons.push(bf.reason);
        }
      }
    }

    // Choose disputable rupee value strictly without fabricating or double-counting.
    const candidateDisputeInr =
      reportedAdditionalInr !== null
        ? reportedAdditionalInr
        : estimatedBillingDiffInr !== null && estimatedBillingDiffInr > 0
          ? estimatedBillingDiffInr
          : null;

    const approvedInr =
      override.approvedInr !== undefined && Number.isFinite(override.approvedInr)
        ? round2(override.approvedInr)
        : ['Accepted', 'Credit issued', 'Recovered'].includes(lifecycleState) && candidateDisputeInr !== null
          ? candidateDisputeInr
          : 0;
    const recoveredInr =
      override.recoveredInr !== undefined && Number.isFinite(override.recoveredInr)
        ? round2(override.recoveredInr)
        : lifecycleState === 'Recovered' && approvedInr > 0
          ? approvedInr
          : 0;
    if (recoveredInr > 0 && candidateDisputeInr !== null && recoveredInr > candidateDisputeInr * 1.18 + 1) {
      dataWarnings.push(`Tracker sanity warning: recovered amount ₹${recoveredInr.toFixed(2)} exceeds expected disputed amount ₹${candidateDisputeInr.toFixed(2)} (+18% GST buffer) — verify credit note.`);
    }
    if (recoveredInr > 0 && approvedInr === 0) {
      dataWarnings.push(`Tracker sanity warning: recovered amount ₹${recoveredInr.toFixed(2)} recorded while Approved amount is ₹0.00.`);
    }

    results.push({
      key,
      sourceRow,
      awb,
      orderId,
      shipmentId,
      primaryId,
      provider: providerRule.providerKey,
      providerDisplay: providerRule.display_name || provider,
      courier,
      service,
      zone,
      sku: skuRaw,
      quantity,
      packageCount,
      isMultiPackage,
      isMultiSku,
      packagingType,
      isFlyer,
      isFlyerEligible,
      isRto,
      status,
      appliedWeightG,
      csvDeadWeightG,
      productDeadWeightG,
      packagingWeightG: packWeightG,
      totalPackedWeightG,
      dims,
      dimsSource,
      courierDims,
      divisor,
      divisorSource,
      minWeightG,
      slabStepG,
      volumetricWeightG: volumetricWeightG !== null ? round2(volumetricWeightG) : null,
      courierVolumetricG: courierVolumetricG !== null ? round2(courierVolumetricG) : null,
      expectedChargeableG: expectedChargeableG !== null ? round2(expectedChargeableG) : null,
      expectedSlabG,
      appliedSlabG,
      chargedWeightG,
      chargedSlabG,
      weightDiffG,
      actualChargeInr,
      expectedChargeInr,
      expectedChargeSource,
      reportedAdditionalInr,
      estimatedBillingDiffInr,
      candidateDisputeInr,
      approvedInr,
      recoveredInr,
      isDuplicate,
      isSeparateLedgerEntry,
      isRowCorrupt,
      duplicateReason,
      hasActiveExistingClaim,
      existingClaimId,
      existingClaimStatus,
      lifecycleState,
      deadline,
      classification,
      discrepancyType,
      billingFlags,
      reasons,
      dataWarnings,
      statisticalOutlier: false,
      notes: get('notes'),
    });
  }

  // Advisory statistical anomaly detection (MAD around median for identical SKU+packaging+courier, n>=5).
  // Strictly advisory: bumps NO DISCREPANCY -> LOW CONFIDENCE (never overwrites deterministic HIGH/MEDIUM).
  for (const group of skuMeasurements.values()) {
    if (group.length < 5) continue;
    const vals = group.map((x) => x.chargedWeightG);
    const med = computeMedian(vals);
    const absDevs = vals.map((v) => Math.abs(v - med));
    const mad = computeMedian(absDevs) || 0;
    const threshold = Math.max(med * 0.25, mad * 3.5, 250);
    for (const item of group) {
      if (item.chargedWeightG - med > threshold) {
        const row = results[item.index];
        row.statisticalOutlier = true;
        row.dataWarnings.push(
          `Advisory outlier: ${item.chargedWeightG} g vs peer median ${round2(med)} g for same SKU/packaging/courier (n=${group.length}).`
        );
        if (row.classification === CLASSIFICATIONS.NONE) {
          row.classification = CLASSIFICATIONS.LOW;
          row.discrepancyType = 'STATISTICAL_OUTLIER';
          row.reasons.push(
            `Advisory statistical anomaly only: courier weight ${item.chargedWeightG} g exceeds median ${round2(med)} g across ${group.length} identical-SKU shipments. Verify physically before filing.`
          );
        }
      }
    }
  }

  // A fair charge has nothing to dispute, so it must not carry a dispute amount (the hold stays in
  // reportedAdditionalInr). Runs after the outlier check, which can still turn a row into a finding.
  // Rows with a claim already filed keep the amount for the tracker totals.
  for (const row of results) {
    if (row.classification === CLASSIFICATIONS.NONE && PRE_CLAIM_STATES.has(row.lifecycleState)) {
      row.candidateDisputeInr = null;
    }
  }

  // Compute non-double-counted financial & operational aggregates.
  const financials = {
    reported_additional_inr: 0,
    estimated_billing_diff_inr: 0,
    potentially_disputable_inr: 0,
    submitted_claim_inr: 0,
    approved_inr: 0,
    actual_recovered_inr: 0,
    missing_amount_discrepancies: 0,
  };

  const counts = {
    total: results.length,
    duplicates: 0,
    discrepancies: 0,
    high: 0,
    medium: 0,
    low: 0,
    manual: 0,
    insufficient: 0,
    noDiscrepancy: 0,
    expiring24h: 0,
    expiring48h: 0,
    expiring5d: 0,
    expired: 0,
    submitted: 0,
    approved: 0,
    recovered: 0,
    uncertainDeadline: 0,
  };

  const byCourier = new Map();
  const bySku = new Map();
  const weightBuckets = { '≤0.5kg': 0, '0.5–1kg': 0, '1–2kg': 0, '2–5kg': 0, '>5kg': 0, 'Missing': 0 };

  for (const r of results) {
    if (r.isDuplicate) {
      counts.duplicates += 1;
      continue; // Excluded from aggregates to prevent double counting!
    }

    if (r.chargedWeightG === null) weightBuckets.Missing += 1;
    else if (r.chargedWeightG <= 500) weightBuckets['≤0.5kg'] += 1;
    else if (r.chargedWeightG <= 1000) weightBuckets['0.5–1kg'] += 1;
    else if (r.chargedWeightG <= 2000) weightBuckets['1–2kg'] += 1;
    else if (r.chargedWeightG <= 5000) weightBuckets['2–5kg'] += 1;
    else weightBuckets['>5kg'] += 1;

    if (r.reportedAdditionalInr !== null) financials.reported_additional_inr += r.reportedAdditionalInr;
    if (r.estimatedBillingDiffInr !== null && r.estimatedBillingDiffInr > 0) {
      financials.estimated_billing_diff_inr += r.estimatedBillingDiffInr;
    }

    if (r.classification === CLASSIFICATIONS.HIGH) counts.high += 1;
    else if (r.classification === CLASSIFICATIONS.MEDIUM) counts.medium += 1;
    else if (r.classification === CLASSIFICATIONS.LOW) counts.low += 1;
    else if (r.classification === CLASSIFICATIONS.MANUAL) counts.manual += 1;
    else if (r.classification === CLASSIFICATIONS.INSUFFICIENT) counts.insufficient += 1;
    else counts.noDiscrepancy += 1;

    const isFinding =
      r.classification === CLASSIFICATIONS.HIGH ||
      r.classification === CLASSIFICATIONS.MEDIUM ||
      r.classification === CLASSIFICATIONS.LOW;
    if (isFinding) {
      counts.discrepancies += 1;
      if (r.candidateDisputeInr === null) financials.missing_amount_discrepancies += 1;
    }

    const canDispute =
      (r.classification === CLASSIFICATIONS.HIGH || r.classification === CLASSIFICATIONS.MEDIUM) &&
      r.deadline.bucket !== 'EXPIRED' &&
      !r.hasActiveExistingClaim &&
      !['Submitted', 'Under review', 'Accepted', 'Credit issued', 'Recovered', 'Closed'].includes(r.lifecycleState);

    if (canDispute && r.candidateDisputeInr !== null) {
      financials.potentially_disputable_inr += r.candidateDisputeInr;
    }

    if (['Submitted', 'Under review', 'Escalated'].includes(r.lifecycleState)) {
      counts.submitted += 1;
      if (r.candidateDisputeInr !== null) financials.submitted_claim_inr += r.candidateDisputeInr;
    }
    if (['Accepted', 'Credit issued', 'Recovered'].includes(r.lifecycleState)) {
      counts.approved += 1;
      financials.approved_inr += r.approvedInr;
    }
    if (r.lifecycleState === 'Recovered') {
      counts.recovered += 1;
      financials.actual_recovered_inr += r.recoveredInr;
    }

    // A dispute deadline only matters when there is something to dispute.
    if (r.classification === CLASSIFICATIONS.NONE && PRE_CLAIM_STATES.has(r.lifecycleState)) {
      // Fair charge: not counted.
    } else if (r.deadline.bucket === 'EXPIRING_24H') counts.expiring24h += 1;
    else if (r.deadline.bucket === 'EXPIRING_48H') counts.expiring48h += 1;
    else if (r.deadline.bucket === 'EXPIRING_5D') counts.expiring5d += 1;
    else if (r.deadline.bucket === 'EXPIRED') counts.expired += 1;
    else if (r.deadline.bucket === 'UNCERTAIN') counts.uncertainDeadline += 1;

    const ck = r.courier || 'Unknown';
    if (!byCourier.has(ck)) {
      byCourier.set(ck, { courier: ck, total: 0, discrepancies: 0, high: 0, amountAtRisk: 0 });
    }
    const cAgg = byCourier.get(ck);
    cAgg.total += 1;
    if (isFinding) {
      cAgg.discrepancies += 1;
      if (r.classification === CLASSIFICATIONS.HIGH) cAgg.high += 1;
      if (r.candidateDisputeInr !== null) cAgg.amountAtRisk += r.candidateDisputeInr;
    }

    if (r.sku) {
      const sk = r.sku;
      if (!bySku.has(sk)) {
        bySku.set(sk, { sku: sk, total: 0, discrepancies: 0, amountAtRisk: 0, missingDims: 0, missingPackType: 0 });
      }
      const sAgg = bySku.get(sk);
      sAgg.total += 1;
      if (isFinding) {
        sAgg.discrepancies += 1;
        if (r.candidateDisputeInr !== null) sAgg.amountAtRisk += r.candidateDisputeInr;
      }
      if (!r.dims) sAgg.missingDims += 1;
      if (!r.packagingType) sAgg.missingPackType += 1;
    }
  }

  for (const k of Object.keys(financials)) {
    if (k.endsWith('_inr')) financials[k] = round2(financials[k]);
  }

  const courierSummary = Array.from(byCourier.values())
    .map((c) => ({ ...c, amountAtRisk: round2(c.amountAtRisk), ratePct: c.total ? round2((c.discrepancies / c.total) * 100) : 0 }))
    .sort((a, b) => b.amountAtRisk - a.amountAtRisk || b.discrepancies - a.discrepancies);

  const skuSummary = Array.from(bySku.values())
    .filter((s) => s.discrepancies > 0 || s.missingDims > 0)
    .map((s) => ({ ...s, amountAtRisk: round2(s.amountAtRisk) }))
    .sort((a, b) => b.discrepancies - a.discrepancies || b.amountAtRisk - a.amountAtRisk);

  const recommendations = buildPreventionRecommendations({ results, counts, courierSummary, skuSummary, rateCardsCount: rateCards.length });

  return {
    rows: results,
    counts,
    financials,
    courierSummary,
    skuSummary,
    weightBuckets,
    invalidRows,
    recommendations,
    mappingUsed: colMap,
    auditedAtIst: new Date(nowMs + 330 * 60 * 1000).toISOString().replace('Z', '+05:30'),
  };
}

/**
 * Prevention Engine — actionable evidence-based recommendations from audited rows.
 */
export function buildPreventionRecommendations({ results, counts, courierSummary, skuSummary, rateCardsCount }) {
  const recs = [];

  if (counts.expiring24h + counts.expiring48h > 0) {
    recs.push({
      priority: 'HIGH',
      category: 'Deadline Protection',
      title: `Prioritize ${counts.expiring24h + counts.expiring48h} dispute(s) expiring within 48 hours`,
      detail: 'Verify packing proof and submit manually in the seller panel before auto-accept windows close.',
    });
  }

  const topSku = skuSummary.find((s) => s.discrepancies >= 2);
  if (topSku) {
    recs.push({
      priority: 'HIGH',
      category: 'SKU Master Correction',
      title: `Audit physical weight & box dimensions for SKU "${topSku.sku}"`,
      detail: `${topSku.discrepancies} discrepancy finding(s) recorded across ${topSku.total} shipments. Re-weigh with packaging and confirm whether a smaller mailer/box drops a slab.`,
    });
  }

  const missingDimsCount = results.filter((r) => !r.isDuplicate && r.dims === null).length;
  if (missingDimsCount > 0) {
    recs.push({
      priority: 'MEDIUM',
      category: 'Dimension Capture',
      title: `Record packed L×B×H for ${missingDimsCount} shipment(s) missing dimensions`,
      detail: 'Without actual packed dimensions, legitimate volumetric billing cannot be ruled out — lowering dispute confidence.',
    });
  }

  const missingPackCount = results.filter((r) => !r.isDuplicate && !r.packagingType).length;
  if (missingPackCount > 0) {
    recs.push({
      priority: 'MEDIUM',
      category: 'Packaging Classification',
      title: `Tag flyer/polybag vs box for ${missingPackCount} shipment(s)`,
      detail: 'Identifying strictly flyer/polybag parcels ≤ 1 kg lets you check applicable dead-weight rules where offered by your courier.',
    });
  }

  if (rateCardsCount === 0) {
    recs.push({
      priority: 'LOW',
      category: 'Rate Card Verification',
      title: 'Upload your contract rate card CSV to compute expected rupee charges',
      detail: 'Without a rate card or CSV charge column, WeightGuard shows "Amount unavailable" instead of estimating rupee impact.',
    });
  }

  const topCourier = courierSummary.find((c) => c.total >= 5 && c.ratePct >= 20);
  if (topCourier) {
    recs.push({
      priority: 'MEDIUM',
      category: 'Courier Monitoring',
      title: `Review measurement variance on ${topCourier.courier} (${topCourier.ratePct}% finding rate)`,
      detail: `${topCourier.discrepancies} of ${topCourier.total} shipments were flagged for review. Compare against alternative partners on your highest-risk SKUs.`,
    });
  }

  if (counts.duplicates > 0) {
    recs.push({
      priority: 'LOW',
      category: 'Data Hygiene',
      title: `${counts.duplicates} duplicate AWB row(s) excluded from financial totals`,
      detail: 'Check whether repeated rows represent duplicate export lines or separate RTO/weight-adjustment ledger entries.',
    });
  }

  return recs;
}

/**
 * Pre-Shipment Slab-Trap Calculator — warns sellers BEFORE dispatch when a parcel
 * barely crosses a volumetric or dead-weight billing slab.
 */
export function calculatePreShipment({
  deadWeightG,
  packagingWeightG = 0,
  lengthCm = 0,
  breadthCm = 0,
  heightCm = 0,
  packagingType = 'box',
  divisor = 5000,
  slabStepG = 500,
  minWeightG = 500,
  ratePerSlabInr = null,
}) {
  if (!Number.isFinite(deadWeightG) || deadWeightG <= 0) {
    throw new RangeError('Dead weight must be a positive number in grams.');
  }
  if (!Number.isFinite(packagingWeightG) || packagingWeightG < 0) {
    throw new RangeError('Packaging weight cannot be negative.');
  }
  if (!Number.isFinite(lengthCm) || !Number.isFinite(breadthCm) || !Number.isFinite(heightCm) || lengthCm < 0 || breadthCm < 0 || heightCm < 0) {
    throw new RangeError('Box dimensions (L, B, H) cannot be negative.');
  }
  if (!Number.isFinite(divisor) || divisor <= 0) {
    throw new RangeError('Volumetric divisor must be a positive number.');
  }
  if (!Number.isFinite(slabStepG) || slabStepG <= 0 || !Number.isFinite(minWeightG) || minWeightG <= 0) {
    throw new RangeError('Slab step and minimum weight must be positive numbers in grams.');
  }
  const packG = Number.isFinite(packagingWeightG) && packagingWeightG >= 0 ? packagingWeightG : 0;
  const totalDeadG = deadWeightG + packG;
  const isFlyer = isFlyerPackaging(packagingType);
  const hasDims = lengthCm > 0 && breadthCm > 0 && heightCm > 0;
  const volumetricG = hasDims ? computeVolumetricGrams(lengthCm, breadthCm, heightCm, divisor) : null;
  const flyerApplies = isFlyer && totalDeadG <= 1000 + 1e-9;
  const chargeableG = flyerApplies ? totalDeadG : Math.max(totalDeadG, volumetricG || 0);
  const slabG = roundToBillingSlab(chargeableG, minWeightG, slabStepG);
  const lowerSlabG = slabG > minWeightG ? slabG - slabStepG : null;
  const overageG = lowerSlabG !== null ? round2(chargeableG - lowerSlabG) : 0;
  const nearTrap = lowerSlabG !== null && overageG > 0 && overageG <= Math.max(100, slabStepG * 0.2);

  const warnings = [];
  if (nearTrap) {
    warnings.push(
      `Slab-trap warning: parcel is only ${overageG} g over the ${lowerSlabG} g slab, pushing billing to ${slabG} g. Reducing packaging by ${overageG} g (or trimming box volume) could save one full slab.`
    );
  }
  if (!flyerApplies && volumetricG !== null && volumetricG > totalDeadG) {
    warnings.push(
      `Volumetric weight (${round2(volumetricG)} g) exceeds dead weight (${round2(totalDeadG)} g). Consider tighter box dimensions or a flyer/polybag if product safety allows.`
    );
  }
  if (isFlyer && totalDeadG > 1000) {
    warnings.push('Flyer parcel exceeds 1,000 g dead weight — flyer dead-weight-only cap may not apply.');
  }

  return {
    totalDeadG: round2(totalDeadG),
    volumetricG: volumetricG !== null ? round2(volumetricG) : null,
    flyerApplies,
    chargeableG: round2(chargeableG),
    slabG,
    lowerSlabG,
    overageG,
    nearTrap,
    estimatedExtraSlabInr: nearTrap && Number.isFinite(ratePerSlabInr) && ratePerSlabInr > 0 ? round2(ratePerSlabInr) : null,
    warnings,
  };
}
