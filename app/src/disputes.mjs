/**
 * WeightGuard — Dispute draft preparation, official blank Delhivery template
 * preservation (strict column classifier), duplicate-claim blocker, batch
 * splitter, and 12-state Claim Lifecycle Tracker.
 *
 * Never auto-logs into or submits claims to any courier portal.
 */

import { formatINR, normalizeHeaderToken, parseCsvTable, serializeCsv } from './csv.mjs';

export const LIFECYCLE_STATES = Object.freeze([
  'Detected',
  'Reviewed',
  'Evidence incomplete',
  'Ready for submission',
  'Submitted',
  'Under review',
  'Accepted',
  'Rejected',
  'Escalated',
  'Credit issued',
  'Recovered',
  'Closed',
]);

/** States before a claim has been filed with the courier. */
export const PRE_CLAIM_STATES = new Set(['Detected', 'Reviewed', 'Evidence incomplete', 'Ready for submission']);
const ACTIVE_CLAIM_STATES = new Set(['Submitted', 'Under review', 'Escalated']);
const NON_CLAIMABLE_CLASSIFICATIONS = new Set([
  'NO DISCREPANCY',
  'INSUFFICIENT DATA',
  'MANUAL REVIEW',
  'LOW CONFIDENCE',
]);

const NON_WEIGHT_DISCREPANCY_TYPES = new Set(['RTO_ON_DELIVERED', 'ZONE_MISMATCH', 'SURCHARGE_DRIFT']);
const CLAIM_TYPE_LABELS = Object.freeze({
  RTO_ON_DELIVERED: 'RTO Billing Dispute',
  ZONE_MISMATCH: 'Zone Mismatch',
  SURCHARGE_DRIFT: 'Surcharge Review',
});

function getClaimTypeLabel(r) {
  return CLAIM_TYPE_LABELS[r.discrepancyType] || 'Weight Mismatch';
}

export function canSubmitClaim(row, { requireKnownAmount = false } = {}) {
  if (!row.awb || !String(row.awb).trim()) {
    return { allowed: false, reason: 'Missing real AWB / waybill number — cannot prepare a courier claim.' };
  }
  if (row.isDuplicate) {
    return { allowed: false, reason: 'Duplicate shipment row — resolve duplicate before preparing a claim.' };
  }
  if (NON_CLAIMABLE_CLASSIFICATIONS.has(row.classification)) {
    return {
      allowed: false,
      reason: `Row classified as "${row.classification}" — review manually before preparing a dispute claim.`,
    };
  }
  if (row.hasActiveExistingClaim && row.lifecycleState !== 'Rejected') {
    return {
      allowed: false,
      reason: `Active existing claim detected (${row.existingClaimId || row.lifecycleState}). Duplicate active claims are blocked.`,
    };
  }
  if (ACTIVE_CLAIM_STATES.has(row.lifecycleState)) {
    return { allowed: false, reason: `Claim is already in "${row.lifecycleState}" state.` };
  }
  if (row.deadline?.source === 'awaiting_delivery' || row.deadline?.source === 'rto_status_check') {
    return { allowed: false, reason: row.deadline.note || 'Delivery/RTO claim eligibility unverified.' };
  }
  if (row.provider === 'delhivery' && row.totalPackedWeightG !== null && row.appliedWeightG !== null && row.totalPackedWeightG + 1 < row.appliedWeightG) {
    return {
      allowed: false,
      reason: `Claimed weight (${row.totalPackedWeightG} g) is below manifested/applied weight (${row.appliedWeightG} g) — Delhivery bulk upload rejects claims lower than manifested weight.`,
    };
  }
  if (row.deadline?.bucket === 'EXPIRED' && row.lifecycleState !== 'Rejected') {
    return { allowed: false, reason: 'Dispute window appears expired. Verify seller panel before attempting escalation.' };
  }
  if (requireKnownAmount && (row.candidateDisputeInr === null || row.candidateDisputeInr === undefined)) {
    return { allowed: false, reason: '₹ dispute impact unavailable — attach rate card or debit note before bulk upload.' };
  }
  const warning = row.candidateDisputeInr === null || row.candidateDisputeInr === undefined
    ? 'Amount unavailable — verify ₹ impact before uploading.'
    : NON_WEIGHT_DISCREPANCY_TYPES.has(row.discrepancyType)
      ? `Non-weight claim type (${getClaimTypeLabel(row)}) — do not mix into weight-only bulk upload.`
      : undefined;
  return {
    allowed: true,
    reason: warning
      ? `Eligible for draft preparation (${warning})`
      : 'Eligible for draft preparation (confirm exact rules in seller panel).',
    ...(warning ? { warning } : {}),
  };
}

