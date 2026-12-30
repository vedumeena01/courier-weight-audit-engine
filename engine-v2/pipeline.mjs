/**
 * WeightGuard Engine v2 — Standalone 7-Stage Traceable Verification Pipeline.
 *
 * Wraps the battle-tested deterministic primitives from app/src/ (zero duplicate
 * math!) and emits a structured, inspectable per-shipment execution trace:
 *   1. INGEST_NORMALIZE   — identifiers, units, duplicates, data quality
 *   2. RULE_RESOLUTION    — provider rule, volumetric divisor precedence, contract
 *   3. WEIGHT_SLAB_MATH   — dead + tare, volumetric, flyer <=1kg cap, slab rounding
 *   4. BILLING_ANOMALIES  — zone mismatch, RTO-on-delivered, FSC/ODA/GST drift
 *   5. DEADLINE_CLOCK     — IST working/calendar days, holidays, worst-case cutoff
 *   6. EVIDENCE_INDEX     — O(n+m) basename token match & human verification gate
 *   7. DECISION_ACTION    — final classification, missing assumptions, next_actions[]
 */

import { autoMapHeaders, guessCsvPreset, identifyPiiColumns } from '../app/src/csv.mjs';
import { DEFAULT_COURIER_RULES } from '../app/src/rules.mjs';
import { auditShipments } from '../app/src/engine.mjs';
import { matchEvidenceFiles } from '../app/src/evidence.mjs';
import { canSubmitClaim, getEvidenceStatus } from '../app/src/disputes.mjs';
import { getEscalationContacts } from '../app/src/escalation.mjs';

export const ENGINE_VERSION = '2.0.0';

/**
 * Derive a deterministic 7-stage audit trace for a single audited row.
 */
