/**
 * WeightGuard — Privacy-preserving local evidence filename matcher.
 *
 * Uses O(files + shipments) inverted alphanumeric token indexing over the file
 * BASENAME only (never matching parent folder names like `exports_2026/` or
 * `batch_100/`). Strict alphanumeric boundaries prevent short IDs (e.g. AWB
 * "1234") from falsely matching longer IDs ("123456" or "91234").
 * Filename match confirms ONLY file presence — human verification is mandatory.
 */

const VIDEO_EXTS = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'bmp']);
const DOC_EXTS = new Set(['pdf', 'txt', 'csv', 'xlsx', 'xls']);

const ALLOWED_EXTS = new Set([...VIDEO_EXTS, ...IMAGE_EXTS, ...DOC_EXTS]);
const GENERIC_PARENT_FOLDERS = new Set([
  'delhivery', 'shiprocket', 'xpressbees', 'bluedart', 'dtdc',
  'exports', 'orders', 'images', 'photos', 'videos', 'backup',
  'evidence', 'sample', 'weightguard', 'upload', 'uploads', 'claims', 'disputes',
]);
const SAFE_PREFIX_RE = /^(?:awb|ord|order|shp|shipment|img|vid)[-_]?(\d{5,})$/i;

function getBasename(p) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function getParentFolderName(p) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  if (idx <= 0) return '';
  const dir = s.slice(0, idx);
  const pIdx = Math.max(dir.lastIndexOf('/'), dir.lastIndexOf('\\'));
  return pIdx >= 0 ? dir.slice(pIdx + 1) : dir;
}

/**
 * Extract exact boundary-delimited candidate tokens from a filename basename
 * (both individual alphanumeric runs and hyphen/underscore-joined segments),
 * plus whole exact immediate parent folder name when digit-bearing and non-generic
 * (supports per-AWB folders like `batch1/777888/scale.jpg` without false `delhivery/` hits),
 * and safe prefix-stripped IDs (e.g. `AWB1234567890_scale.jpg` -> `1234567890`).
 */
function extractFilenameTokens(basename, relativePath = '') {
  const stem = basename.replace(/\.[A-Za-z0-9]{1,6}$/, '').toLowerCase();
  const tokens = new Set();
  const parent = getParentFolderName(relativePath).trim().toLowerCase();
  if (parent.length >= 6 && /^[a-z0-9_-]+$/.test(parent) && /\d/.test(parent) && !GENERIC_PARENT_FOLDERS.has(parent)) {
    tokens.add(parent);
  }
  const parts = stem.split(/[^a-z0-9]+/).filter(Boolean);
  for (const part of parts) {
    if (part.length >= 3) {
      tokens.add(part);
      const pm = part.match(SAFE_PREFIX_RE);
      if (pm) tokens.add(pm[1]);
    }
  }
  // Add contiguous pairs/triples joined by original separator for IDs like "ORD-7788" or "SHP_55_66".
  const segRe = /[a-z0-9]+(?:[-_][a-z0-9]+){1,3}/gi;
  let m;
  while ((m = segRe.exec(stem)) !== null) {
    const val = m[0].toLowerCase();
    if (val.length >= 3) tokens.add(val);
    // Also split sub-pairs so "foo_ORD-7788_scale" indexes "ord-7788".
    const subParts = val.split(/([-_]+)/);
    for (let i = 0; i < subParts.length; i += 2) {
      if (i + 2 < subParts.length) {
        const pair = subParts[i] + subParts[i + 1] + subParts[i + 2];
        if (pair.length >= 3) tokens.add(pair);
      }
      if (i + 4 < subParts.length) {
        const triple = subParts[i] + subParts[i + 1] + subParts[i + 2] + subParts[i + 3] + subParts[i + 4];
        if (triple.length >= 3) tokens.add(triple);
      }
    }
  }
  return tokens;
}

export function classifyEvidenceFile(filename) {
  const lower = String(filename || '').toLowerCase();
  const extMatch = lower.match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  // Enforce extension allowlist first so disguised files like "99887766_scale.jpg.exe" are never trusted!
  if (ext && !ALLOWED_EXTS.has(ext)) return 'suspicious_ignored';
  if (VIDEO_EXTS.has(ext)) return 'packing_video';
  if (/\b(invoice|bill|manifest|receipt|oms)\b/.test(lower) && (DOC_EXTS.has(ext) || IMAGE_EXTS.has(ext))) {
    return 'invoice_doc';
  }
  if (/scale|weight|wt|weigh|gram|kg/.test(lower)) return 'scale_photo';
  if (/dim|tape|measure|lbh|length|breadth|height|ruler|cm/.test(lower)) return 'dimension_photo';
  if (/label|awb|barcode|sticker|slip/.test(lower)) return 'label_photo';
  if (/pack|box|parcel|flyer|poly|bag|seal/.test(lower)) return 'packaging_photo';
  if (DOC_EXTS.has(ext)) return 'invoice_doc';
  if (IMAGE_EXTS.has(ext)) return 'other_evidence';
  return 'other_evidence';
}

