/**
 * WeightGuard v1.2 — Polite Tier 1–3 Escalation & Hub-Proof Demand Letters
 * (PP07, PP08, PP17) plus Printable Weight Freeze 6-Photo SKU Checklist (PP10, PP35).
 *
 * Uses verified public escalation contacts from config/courier-rules.json.
 * Never accuses any carrier of fraud; focuses on factual verification & hub proof.
 */

import { formatINR } from './csv.mjs';
import { DEFAULT_COURIER_RULES } from './rules.mjs';

export function getEscalationContacts(providerKey) {
  const p = DEFAULT_COURIER_RULES.providers[providerKey];
  if (p?.escalation_contacts) {
    return {
      tier1: p.escalation_contacts.rejected_or_auto_accepted_weight_disputes || '',
      tier2: p.escalation_contacts.escalation_manager || '',
      tier3: p.escalation_contacts.grievance_nodal_officer || '',
      channelNote: 'Verified from public Shiprocket docs (confirm current contact in your active panel before emailing).',
    };
  }
  if (providerKey === 'delhivery') {
    return {
      tier1: 'Delhivery One panel → Billing → closed claim → "Need Help?"',
      tier2: 'Assigned Key Account Manager (if B2C contract account)',
      tier3: 'Delhivery Grievance Officer (listed on delhivery.com)',
      channelNote: 'No public generic weight-desk email verified for Delhivery; use in-panel escalation first.',
    };
  }
  return {
    tier1: 'Carrier/aggregator support desk in your active seller panel',
    tier2: 'Account Manager / Escalation Desk',
    tier3: 'Grievance / Nodal Officer (published on carrier website)',
    channelNote: 'Verify exact escalation contacts in your signed contract or portal.',
  };
}

/**
 * Generate a polite, factual escalation letter demanding hub profiler/sorter proof images
 * when a dispute was auto-accepted, expired by ambiguity, or rejected without scan evidence.
 */
export function generateEscalationLetter(row, stage = 'tier1', evidenceMatch = null) {
  const contacts = getEscalationContacts(row.provider);
  const toLine = stage === 'tier3' ? contacts.tier3 : stage === 'tier2' ? contacts.tier2 : contacts.tier1;
  const stageLabel =
    stage === 'tier3'
      ? 'Grievance / Nodal Officer Escalation'
      : stage === 'tier2'
        ? 'Escalation Manager Review Request'
        : 'Weight Desk Re-Review & Hub Proof Request';

  const dimsText = row.dims
    ? `${row.dims.lengthCm} × ${row.dims.breadthCm} × ${row.dims.heightCm} cm`
    : 'Not available in CSV (please share hub scan dimensions)';
  const amtText =
    row.candidateDisputeInr !== null ? formatINR(row.candidateDisputeInr) : 'Amount unavailable (verify debit note)';
  const files = evidenceMatch?.files || [];
  const proofList =
    files.length > 0
      ? files.map((f) => `- ${f.name} [${f.typeLabel}] (${f.humanVerified ? 'human verified' : 'pending content check'})`)
      : ['- [Attach sealed scale photo with visible AWB, L×B×H tape photos, and/or continuous packing video]'];

  return [
    `To: ${toLine}`,
    `Subject: [${stageLabel}] AWB ${row.awb || row.primaryId} — Request for Hub Scan Image & Weight Re-Verification`,
    '',
    `Hello Team,`,
    '',
    `I am requesting a factual re-review of the weight billing adjustment on AWB ${row.awb || row.primaryId}${row.orderId ? ` (Order ID: ${row.orderId})` : ''}${row.existingClaimId ? ` / Ticket ${row.existingClaimId}` : ''}.`,
    '',
    `Summary of Recorded Values:`,
    `- Courier / Service: ${row.courier}${row.service ? ` (${row.service})` : ''}`,
    `- Packed Dead Weight: ${row.totalPackedWeightG !== null ? `${row.totalPackedWeightG} g` : 'N/A'}`,
    `- Packed Dimensions: ${dimsText}`,
    `- Expected Slab (divisor ${row.divisor}, step ${row.slabStepG} g): ${row.expectedSlabG !== null ? `${row.expectedSlabG} g` : 'N/A'}`,
    `- Courier Charged Weight: ${row.chargedWeightG !== null ? `${row.chargedWeightG} g` : 'N/A'}`,
    `- Disputed / Held Amount: ${amtText}`,
    `- Current Lifecycle State: ${row.lifecycleState}`,
    '',
    `Specific Request:`,
    `1. Please share the courier hub's original weighing-scale / dimensioner / sorter image clearly displaying AWB ${row.awb || row.primaryId} and the measured weight or L×B×H.`,
    `2. Please re-verify the charge against the attached pre-dispatch documentation and applicable courier rule (${row.isFlyerEligible ? 'confirmed flyer/polybag ≤ 1 kg dead-weight rule' : `divisor ${row.divisor}, ${row.slabStepG} g slab`}).`,
    `3. If the deduction is upheld, please specify in writing the exact measured value and policy clause relied upon.`,
    '',
    `Attached / Ready Seller Evidence:`,
    ...proofList,
    '',
    `Thank you for your time and fair review.`,
    '',
    `Regards,`,
    `[Your Name / Store Name]`,
    `[Registered Account Email / Phone]`,
    '',
    `---`,
    `Routing note: ${contacts.channelNote}`,
  ].join('\n');
}