export function buildShipmentTrace(row, evidenceMatch = null, rulesConfig = DEFAULT_COURIER_RULES) {
  const assumptionsMissing = [];
  const nextActions = [];

  // Stage 1: Ingest & Normalize
  const s1Status =
    row.isRowCorrupt || row.isDuplicate
      ? 'WARN'
      : row.dataWarnings.some((w) => /Ambiguous weight unit|Invalid|Negative/i.test(w))
        ? 'WARN'
        : 'OK';
  if (row.dataWarnings.some((w) => /Ambiguous weight unit/i.test(w))) {
    assumptionsMissing.push('weight_unit_header_missing');
    nextActions.push({ code: 'SET_WEIGHT_UNIT', priority: 'P0', detail: 'Specify grams (g) or kilograms (kg) override and re-run.' });
  }
  if (row.isMultiPackage) {
    assumptionsMissing.push('per_box_weights_missing');
    nextActions.push({ code: 'VERIFY_MULTI_PACKAGE', priority: 'P1', detail: 'Confirm per-box vs combined weights and dimensions manually.' });
  }
  if (row.isDuplicate) {
    nextActions.push({ code: 'RESOLVE_DUPLICATE', priority: 'P1', detail: 'Excluded from ₹ totals to prevent double-counting; check if separate adjustment.' });
  }

  // Stage 2: Rule Resolution
  if (row.divisorSource === 'default_assumed') {
    assumptionsMissing.push('contract_divisor_unverified');
    nextActions.push({ code: 'VERIFY_DIVISOR', priority: 'P2', detail: 'Confirm signed rate-card divisor (default 5000 assumed).' });
  }
  if (row.provider === 'dtdc' || row.provider === 'bluedart' || row.provider === 'xpressbees' || row.provider === 'generic') {
    assumptionsMissing.push('carrier_policy_contract_dependent');
  }

  // Stage 3: Weight & Slab Math
  if (!row.dims && !row.isFlyerEligible) {
    assumptionsMissing.push('packed_dimensions_missing');
    nextActions.push({ code: 'ADD_PACKED_DIMS', priority: 'P1', detail: 'Supply actual sealed L×B×H (cm) before filing to rule out volumetric billing.' });
  }
  if (!row.packagingType) {
    assumptionsMissing.push('packaging_type_unconfirmed');
  }
  const s3Status =
    row.discrepancyType === 'UNIT_CONFUSION' || row.discrepancyType === 'AMBIGUOUS_UNIT' || row.discrepancyType === 'INVALID_NEGATIVE_WEIGHT'
      ? 'HOLD'
      : row.weightDiffG !== null && row.weightDiffG > 1
        ? 'FLAG'
        : 'OK';

  // Stage 4: Billing / Zone / RTO / Surcharge Anomalies
  const bfCount = row.billingFlags?.length || 0;
  if (row.expectedChargeSource === 'unavailable') {
    assumptionsMissing.push('rate_card_missing');
    nextActions.push({ code: 'ATTACH_RATE_CARD', priority: 'P2', detail: 'Upload signed rate card CSV to compute exact expected ₹ freight.' });
  }
  for (const bf of row.billingFlags || []) {
    nextActions.push({ code: `CHECK_${bf.code}`, priority: bf.severity === 'HIGH' ? 'P0' : 'P1', detail: bf.reason });
  }

  // Stage 5: IST Deadline Clock
  const dl = row.deadline || {};
  if (dl.source === 'estimated_rule') {
    assumptionsMissing.push('explicit_panel_deadline_missing');
  }
  if (dl.bucket === 'EXPIRING_24H' || dl.bucket === 'EXPIRING_48H') {
    nextActions.push({ code: 'FILE_URGENT_BEFORE_CUTOFF', priority: 'P0', detail: `Urgent window (${dl.label}): verify live countdown in panel immediately.` });
  } else if (dl.bucket === 'EXPIRED' && row.classification === 'HIGH CONFIDENCE') {
    const esc = getEscalationContacts(row.provider);
    nextActions.push({ code: 'ESCALATE_EXPIRED_TIER1', priority: 'P1', detail: `Window appears closed; use Tier-1 escalation (${esc.tier1}).` });
  }

  // Stage 6: Evidence Token Match & Human Gate
  const ev = evidenceMatch || { status: 'MISSING', files: [], allHumanVerified: false, missingWarnings: ['No evidence folder loaded.'] };
  const evStatus = getEvidenceStatus(row, ev);
  if (row.classification === 'HIGH CONFIDENCE' || row.classification === 'MEDIUM CONFIDENCE') {
    if (ev.status === 'MISSING') {
      assumptionsMissing.push('pre_dispatch_photo_missing');
      nextActions.push({ code: 'CAPTURE_OR_LOCATE_PROOF', priority: 'P0', detail: 'Locate sealed scale + AWB label + L×B×H photo (or enable Weight Freeze SOP going forward).' });
    } else if (!ev.allHumanVerified) {
      nextActions.push({ code: 'HUMAN_VERIFY_PHOTO', priority: 'P1', detail: 'Filename matched only — inspect photo sharpness and visible AWB before filing.' });
    }
  }

  // Stage 7: Final Classification & Claim Eligibility
  const elig = canSubmitClaim(row);
  if (row.classification === 'HIGH CONFIDENCE' && elig.allowed) {
    nextActions.push({ code: 'PREPARE_DISPUTE_DRAFT', priority: 'P1', detail: 'Eligible for polite dispute draft / official template export.' });
  }

  return {
    engine_version: ENGINE_VERSION,
    rule_schema_version: rulesConfig.schema_version || '1.0.0',
    row_key: row.key,
    awb: row.awb || row.primaryId,
    stages: [
      {
        stage: '1. INGEST_NORMALIZE',
        status: s1Status,
        inputs: { sourceRow: row.sourceRow, awb: row.awb || null, orderId: row.orderId || null, qty: row.quantity, packageCount: row.packageCount },
        output: { isDuplicate: row.isDuplicate, isRowCorrupt: Boolean(row.isRowCorrupt), isMultiSku: row.isMultiSku, isRto: row.isRto },
        note: row.isDuplicate ? row.duplicateReason : 'Identifier preserved as string (leading zeros safe).',
      },
      {
        stage: '2. RULE_RESOLUTION',
        status: row.divisorSource === 'default_assumed' ? 'WARN' : 'OK',
        inputs: { provider: row.provider, courier: row.courier, service: row.service || null, zone: row.zone || null },
        rule_applied: `${row.provider} (divisor=${row.divisor}, source=${row.divisorSource}, slab=${row.slabStepG}g, min=${row.minWeightG}g)`,
        output: { divisor: row.divisor, divisorSource: row.divisorSource, flyerEligible: row.isFlyerEligible },
        note: row.isFlyerEligible ? 'Confirmed flyer/polybag <= 1000g rule activated.' : 'Standard max(dead, volumetric) slab rule applied.',
      },
      {
        stage: '3. WEIGHT_SLAB_MATH',
        status: s3Status,
        inputs: { appliedG: row.appliedWeightG, deadCsvG: row.csvDeadWeightG, packTareG: row.packagingWeightG, dimsCm: row.dims, dimsSource: row.dimsSource },
        output: {
          packedDeadG: row.totalPackedWeightG,
          volumetricG: row.volumetricWeightG,
          expectedChargeableG: row.expectedChargeableG,
          expectedSlabG: row.expectedSlabG,
          chargedG: row.chargedWeightG,
          weightDiffG: row.weightDiffG,
        },
        note:
          row.expectedSlabG !== null && row.chargedWeightG !== null
            ? `Expected slab ${row.expectedSlabG}g vs charged ${row.chargedWeightG}g (diff ${row.weightDiffG}g).${row.csvDeadWeightG !== null && row.packagingWeightG > 0 && row.totalPackedWeightG === row.csvDeadWeightG ? ' (CSV dead wt treated as already packed; SKU tare not double-added.)' : ''}`
            : 'Incomplete weight/dimension inputs — see assumptions_missing.',
      },
      {
        stage: '4. BILLING_ANOMALIES',
        status: bfCount > 0 ? 'FLAG' : row.expectedChargeSource === 'unavailable' ? 'WARN' : 'OK',
        inputs: { reportedAdditionalInr: row.reportedAdditionalInr, actualChargeInr: row.actualChargeInr, expectedChargeSource: row.expectedChargeSource },
        output: {
          expectedChargeInr: row.expectedChargeInr,
          estimatedBillingDiffInr: row.estimatedBillingDiffInr,
          candidateDisputeInr: row.candidateDisputeInr,
          billingFlags: row.billingFlags || [],
        },
        note: bfCount > 0 ? `${bfCount} billing anomaly flag(s) raised.` : 'No zone/RTO-on-delivered/surcharge anomaly detected.',
      },
      {
        stage: '5. DEADLINE_CLOCK',
        status: dl.bucket === 'EXPIRED' ? 'FLAG' : dl.bucket === 'UNCERTAIN' ? 'WARN' : 'OK',
        inputs: { status: row.status, lifecycleState: row.lifecycleState },
        output: {
          bucket: dl.bucket,
          deadlineIst: dl.deadlineIst,
          calendarWorstCaseIst: dl.calendarWorstCaseDeadlineIst || null,
          hoursRemaining: dl.hoursRemaining,
          source: dl.source,
          isGuaranteed: Boolean(dl.isGuaranteed),
        },
        note: dl.note || '',
      },
      {
        stage: '6. EVIDENCE_INDEX',
        status: evStatus === 'VERIFIED_COMPLETE' || evStatus === 'NOT_NEEDED' ? 'OK' : evStatus === 'MISSING' ? 'WARN' : 'HOLD',
        inputs: { matchedFiles: ev.files?.length || 0 },
        output: { status: evStatus, allHumanVerified: Boolean(ev.allHumanVerified), files: (ev.files || []).map((f) => f.name) },
        note: evStatus === 'NOT_NEEDED' ? 'Fair charge, so no dispute evidence is needed.' : (ev.missingWarnings || []).join(' ') || 'Evidence matched and human verified.',
      },
      {
        stage: '7. DECISION_ACTION',
        status: row.classification === 'NO DISCREPANCY' ? 'OK' : row.classification === 'HIGH CONFIDENCE' ? 'FLAG' : 'HOLD',
        inputs: { claimEligible: elig.allowed, claimGateReason: elig.reason },
        output: { classification: row.classification, discrepancyType: row.discrepancyType, reasons: row.reasons },
        note: elig.allowed ? 'Draft preparation unlocked (human review required before portal upload).' : elig.reason,
      },
    ],
    assumptions_missing: Array.from(new Set(assumptionsMissing)),
    next_actions: nextActions,
    provenance: {
      verified_date: rulesConfig.verified_date || '2026-12-28',
      disclaimer: 'Deterministic rule-based verification. Never accuses carriers of fraud. Real seller exports required for final calibration.',
    },
  };
}