export const EVIDENCE_TYPE_LABELS = Object.freeze({
  scale_photo: 'Scale weight photo',
  dimension_photo: 'Dimension / tape photo',
  packaging_photo: 'Packaging / flyer photo',
  label_photo: 'Shipping label / AWB photo',
  packing_video: 'Packing video',
  invoice_doc: 'Invoice / OMS document',
  other_evidence: 'Unclassified file (review type)',
  suspicious_ignored: 'Disallowed file type (ignored as proof)',
});

/**
 * Match local file descriptors ({ name, relativePath?, size? }) against audited
 * shipments using an O(files + shipments) inverted basename token index.
 */
export function matchEvidenceFiles(shipments, files, verifiedKeys = new Set()) {
  const tokenToFiles = new Map();

  for (let idx = 0; idx < files.length; idx++) {
    const f = files[idx];
    const rel = String(f.relativePath || f.name || '');
    const base = f.name ? String(f.name) : getBasename(rel);
    const entry = {
      id: `${idx}:${rel}`,
      name: base,
      relativePath: rel,
      size: Number.isFinite(f.size) ? f.size : null,
      type: classifyEvidenceFile(base),
    };
    const tokens = extractFilenameTokens(base, rel);
    for (const tok of tokens) {
      let bucket = tokenToFiles.get(tok);
      if (!bucket) {
        bucket = [];
        tokenToFiles.set(tok, bucket);
      }
      bucket.push(entry);
    }
  }

  const matchesByShipmentKey = new Map();

  for (const s of shipments) {
    const candidates = [
      { kind: 'awb', value: String(s.awb || '').trim() },
      { kind: 'order_id', value: String(s.orderId || '').trim() },
      { kind: 'shipment_id', value: String(s.shipmentId || '').trim() },
    ].filter((c) => c.value.length >= 3);

    const seenFileIds = new Set();
    const matched = [];

    for (const cand of candidates) {
      const hits = tokenToFiles.get(cand.value.toLowerCase());
      if (!hits) continue;
      for (const f of hits) {
        if (seenFileIds.has(f.id)) continue;
        seenFileIds.add(f.id);
        const vKey = `${s.key}::${f.id}`;
        const isEmpty = Number.isFinite(f.size) && f.size === 0;
        const isSuspicious = f.type === 'suspicious_ignored';
        matched.push({
          id: f.id,
          name: f.name,
          relativePath: f.relativePath,
          size: f.size,
          type: f.type,
          typeLabel: EVIDENCE_TYPE_LABELS[f.type] || 'Other',
          matchedBy: cand.kind,
          matchedValue: cand.value,
          filenameMatched: true,
          isEmpty,
          isSuspicious,
          humanVerified: !isEmpty && !isSuspicious && verifiedKeys.has(vKey),
        });
      }
    }

    const usableFiles = matched.filter((m) => !m.isEmpty && !m.isSuspicious);
    const emptyFiles = matched.filter((m) => m.isEmpty);
    const suspiciousFiles = matched.filter((m) => m.isSuspicious);
    const typesFound = new Set(usableFiles.map((m) => m.type));
    const hasVideo = typesFound.has('packing_video');
    const hasScale = typesFound.has('scale_photo');
    const hasDim = typesFound.has('dimension_photo');
    const hasLabel = typesFound.has('label_photo');
    const allHumanVerified = usableFiles.length > 0 && usableFiles.every((m) => m.humanVerified);

    const warnings = [];
    if (emptyFiles.length > 0) {
      warnings.push(`Empty 0-byte file(s) ignored as proof: ${emptyFiles.map((f) => f.name).join(', ')}.`);
    }
    if (suspiciousFiles.length > 0) {
      warnings.push(`Disallowed/unsafe file extension(s) ignored: ${suspiciousFiles.map((f) => f.name).join(', ')}.`);
    }
    if (usableFiles.length === 0) {
      warnings.push(
        emptyFiles.length === 0 && suspiciousFiles.length === 0
          ? 'No matching evidence file found (high rejection risk).'
          : 'No matching valid evidence file found (high rejection risk).'
      );
    } else {
      if (!hasVideo && !hasScale) warnings.push('Missing scale weight photo or packing video.');
      if (!hasVideo && !hasDim && s.discrepancyType === 'VOLUMETRIC') {
        warnings.push('Volumetric claim missing L×B×H tape-measurement photo.');
      }
      if (!hasVideo && !hasLabel) warnings.push('No clearly labeled AWB/shipping-label photo detected.');
      if (!allHumanVerified) {
        warnings.push('Filename matched only — human content verification required.');
      }
    }

    let status = 'MISSING';
    if (usableFiles.length > 0) {
      if (allHumanVerified && (hasVideo || (hasScale && hasLabel && (hasDim || s.isFlyerEligible)))) {
        status = 'VERIFIED_COMPLETE';
      } else if (hasVideo || (hasScale && (hasDim || hasLabel))) {
        status = allHumanVerified ? 'VERIFIED_PARTIAL' : 'MATCHED_UNVERIFIED';
      } else {
        status = 'PARTIAL_MISSING_KEY_PROOF';
      }
    }

    matchesByShipmentKey.set(s.key, {
      status,
      files: matched,
      missingWarnings: warnings,
      allHumanVerified,
      hasScale,
      hasDim,
      hasVideo,
      hasLabel,
    });
  }

  return matchesByShipmentKey;
}