/**
 * Evidence status to show for a row. A fair charge with no claim filed needs no proof,
 * so it reads NOT_NEEDED instead of MISSING.
 */
export function getEvidenceStatus(row, evidenceMatch = null) {
  const status = evidenceMatch?.status || 'MISSING';
  if (status === 'MISSING' && row.classification === 'NO DISCREPANCY' && PRE_CLAIM_STATES.has(row.lifecycleState)) {
    return 'NOT_NEEDED';
  }
  return status;
}

const CLASS_ORDER = ['HIGH CONFIDENCE', 'MEDIUM CONFIDENCE', 'MANUAL REVIEW', 'LOW CONFIDENCE', 'INSUFFICIENT DATA', 'NO DISCREPANCY'];

/** Sort by time left. Closed windows and unknown deadlines come after open ones. */
export function compareByDeadline(a, b) {
  const rank = (r) => (r.deadline?.bucket === 'EXPIRED' ? 2 : Number.isFinite(r.deadline?.hoursRemaining) ? 0 : 1);
  return rank(a) - rank(b) || (rank(a) === 0 ? a.deadline.hoursRemaining - b.deadline.hoursRemaining : 0);
}

/** Work order: claims that can be filed now, then the rest by confidence, urgency and amount. Duplicates come last. */
export function compareByPriority(a, b) {
  const cls = (r) => {
    const i = CLASS_ORDER.indexOf(r.classification);
    return i === -1 ? CLASS_ORDER.length : i;
  };
  return (
    Number(Boolean(a.isDuplicate)) - Number(Boolean(b.isDuplicate)) ||
    Number(canSubmitClaim(b).allowed) - Number(canSubmitClaim(a).allowed) ||
    cls(a) - cls(b) ||
    compareByDeadline(a, b) ||
    (b.candidateDisputeInr ?? -1) - (a.candidateDisputeInr ?? -1)
  );
}

/**
 * Generate polite, factual, editable dispute draft text.
 * Never uses accusatory or "fraud" terminology.
 */