/**
 * Run the full standalone traceable Engine v2 over a parsed table.
 */
export function runEnginePipeline({
  table,
  mapping = null,
  skuIndex = new Map(),
  rateCards = [],
  rulesConfig = DEFAULT_COURIER_RULES,
  trackerOverrides = {},
  evidenceFiles = [],
  verifiedEvidenceKeys = new Set(),
  defaultProvider = 'generic',
  defaultWeightUnit = 'auto',
  nowMs = Date.now(),
  holidays = null,
  excludeSaturdays = null,
}) {
  const t0 = performance.now();
  const effectiveMapping = mapping || autoMapHeaders(table.headers);
  const presetGuess = guessCsvPreset(table.headers);
  const piiColumns = identifyPiiColumns(table.headers);

  const audit = auditShipments({
    table,
    mapping: effectiveMapping,
    skuIndex,
    rateCards,
    rulesConfig,
    trackerOverrides,
    defaultProvider,
    defaultWeightUnit,
    nowMs,
    holidays,
    excludeSaturdays,
  });

  const evidenceMap = matchEvidenceFiles(audit.rows, evidenceFiles, verifiedEvidenceKeys);
  const tracesByKey = new Map();
  for (const row of audit.rows) {
    tracesByKey.set(row.key, buildShipmentTrace(row, evidenceMap.get(row.key), rulesConfig));
  }
  const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    engineVersion: ENGINE_VERSION,
    elapsedMs,
    presetGuess,
    piiColumnsDetected: piiColumns,
    mappingUsed: effectiveMapping,
    ...audit,
    evidenceMap,
    tracesByKey,
  };
}