/**
 * PP10 & PP35 — Build a printable 1-page Shiprocket Weight Freeze & Packing-Bench Photo Checklist
 * prioritizing the Top N repeat-offender SKUs from the audit.
 */
export function buildWeightFreezeChecklist(repeatSkus = [], maxSkus = 10) {
  const top = (repeatSkus || []).slice(0, maxSkus);
  const lines = [
    'WEIGHTGUARD — PRINTABLE WEIGHT FREEZE & PACKING-BENCH PHOTO SOP',
    '================================================================',
    '',
    'PART A: SHIPROCKET WEIGHT FREEZE REQUIREMENTS (Verified Public SOP)',
    'For EACH priority SKU below, capture and upload:',
    '  [ ] 1 clear product image (unpacked item)',
    '  [ ] 5 final sealed-package images showing:',
    '        - Length measurement with visible tape/scale',
    '        - Breadth/Width measurement with visible tape/scale',
    '        - Height measurement with visible tape/scale',
    '        - Actual dead weight on calibrated digital scale',
    '        - Sealed final parcel (flat polybag flap taped tightly!)',
    'Note: Verify exact current upload slots inside Shiprocket > Weight Management > Weight Freeze.',
    '',
    'PART B: DAILY 10-SECOND PACKING-BENCH EVIDENCE RULE (For High-Risk SKUs)',
    '  [ ] Zero digital scale before placing sealed parcel',
    '  [ ] Ensure AWB sticker is legible in the SAME frame as scale readout',
    '  [ ] Name file with exact AWB (e.g. 1234567890_scale.jpg, 1234567890_dim.jpg)',
    '  [ ] Record packaging type (flyer/polybag vs rigid box) in SKU Master',
    '  [ ] For flyers/polybags: tape down loose flaps so laser scanners do not misread air gaps',
    '',
    'PART C: PRIORITY SKUs TO FREEZE / DOCUMENT FIRST',
    '----------------------------------------------------------------',
  ];

  if (top.length === 0) {
    lines.push('  (Run an audit first to auto-rank your highest-risk repeat SKUs.)');
  } else {
    top.forEach((s, i) => {
      lines.push(
        `  ${i + 1}. [ ] SKU: ${s.sku}  |  Discrepancies: ${s.discrepancies}/${s.total}  |  Missing dims: ${s.missingDims}  |  ₹ at risk: ${formatINR(s.amountAtRisk)}`
      );
      lines.push('         [ ] Product pic   [ ] L pic   [ ] B pic   [ ] H pic   [ ] Scale wt   [ ] Sealed pack');
    });
  }
  lines.push('');
  lines.push('Generated locally by WeightGuard — Zero uploads.');
  return lines.join('\n');
}