export function generateDisputeDraft(row, evidenceMatch = null) {
  const dimsText = row.dims
    ? `${row.dims.lengthCm} × ${row.dims.breadthCm} × ${row.dims.heightCm} cm (${row.dimsSource})`
    : 'Not supplied — please attach packed L×B×H measurements';
  const volText =
    row.volumetricWeightG !== null
      ? `${(row.volumetricWeightG / 1000).toFixed(3)} kg (${row.volumetricWeightG} g) using divisor ${row.divisor}`
      : 'Unavailable (dimensions missing)';
  const amountText =
    row.classification === 'NO DISCREPANCY'
      ? 'No dispute recommended (charges match expected billing slab)'
      : row.candidateDisputeInr !== null
        ? formatINR(row.candidateDisputeInr)
        : 'Amount unavailable (verify billed freight)';
  const ruleLine = row.isFlyerEligible
    ? `Confirmed flyer/polybag parcel ≤ 1 kg; please review against applicable dead-weight rule.`
    : `Expected chargeable weight rounded to ${row.slabStepG} g slab (minimum ${row.minWeightG} g) using divisor ${row.divisor}.`;

  const files = evidenceMatch?.files || [];
  const evidenceLines =
    files.length > 0
      ? files.map(
          (f) =>
            `- ${f.name} [${f.typeLabel}] — ${f.humanVerified ? 'Human verified' : 'Filename matched (pending content check)'}`
        )
      : ['- [Attach packed scale photo showing AWB sticker, L×B×H tape photos, and/or continuous packing video]'];

  const headerNote =
    row.classification === 'NO DISCREPANCY'
      ? ['[NOTE: WeightGuard classified this shipment as NO DISCREPANCY — do not file unless your signed contract differs.]', '']
      : [];

  return [
    ...headerNote,
    `Subject: Weight Reconciliation Review Request — AWB ${row.awb || row.primaryId}`,
    '',
    `Hello ${row.providerDisplay} / ${row.courier} Support Team,`,
    '',
    `I would like to request a manual review of the weight billing applied to shipment ${row.awb || row.primaryId}${row.orderId ? ` (Order ID: ${row.orderId})` : ''}.`,
    '',
    `Key Shipment Details:`,
    `- Declared / Applied Weight: ${row.appliedWeightG !== null ? `${row.appliedWeightG} g` : 'N/A'}`,
    `- Packed Dead Weight: ${row.totalPackedWeightG !== null ? `${row.totalPackedWeightG} g` : 'N/A'}`,
    `- Packaging Type: ${row.packagingType || 'Not specified'}`,
    `- Packed Dimensions: ${dimsText}`,
    `- Calculated Volumetric Weight: ${volText}`,
    `- Expected Billing Slab: ${row.expectedSlabG !== null ? `${row.expectedSlabG} g` : 'N/A'}`,
    `- Courier Charged Weight: ${row.chargedWeightG !== null ? `${row.chargedWeightG} g` : 'N/A'}`,
    `- Estimated Weight Difference: ${row.weightDiffG !== null ? `${row.weightDiffG} g` : 'N/A'}`,
    `- Financial Difference / Reported Hold: ${amountText}`,
    `- Rule Note: ${ruleLine}`,
    `- Assessment: ${row.classification} — ${row.reasons.join(' ')}`,
    '',
    `Supporting Evidence:`,
    ...evidenceLines,
    '',
    `Please verify the hub measurement against the attached details and share any hub scan photograph if available.`,
    '',
    `Thank you,`,
    `[Your Store Name]`,
    '',
    `---`,
    `Draft prepared locally by WeightGuard (review all values and verify panel policy before submitting).`,
  ].join('\n');
}

/**
 * Parse an official blank Delhivery bulk claim template CSV and preserve its exact headers.
 */
export function parseBlankClaimTemplate(rawCsv) {
  const table = parseCsvTable(rawCsv, { strictColumns: false });
  if (table.headers.length === 0) {
    throw new Error('Template CSV has no header columns.');
  }
  return {
    headers: table.headers,
    verifiedOfficialSchema: true,
    note: `Template imported with ${table.headers.length} exact column(s).`,
  };
}

const DEFAULT_FALLBACK_BULK_HEADERS = Object.freeze([
  'AWB',
  'Client Order ID Reference',
  'Claim Type',
  'Claim Weight (g)',
  'Length (cm)',
  'Breadth (cm)',
  'Height (cm)',
  'Remarks',
]);

/**
 * Strict template-column classifier so we NEVER corrupt manifested/charged weights,
 * order status, upload link columns, or unrelated claim-type remark columns.
 */
function mapTemplateColumnValue(header, r) {
  const raw = normalizeHeaderToken(header);
  const base = raw.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();

  // Never populate upload link/attachment/URL/image/status/date columns automatically.
  if (/\b(link|url|image|photo|video|upload|proof|attachment|status|date|zone|manifested|charged|billed|courier|hub|damage|lost|short|pilferage|fake|cod|rto)\b/.test(base)) {
    return '';
  }

  // Exact/strict AWB / Waybill identifiers.
  if (/^(custom\s+)?(awb|awb no|awb number|awb code|waybill|waybill no|waybill number)$/.test(base)) {
    return r.awb || '';
  }

  // Order ID reference columns only (never Order Status / Order Value).
  if (/^(order id|order no|order number|client order id|client order id reference|channel order id|reference id|ref order)$/.test(base)) {
    return r.orderId || '';
  }

  // Claim Type column (dynamic — never mislabels RTO/Zone/Surcharge disputes as Weight Mismatch!).
  if (/^(claim type|dispute type|issue type|type)$/.test(base)) {
    return getClaimTypeLabel(r);
  }

  // Remarks: ONLY generic remarks or explicitly weight-mismatch remarks!
  if (/\b(remark|remarks|comment|comments|note|notes|reason)\b/.test(base)) {
    if (base === 'remark' || base === 'remarks' || base === 'comment' || base === 'comments' || base === 'note' || base === 'notes' || base === 'reason' || base.includes('weight')) {
      return NON_WEIGHT_DISCREPANCY_TYPES.has(r.discrepancyType)
        ? `Review requested (${getClaimTypeLabel(r)} / ${r.classification}): ${(r.reasons || []).join(' ')}`
        : `Review requested (${r.classification}): expected slab ${r.expectedSlabG ?? 'N/A'}g vs charged ${r.chargedWeightG ?? 'N/A'}g`;
    }
    return '';
  }

  // Claimed / seller-declared weight columns ONLY (never manifested/charged/billed or remarks).
  if (/\bweight\b|\bwt\b/.test(base) && /^(claim|claimed|seller|client|correct|revised|disputed|package|gross|actual|dead|packed|declared|expected|applied)?\s*(weight|wt)$/.test(base)) {
    if (r.totalPackedWeightG === null) return '';
    const isKg = /(?:^|[\s(_/-])(?:kg|kgs|kilogram)(?:$|[\s)_/.,:-])/i.test(raw);
    return isKg ? (r.totalPackedWeightG / 1000).toFixed(3) : String(Math.round(r.totalPackedWeightG));
  }

  // Dimensions (explicit claimed/box/L/B/H columns only).
  if (/^(claim |claimed |actual |box |packed )?(length|l)$/.test(base)) {
    return r.dims ? String(r.dims.lengthCm) : '';
  }
  if (/^(claim |claimed |actual |box |packed )?(breadth|width|b|w)$/.test(base)) {
    return r.dims ? String(r.dims.breadthCm) : '';
  }
  if (/^(claim |claimed |actual |box |packed )?(height|h)$/.test(base)) {
    return r.dims ? String(r.dims.heightCm) : '';
  }

  // Every other official template column stays intentionally blank.
  return '';
}

/**
 * Export selected shipments using either an imported official blank template
 * (preserving exact header order) or a clearly marked unverified draft schema.
 */
export function buildBulkClaimCsv(rows, { template = null, maxBulkRows = 3000 } = {}) {
  const blocked = [];
  const eligible = [];

  for (const r of rows) {
    const check = canSubmitClaim(r);
    if (!check.allowed) {
      blocked.push({ key: r.key, awb: r.primaryId, reason: check.reason });
    } else {
      eligible.push(r);
    }
  }

  if (maxBulkRows && eligible.length > maxBulkRows) {
    throw new RangeError(
      `Bulk export has ${eligible.length} eligible shipments, exceeding the configured limit of ${maxBulkRows} rows. Split into smaller batches.`
    );
  }

  const headers = template?.headers?.length ? template.headers : [...DEFAULT_FALLBACK_BULK_HEADERS];
  const isVerifiedTemplate = Boolean(template?.verifiedOfficialSchema);

  const outputRows = eligible.map((r) => {
    const out = {};
    for (const h of headers) {
      out[h] = mapTemplateColumnValue(h, r);
    }
    return out;
  });

  return {
    csv: serializeCsv(headers, outputRows, { neutralizeFormulas: true }),
    headers,
    exportedCount: eligible.length,
    blocked,
    isVerifiedTemplate,
    warning: isVerifiedTemplate
      ? 'Preserves imported template headers (unrelated/courier/link columns left blank). Review every cell before manual portal upload.'
      : 'DRAFT SCHEMA ONLY — NOT verified as submission-ready. Import your official blank seller-panel template first.',
  };
}

/**
 * Auto-split eligible rows into compliant batches (e.g., Delhivery max 3,000 rows per file).
 */
export function buildBulkClaimBatches(rows, { template = null, maxBulkRows = 3000 } = {}) {
  const blocked = [];
  const eligible = [];
  for (const r of rows) {
    const check = canSubmitClaim(r);
    if (!check.allowed) blocked.push({ key: r.key, awb: r.primaryId, reason: check.reason });
    else eligible.push(r);
  }
  const chunkSize = maxBulkRows && maxBulkRows > 0 ? maxBulkRows : eligible.length || 1;
  const batches = [];
  for (let i = 0; i < eligible.length; i += chunkSize) {
    const slice = eligible.slice(i, i + chunkSize);
    batches.push({
      part: batches.length + 1,
      ...buildBulkClaimCsv(slice, { template, maxBulkRows: chunkSize }),
    });
  }
  return {
    batches,
    totalExported: eligible.length,
    blocked,
    isVerifiedTemplate: Boolean(template?.verifiedOfficialSchema),
  };
}

/**
 * Serialize & validate local claim tracker state JSON (explicit user import/export only).
 */
export function exportTrackerState(overridesMap, meta = {}) {
  return JSON.stringify(
    {
      schema_version: 1,
      exported_at: new Date().toISOString(),
      product: 'WeightGuard',
      note: 'Local claim lifecycle tracker export. Contains no automatic server sync.',
      meta,
      overrides: overridesMap || {},
    },
    null,
    2
  );
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RECOVERY_ALLOWED_STATES = new Set(['Accepted', 'Credit issued', 'Recovered', 'Closed']);

export function importTrackerState(rawJson) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Invalid tracker JSON: ${err.message}`);
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.schema_version !== 1 ||
    !parsed.overrides ||
    typeof parsed.overrides !== 'object' ||
    Array.isArray(parsed.overrides)
  ) {
    throw new Error('Unsupported tracker export format (expected schema_version 1 with overrides object).');
  }
  // Use null-prototype dictionary and block prototype-chain keys.
  const clean = Object.create(null);
  for (const [k, val] of Object.entries(parsed.overrides)) {
    if (FORBIDDEN_KEYS.has(k)) {
      throw new Error(`Rejected unsafe key "${k}" in tracker import.`);
    }
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const state = val.state || 'Detected';
    if (val.state && !LIFECYCLE_STATES.includes(val.state)) {
      throw new Error(`Invalid lifecycle state "${val.state}" for key "${k}".`);
    }
    const approvedInr =
      typeof val.approvedInr === 'number' && Number.isFinite(val.approvedInr) && val.approvedInr >= 0
        ? val.approvedInr
        : undefined;
    const recoveredInr =
      typeof val.recoveredInr === 'number' && Number.isFinite(val.recoveredInr) && val.recoveredInr >= 0
        ? val.recoveredInr
        : undefined;
    if (recoveredInr !== undefined && recoveredInr > 0 && !RECOVERY_ALLOWED_STATES.has(state)) {
      throw new Error(`Rejected tracker entry "${k}": recovered amount ₹${recoveredInr} requires Accepted/Credit issued/Recovered/Closed state (got "${state}").`);
    }
    if (recoveredInr !== undefined && approvedInr !== undefined && approvedInr > 0 && recoveredInr > approvedInr + 0.01) {
      throw new Error(`Rejected tracker entry "${k}": recovered ₹${recoveredInr} exceeds approved ₹${approvedInr}.`);
    }
    if (recoveredInr !== undefined && recoveredInr > 0 && approvedInr === 0) {
      throw new Error(`Rejected tracker entry "${k}": recovered ₹${recoveredInr} cannot be non-zero when approved amount is 0.`);
    }
    clean[k] = {
      state,
      note: typeof val.note === 'string' ? val.note : '',
      approvedInr,
      recoveredInr,
      updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : new Date().toISOString(),
    };
  }
  return clean;
}
