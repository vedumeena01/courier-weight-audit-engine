(() => {
'use strict';

/* ===== src/csv.mjs ===== */
/**
 * WeightGuard — Strict RFC 4180 CSV parser, safe formula-guarded exporter,
 * duplicate header resolver, unit detector, column auto-mapper, and INR formatter.
 *
 * Pure ES module (Node 20+ and modern browsers, zero external dependencies).
 * Always preserves identifiers (AWB, Order ID, Shipment ID, SKU) as strings so
 * leading zeros are never lost.
 */
const MAX_IMPORT_BYTES = 25 * 1024 * 1024; // 25 MiB browser memory guard
const MAX_IMPORT_ROWS = 50000;
function stripBom(text) {
  if (typeof text !== 'string') return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
function detectDelimiter(text) {
  const lines = text.split(/\r?\n/).slice(0, 10).filter((l) => l.trim().length > 0);
  const sample = lines.reduce((best, line) => {
    const score = (line.match(/[,;\t]/g) || []).length;
    return score > best.score ? { line, score } : best;
  }, { line: lines[0] || '', score: -1 }).line;
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch] += 1;
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).byteLength;
  return str.length;
}

/**
 * Parse RFC 4180 CSV text into raw 2D string array.
 * Handles CRLF/LF/CR, quoted fields, commas, embedded newlines, doubled quotes (""),
 * and rejects unclosed quotes or malformed trailing characters in strict mode.
 * When { tolerant: true } is passed (e.g., real seller CSV uploads), stray unquoted
 * inch quotes like `12" Box`, whitespace around quotes, and `;`/`\t` delimiters are handled safely.
 */
function parseCsvMatrix(rawText, { maxBytes = MAX_IMPORT_BYTES, maxRows = MAX_IMPORT_ROWS, delimiter = null, tolerant = false } = {}) {
  if (typeof rawText !== 'string') {
    throw new TypeError('CSV input must be a string.');
  }
  if (rawText.length > maxBytes || utf8ByteLength(rawText) > maxBytes) {
    throw new RangeError(`CSV exceeds safe import size limit (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }
  const text = stripBom(rawText);
  if (text.trim().length === 0) {
    throw new Error('CSV input is empty.');
  }
  const sep = delimiter || (tolerant ? detectDelimiter(text) : ',');

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let afterClosingQuote = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        afterClosingQuote = true;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (afterClosingQuote) {
      if (tolerant && (ch === ' ' || ch === '\t') && sep !== '\t') {
        i += 1;
        continue;
      }
      if (ch === sep) {
        row.push(field);
        field = '';
        fieldWasQuoted = false;
        afterClosingQuote = false;
        i += 1;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        row.push(field);
        records.push(row);
        if (records.length > maxRows + 1) {
          throw new RangeError(`CSV exceeds safe row limit (${maxRows} data rows).`);
        }
        row = [];
        field = '';
        fieldWasQuoted = false;
        afterClosingQuote = false;
        i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
        continue;
      }
      if (tolerant) {
        field += ch;
        afterClosingQuote = false;
        i += 1;
        continue;
      }
      throw new Error(`Malformed CSV: unexpected character ${JSON.stringify(ch)} after closing quote at offset ${i}.`);
    }

    if (ch === '"') {
      if (field.length !== 0) {
        if (tolerant) {
          if (field.trim() === '') {
            field = '';
            inQuotes = true;
            fieldWasQuoted = true;
            i += 1;
            continue;
          }
          // Treat mid-field quote (e.g. `12" Box`) as literal character in tolerant mode.
          field += '"';
          i += 1;
          continue;
        }
        throw new Error(`Malformed CSV: unexpected quote inside unquoted field at offset ${i}.`);
      }
      inQuotes = true;
      fieldWasQuoted = true;
      i += 1;
      continue;
    }

    if (ch === sep) {
      row.push(field);
      field = '';
      fieldWasQuoted = false;
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      row.push(field);
      const isTrailingBlank = row.length === 1 && row[0] === '' && !fieldWasQuoted && i + 1 >= text.length;
      if (!isTrailingBlank && !(row.length === 1 && row[0] === '' && !fieldWasQuoted)) {
        records.push(row);
        if (records.length > maxRows + 1) {
          throw new RangeError(`CSV exceeds safe row limit (${maxRows} data rows).`);
        }
      }
      row = [];
      field = '';
      fieldWasQuoted = false;
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }

    field += ch;
    i += 1;
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field at end of file.');
  }

  if (row.length > 0 || field.length > 0 || fieldWasQuoted || afterClosingQuote) {
    row.push(field);
    if (!(row.length === 1 && row[0] === '' && !fieldWasQuoted)) {
      records.push(row);
    }
  }

  return records;
}

/**
 * Resolve raw header row while preserving duplicate headers uniquely and reporting issues.
 */
function resolveHeaders(rawHeaders) {
  const counts = new Map();
  const headers = [];
  const duplicates = [];

  rawHeaders.forEach((raw, idx) => {
    const clean = stripBom(String(raw ?? '')).trim();
    const base = clean || `Column_${idx + 1}`;
    const seen = (counts.get(base) || 0) + 1;
    counts.set(base, seen);
    if (seen > 1) {
      const renamed = `${base} (${seen})`;
      headers.push(renamed);
      duplicates.push({ original: base, renamed, columnIndex: idx });
    } else {
      headers.push(base);
    }
  });

  return { headers, duplicates };
}

/**
 * Convert raw CSV text into { headers, duplicateHeaders, rows, rowErrors, totalDataRows }.
 * All cell values stay strings so leading zeros in AWBs/Order IDs are preserved.
 */
function parseCsvTable(rawText, options = {}) {
  const records = parseCsvMatrix(rawText, options);
  if (records.length === 0) {
    throw new Error('CSV contains no header row.');
  }
  // In tolerant mode, skip top title/banner rows (e.g. "Shiprocket Export - Dec 2026")
  // when a subsequent row within the first 10 lines has >= 2 columns and matches shipment aliases.
  let headerIdx = 0;
  const skippedBannerRows = [];
  if (options.tolerant && records.length > 1 && records[0].length === 1) {
    const limit = Math.min(records.length, 10);
    for (let idx = 1; idx < limit; idx++) {
      if (records[idx].length >= 2) {
        const mapped = autoMapHeaders(resolveHeaders(records[idx]).headers);
        const hits = Object.values(mapped).filter(Boolean).length;
        if (hits >= 1 || records[idx].length >= 3) {
          for (let b = 0; b < idx; b++) skippedBannerRows.push(records[b].join(' ').trim());
          headerIdx = idx;
          break;
        }
      }
    }
  }
  const { headers, duplicates } = resolveHeaders(records[headerIdx]);
  const rows = [];
  const rowErrors = [];

  for (let r = headerIdx + 1; r < records.length; r++) {
    const cells = records[r];
    if (cells.length === 1 && cells[0].trim() === '') {
      continue;
    }
    if (cells.length !== headers.length) {
      rowErrors.push({
        rowNumber: r + 1,
        message: `Expected ${headers.length} columns, got ${cells.length}.`,
      });
      if (options.strictColumns) {
        continue;
      }
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = c < cells.length ? String(cells[c]) : '';
    }
    obj.__sourceRow = r + 1;
    rows.push(obj);
  }

  return {
    headers,
    duplicateHeaders: duplicates,
    skippedBannerRows,
    rows,
    rowErrors,
    totalDataRows: records.length - headerIdx - 1,
  };
}

/**
 * Safe CSV cell serializer protecting against spreadsheet formula injection
 * (=, +, -, @, tab, CR, including hidden leading zero-width/control chars)
 * as well as embedded quotes, commas, and newlines.
 */
function escapeCsvCell(value, { neutralizeFormulas = true } = {}) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (neutralizeFormulas && str.length > 0) {
    const strippedLead = str.replace(/^[\s\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060\ufeff]+/, '');
    if (/^[=+\-@]/.test(strippedLead) || /^[\t\r]/.test(str)) {
      // Allow plain negative numbers (no hidden chars) to remain numeric in spreadsheets.
      if (!/^\s*-\d+(?:\.\d+)?$/.test(str)) {
        str = `'${str}`;
      }
    }
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function serializeCsv(headers, rows, options = {}) {
  const lines = [headers.map((h) => escapeCsvCell(h, options)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h], options)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Strict finite numeric parser handling optional commas, INR prefix, and whitespace.
 * Rejects NaN, Infinity, hex, trailing junk, booleans, and empty strings -> null.
 */
function parseStrictNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') return null;
  let cleaned = value.trim();
  if (!cleaned || /^[-–—]+$/.test(cleaned) || /^(na|n\/a|null|none|nan|inf|-inf|infinity)$/i.test(cleaned)) {
    return null;
  }
  let negative = false;
  // Accounting parentheses: (50.00) or (₹50.00)
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }
  // Leading minus before currency prefix: -₹50.00
  if (/^-\s*(?:₹|INR|Rs\.?)/i.test(cleaned)) {
    negative = true;
    cleaned = cleaned.replace(/^-\s*/, '');
  }
  // Credit suffix ("500 Cr" / "₹500.00 Cr.") represents a refund/credit -> negative sign!
  if (/\s+Cr\.?$/i.test(cleaned)) {
    negative = true;
    cleaned = cleaned.replace(/\s+Cr\.?$/i, '').trim();
  } else {
    cleaned = cleaned.replace(/\s+Dr\.?$/i, '').trim();
  }
  // Strip optional ₹ / INR / Rs. prefix, trailing "/-", and thousands commas.
  cleaned = cleaned
    .replace(/^(?:₹|INR|Rs\.?)\s*/i, '')
    .replace(/\s*\/-$/, '')
    .replace(/,/g, '')
    .trim();
  if (!/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(cleaned)) {
    return null;
  }
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const finalVal = negative && n > 0 ? -n : n;
  return finalVal === 0 ? 0 : finalVal;
}

/**
 * Parse percentage strings such as "15%", "18.0 %", or plain "15" -> numeric percentage.
 * Rejects NaN, Infinity, non-numeric junk -> null.
 */
function parsePercentNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s*%$/, '').trim();
  return parseStrictNumber(cleaned);
}

/**
 * Detect weight unit from header text or value suffix (separator-aware: handles Weight_kg, Weight_gm, etc.).
 */
function detectWeightUnit(headerName = '', sampleValue = '') {
  const h = String(headerName).toLowerCase();
  const v = String(sampleValue).toLowerCase().trim();
  if (/(?:^|[\s(_/-])(?:kg|kgs|kilograms?)(?:$|[\s)_/.,:-])/i.test(h) || /(?:^|[\d\s])kgs?\s*$/i.test(v)) {
    return 'kg';
  }
  if (/(?:^|[\s(_/-])(?:g|gm|gms|grams?)(?:$|[\s)_/.,:-])/i.test(h) || /(?:^|[\d\s])(?:gm?|gms|grams?)\s*$/i.test(v)) {
    return 'g';
  }
  return null;
}
function parseWeightToGrams(rawValue, headerUnit = null) {
  if (rawValue === null || rawValue === undefined) return { grams: null, unit: headerUnit, raw: rawValue };
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return { grams: null, unit: headerUnit, raw: rawValue };
    const unit = headerUnit || 'kg';
    return { grams: unit === 'kg' ? rawValue * 1000 : rawValue, unit, raw: rawValue };
  }
  const text = String(rawValue).trim();
  if (!text) return { grams: null, unit: headerUnit, raw: rawValue };

  const suffixMatch = text.match(/^(-?(?:\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+\.?\d*|\.\d+))\s*(kg|kgs|kilograms?|g|gm|gms|gram|grams|lb|lbs|pounds?|oz|ounces?)?\.?$/i);
  if (!suffixMatch) {
    return { grams: null, unit: headerUnit, raw: rawValue, parseError: `Invalid weight "${text}"` };
  }
  const num = Number(suffixMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) {
    return { grams: null, unit: headerUnit, raw: rawValue, parseError: `Non-finite weight "${text}"` };
  }
  let unit = headerUnit;
  if (suffixMatch[2]) {
    const suf = suffixMatch[2].toLowerCase();
    if (suf.startsWith('k')) unit = 'kg';
    else if (suf.startsWith('lb') || suf.startsWith('pound')) {
      return { grams: Math.round(num * 453.59237 * 1000) / 1000, unit: 'lb', convertedFromImperial: true, raw: rawValue };
    } else if (suf.startsWith('oz') || suf.startsWith('ounce')) {
      return { grams: Math.round(num * 28.349523125 * 1000) / 1000, unit: 'oz', convertedFromImperial: true, raw: rawValue };
    } else {
      unit = 'g';
    }
  }
  if (!unit) {
    // Unknown header unit: default to kg for decimals <= 50, else flag ambiguous.
    return { grams: num, unit: 'ambiguous', raw: rawValue };
  }
  return { grams: unit === 'kg' ? num * 1000 : num, unit, raw: rawValue };
}

/**
 * Parse dimension string such as "30x20x10", "30 x 20 x 10 cm", "L:30cm B:20cm H:10cm".
 * Converts each axis with its own unit when mixed units appear (never multiplies cm axes by 2.54).
 */
function parseDimensionsTriplet(rawText) {
  if (rawText === null || rawText === undefined) return null;
  const s = String(rawText).trim();
  if (!s) return null;
  const unitFactor = (u) => {
    const low = String(u || 'cm').toLowerCase();
    if (low === 'mm') return 0.1;
    if (low === 'm' || low === 'meter' || low === 'meters') return 100;
    if (low === 'in' || low === 'inch' || low === 'inches') return 2.54;
    return 1;
  };
  const uPat = '(?:cms?|mm|m|inches?|in)';
  // Labeled format: "L:30 B:20 H:10", "L:30cm B:20cm H:10cm", "L 30 W 20 H 10 in"
  const labeledRe = new RegExp(
    `^l\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)\\s*(${uPat})?\\s*[,;\\s]+\\s*[bw]\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)\\s*(${uPat})?\\s*[,;\\s]+\\s*h\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)\\s*\\(?\\s*(${uPat})?\\s*\\)?$`,
    'i'
  );
  const labeled = s.match(labeledRe);
  if (labeled) {
    const fallback = labeled[6] || labeled[2] || labeled[4] || 'cm';
    const vals = [
      Number(labeled[1]) * unitFactor(labeled[2] || fallback),
      Number(labeled[3]) * unitFactor(labeled[4] || fallback),
      Number(labeled[5]) * unitFactor(labeled[6] || fallback),
    ];
    return vals.every((v) => Number.isFinite(v) && v > 0)
      ? { lengthCm: Math.round(vals[0] * 1e6) / 1e6, breadthCm: Math.round(vals[1] * 1e6) / 1e6, heightCm: Math.round(vals[2] * 1e6) / 1e6 }
      : null;
  }
  // Triplet format: "30x20x10", "30cm x 20cm x 10in", "30*20*10 (cm)", "10 x 8 x 4 inches"
  const re = new RegExp(
    `^(\\d+(?:\\.\\d+)?)\\s*(${uPat})?\\s*[xX*×]\\s*(\\d+(?:\\.\\d+)?)\\s*(${uPat})?\\s*[xX*×]\\s*(\\d+(?:\\.\\d+)?)\\s*\\(?\\s*(${uPat})?\\s*\\)?$`,
    'i'
  );
  const match = s.match(re);
  if (!match) return null;
  const fallback = match[6] || match[2] || match[4] || 'cm';
  const l = Number(match[1]) * unitFactor(match[2] || fallback);
  const b = Number(match[3]) * unitFactor(match[4] || fallback);
  const h = Number(match[5]) * unitFactor(match[6] || fallback);
  if (![l, b, h].every((v) => Number.isFinite(v) && v > 0)) return null;
  return {
    lengthCm: Math.round(l * 1e6) / 1e6,
    breadthCm: Math.round(b * 1e6) / 1e6,
    heightCm: Math.round(h * 1e6) / 1e6,
  };
}

/**
 * Format currency in Indian numbering system (₹1,23,456.78).
 * Never invents ₹0 for missing amounts.
 */
function formatINR(amount, { showUnavailable = true } = {}) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return showUnavailable ? 'Amount unavailable' : '—';
  }
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${sign}₹${formatted}`;
}

/**
 * Detect PII columns that should be stripped/omitted from exported reports by default.
 */
const PII_HEADER_RE = /(?:^|[\s_-])(customer|buyer|consignee|recipient|billing|shipping|delivery|whatsapp|aadhaar|aadhar|gstin|pan|phone|mobile|contact|email|address|pin\s*code|pincode|zip)(?:$|[\s_-])/i;
function identifyPiiColumns(headers) {
  return headers.filter((h) => {
    const lower = h.toLowerCase();
    // Hard PII tokens always win — even if words like "rto", "zone", or "charge" also appear!
    if (/\b(phone|mobile|whatsapp|email|e-mail|address|pin\s*code|pincode|zip|gstin|aadhaar|aadhar|pan)\b/.test(lower)) {
      return true;
    }
    if (/\b(customer|buyer|consignee|recipient|contact)\s+(name|no|num|number|id|details)\b/.test(lower)) {
      return true;
    }
    // Skip pure operational / logistics columns that contain shipping/billing/order words only.
    if (/(order[_\s]*(id|no|num|date|ref)|shipment[_\s]*id|billing[_\s]*(zone|slab|diff|weight|wt)|shipping[_\s]*(mode|zone|charge|cost|fee|date|method|status|weight|wt)|delivery[_\s]*(date|status|zone|attempt)|sku|courier|company|channel|awb|waybill|weight|charge|zone|rto)/.test(lower)) {
      return false;
    }
    if (/\bname\b/.test(lower) || /\bcontact\b/.test(lower)) {
      return true;
    }
    return PII_HEADER_RE.test(lower) && /(name|phone|mobile|contact|email|address|pin|zip|gst|aadhaar|aadhar|pan|whatsapp)/.test(lower);
  });
}

/**
 * Canonical shipment CSV field aliases for flexible auto-mapping.
 * Note: dead_weight is intentionally matched BEFORE applied_weight so explicit
 * "Dead Weight" columns are never hijacked into applied_weight.
 */
const SHIPMENT_FIELD_ALIASES = Object.freeze({
  awb: ['awb', 'awb code', 'awb number', 'awb no', 'waybill', 'waybill number', 'tracking number', 'tracking id', 'docket no', 'cn number', 'cn no'],
  order_id: ['order id', 'channel order id', 'client order id', 'client order id reference', 'reference id', 'order no', 'order number', 'customer ref no'],
  shipment_id: ['shipment id', 'sr shipment id', 'package id'],
  provider: ['provider', 'platform', 'aggregator', 'source'],
  courier: ['courier', 'courier name', 'courier partner', 'carrier', 'last mile partner', 'service name'],
  service: ['service', 'service type', 'mode', 'shipping mode', 'product type', 'type of shipment'],
  sku: ['sku', 'sku code', 'item sku', 'product sku', 'product details'],
  quantity: ['qty', 'quantity', 'units', 'item count'],
  package_count: ['package count', 'boxes', 'pieces', 'mps count', 'box count', 'no of boxes'],
  packaging_type: ['packaging type', 'package type', 'pack type', 'flyer', 'polybag', 'container type'],
  zone: ['zone', 'billing zone', 'courier zone', 'shipping zone'],
  expected_zone: ['expected zone', 'declared zone', 'contract zone', 'original zone'],
  status: ['status', 'shipment status', 'delivery status', 'order status', 'dispute status'],
  discrepancy_date: ['discrepancy date', 'weight discrepancy date', 'raised date', 'created date', 'applied date', 'updated on', 'booking date', 'date'],
  delivered_date: ['delivered date', 'delivery date', 'actual delivery date'],
  panel_deadline: ['deadline', 'panel deadline', 'dispute deadline', 'action due date', 'due date', 'auto accept date'],
  dead_weight: ['dead weight', 'dead wt', 'actual dead weight', 'manifested dead weight', 'claimed dead weight', 'declared dead weight', 'entered weight', 'physical weight', 'scale weight', 'actual weight', 'actual wt', 'gross weight', 'client weight', 'dead weight (kg)', 'dead weight (g)'],
  applied_weight: ['applied weight', 'applied wt', 'declared weight', 'declared wt', 'manifested weight', 'applied weight (kg)', 'declared weight (g)'],
  charged_weight: ['charged weight', 'charged wt', 'chg wt', 'charged dead weight', 'courier charged weight', 'courier weight', 'billed weight', 'billed wt', 'billing weight', 'minimum charged weight', 'applied charged weight', 'charged weight (kg)', 'charged weight (g)'],
  packaging_weight: ['packaging weight', 'box weight', 'tare weight', 'packaging weight (g)'],
  length_cm: ['length', 'length (cm)', 'length cm', 'l (cm)', 'box length'],
  breadth_cm: ['breadth', 'width', 'breadth (cm)', 'width (cm)', 'breadth cm', 'b (cm)', 'w (cm)'],
  height_cm: ['height', 'height (cm)', 'height cm', 'h (cm)'],
  dimensions: ['dimensions', 'applied dimensions', 'entered dimensions', 'lbh', 'lxbxh', 'box dimensions'],
  charged_dimensions: ['courier dimensions', 'charged dimensions', 'hub dimensions', 're-measured dimensions'],
  charged_amount: ['charged amount', 'revised amount', 'billing amount', 'actual charge', 'billed amount', 'total freight', 'shipping charge', 'freight charge', 'base freight charge', 'basic freight', 'charged freight', 'total tax invoice amount', 'total amount', 'net payable'],
  applied_amount: ['applied amount', 'initial shipping charge', 'expected charge', 'initial charge', 'estimated freight', 'original charge'],
  additional_charge: ['additional charge', 'additional weight charge', 'excess charge', 'excess amount', 'extra charge', 'extra cost', 'cost difference', 'discrepancy amount', 'weight discrepancy charge', 'debit amount', 'hold amount', 'on hold amount'],
  claim_status: ['claim status', 'ticket status', 'action status', 'existing claim'],
  claim_id: ['claim id', 'dispute id', 'ticket id', 'case id'],
  rto_flag: ['rto', 'is rto', 'return to origin', 'rto status'],
  cod_flag: ['is cod', 'cod order', 'cod flag'],
  rto_charge: ['rto charge', 'rto charges', 'rto fee', 'return freight'],
  fuel_surcharge: ['fuel surcharge', 'fuel hike charges', 'fsc amount', 'fsc inr', 'fuel charge', 'fsc'],
  oda_charge: ['oda charge', 'oda fee', 'remote area charge', 'remote area surcharge', 'remote surcharge', 'ras'],
  handling_fee: ['handling fee', 'handling charge', 'handling charges', 'processing charges', 'accessorial fee', 'misc charge', 'caf', 'risk surcharge', 'rov', 'vas charges'],
  gst_amount: ['gst amount', 'gst inr', 'tax amount', 'gst', 'igst'],
  days_remaining: ['action days left', 'days remaining'],
  notes: ['remarks', 'courier remarks', 'notes', 'reason', 'dispute reason', 'comments'],
});
function normalizeHeaderToken(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function autoMapHeaders(headers, aliasMap = SHIPMENT_FIELD_ALIASES) {
  const mapping = {};
  const usedHeaders = new Set();

  for (const [field, aliases] of Object.entries(aliasMap)) {
    const exactMatch = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = normalizeHeaderToken(h);
      return aliases.includes(norm);
    });
    if (exactMatch) {
      mapping[field] = exactMatch;
      usedHeaders.add(exactMatch);
      continue;
    }
    const strippedMatch = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = normalizeHeaderToken(h).replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      return aliases.includes(norm);
    });
    if (strippedMatch) {
      mapping[field] = strippedMatch;
      usedHeaders.add(strippedMatch);
    } else {
      mapping[field] = '';
    }
  }
  return mapping;
}

/**
 * Heuristic preset guess based on column names (explicitly marked as a guess,
 * never claiming official export compatibility until seller verifies).
 */
function guessCsvPreset(headers) {
  const joined = headers.map(normalizeHeaderToken).join(' | ');
  if (
    joined.includes('waybill') &&
    (joined.includes('client order id') ||
      joined.includes('claim type') ||
      joined.includes('delhivery') ||
      joined.includes('manifested dead weight') ||
      joined.includes('charged dead weight') ||
      joined.includes('charged volumetric weight') ||
      joined.includes('declared weight basis') ||
      joined.includes('cost difference') ||
      joined.includes('weight proof'))
  ) {
    return 'delhivery';
  }
  // Avoid misclassifying generic Cointab/invoice benchmarks ("Type of Shipment" + "Warehouse Pincode") as Shiprocket.
  if (joined.includes('type of shipment') && joined.includes('warehouse pincode')) {
    return 'generic';
  }
  if ((joined.includes('awb code') || joined.includes('applied weight') || joined.includes('entered weight')) && joined.includes('charged weight')) {
    return 'shiprocket';
  }
  if (joined.includes('sku') && (joined.includes('length') || joined.includes('dead weight')) && !joined.includes('charged weight')) {
    return 'sku_master';
  }
  if (joined.includes('zone') && (joined.includes('base charge') || joined.includes('addl') || joined.includes('slab'))) {
    return 'rate_card';
  }
  return 'generic';
}



/* ===== src/xlsx-reader.mjs ===== */
/**
 * WeightGuard — Lightweight pure-JS OOXML .xlsx reader (zero external deps).
 *
 * Reads ONLY the first visible worksheet (via xl/workbook.xml + rels), converts
 * Excel numeric date serials (via xl/styles.xml numFmtId), strips <rPh> ruby tags,
 * concatenates multi-run rich-text inlineStr cells, formats exact scientific-notation
 * integer AWBs safely, enforces uncompressed size guards, and rejects encrypted /
 * ZIP64 / legacy .xls files with actionable messages.
 */

const MAX_XLSX_BYTES = 15 * 1024 * 1024;
const MAX_ENTRY_BYTES = 30 * 1024 * 1024;
const MAX_TOTAL_ENTRY_BYTES = 60 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1024;
const MAX_SHEET_COLS = 512;
const MAX_SHEET_ROWS = 50000;
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function u16(view, off) {
  return view.getUint16(off, true);
}

function u32(view, off) {
  return view.getUint32(off, true);
}

async function inflateRaw(bytes, maxOutBytes = MAX_ENTRY_BYTES) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxOutBytes) {
          await reader.cancel();
          throw new RangeError('Decompressed XLSX XML exceeds safety limit (possible zip bomb).');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  }
  const { inflateRawSync } = await Promise.reject(new Error("Node zlib unavailable in browser"));
  const out = inflateRawSync(bytes, { maxOutputLength: maxOutBytes });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

async function readZipEntry(bytes, view, meta, decoder, budget) {
  if (meta.compSize === 0xffffffff || meta.localOff === 0xffffffff) {
    throw new Error('ZIP64 XLSX archives are not supported. Export as CSV instead.');
  }
  if (meta.localOff + 30 > bytes.length || u32(view, meta.localOff) !== 0x04034b50) {
    throw new Error(`Corrupted local header for ${meta.name}.`);
  }
  const lNameLen = u16(view, meta.localOff + 26);
  const lExtraLen = u16(view, meta.localOff + 28);
  const dataStart = meta.localOff + 30 + lNameLen + lExtraLen;
  if (dataStart + meta.compSize > bytes.length) {
    throw new Error(`Truncated XLSX entry for ${meta.name}.`);
  }
  const remaining = Math.max(0, MAX_TOTAL_ENTRY_BYTES - budget.used);
  const cap = Math.min(MAX_ENTRY_BYTES, remaining);
  const compSlice = bytes.subarray(dataStart, dataStart + meta.compSize);
  if (meta.method === 0) {
    if (compSlice.byteLength > cap) {
      throw new RangeError(`XLSX entry ${meta.name} exceeds safety limit.`);
    }
    budget.used += compSlice.byteLength;
    return decoder.decode(compSlice);
  }
  if (meta.method === 8) {
    const raw = await inflateRaw(compSlice, cap);
    budget.used += raw.byteLength;
    return decoder.decode(raw);
  }
  throw new Error(`Unsupported ZIP compression method (${meta.method}) in XLSX.`);
}

function listZipDirectory(arrayBuffer) {
  if (arrayBuffer.byteLength > MAX_XLSX_BYTES) {
    throw new RangeError('XLSX file exceeds safe 15 MB browser limit. Export as CSV instead.');
  }
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  let eocd = -1;
  const minOff = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) {
    throw new Error('Invalid XLSX file (ZIP central directory not found). Legacy .xls files must be saved as CSV or .xlsx.');
  }

  const totalEntries = u16(view, eocd + 10);
  const cdOffset = u32(view, eocd + 16);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('ZIP64 XLSX archives are not supported. Export as CSV instead.');
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new RangeError(`XLSX archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }
  const directory = new Map();
  let off = cdOffset;

  for (let n = 0; n < totalEntries; n++) {
    if (off + 46 > bytes.length || u32(view, off) !== 0x02014b50) {
      throw new Error('Corrupted XLSX ZIP directory.');
    }
    const flags = u16(view, off + 8);
    if (flags & 1) {
      throw new Error('Encrypted/password-protected XLSX files are not supported. Export unencrypted CSV.');
    }
    const method = u16(view, off + 10);
    const compSize = u32(view, off + 20);
    const uncompSize = u32(view, off + 24);
    const nameLen = u16(view, off + 28);
    const extraLen = u16(view, off + 30);
    const commentLen = u16(view, off + 32);
    const localOff = u32(view, off + 42);
    const name = decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;
    if (directory.has(name)) {
      throw new Error(`Rejected XLSX archive containing duplicate ZIP entry "${name}".`);
    }
    directory.set(name, { name, method, compSize, uncompSize, localOff });
  }
  return { bytes, view, decoder, directory };
}

function safeCodePoint(cp) {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\uFFFD';
}

function decodeXmlEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function colRefToIndex(ref) {
  const letters = (String(ref).match(/^[A-Za-z]+/) || ['A'])[0].toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function extractAllTextRuns(xmlFragment) {
  const stripped = String(xmlFragment || '').replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  const parts = [];
  const tRe = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
  let tm;
  while ((tm = tRe.exec(stripped)) !== null) {
    parts.push(decodeXmlEntities(tm[1]));
  }
  return parts.join('');
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const items = [];
  const siRe = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    items.push(extractAllTextRuns(m[1]));
  }
  return items;
}

function parseDateStyleIndices(stylesXml) {
  const dateStyleSet = new Set();
  if (!stylesXml) return dateStyleSet;
  const customDateFmts = new Set();
  const numFmtRe = /<(?:\w+:)?numFmt\b([^>]*)\/?>/g;
  let m;
  while ((m = numFmtRe.exec(stylesXml)) !== null) {
    const idStr = (m[1].match(/\bnumFmtId="(\d+)"/) || [])[1];
    const codeRaw = (m[1].match(/\bformatCode="([^"]+)"/) || [])[1] || '';
    const code = decodeXmlEntities(codeRaw)
      .replace(/"[^"]*"/g, '')
      .replace(/\\./g, '')
      .replace(/_./g, '')
      .replace(/\*./g, '')
      .replace(/\[[^\]]*\]/g, '')
      .toLowerCase();
    if (idStr && /[dy]/.test(code) && !/^[0#.,%\s@+-]+$/.test(code)) {
      customDateFmts.add(Number(idStr));
    }
  }
  const cellXfsMatch = stylesXml.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/);
  if (!cellXfsMatch) return dateStyleSet;
  const xfRe = /<(?:\w+:)?xf\b([^>]*)(?:\/>|>[\s\S]*?<\/(?:\w+:)?xf>)/g;
  let idx = 0;
  while ((m = xfRe.exec(cellXfsMatch[1])) !== null) {
    const fmtIdStr = (m[1].match(/\bnumFmtId="(\d+)"/) || [])[1];
    const fmtId = fmtIdStr ? Number(fmtIdStr) : 0;
    if (BUILTIN_DATE_FMTS.has(fmtId) || customDateFmts.has(fmtId)) {
      dateStyleSet.add(idx);
    }
    idx += 1;
  }
  return dateStyleSet;
}

function excelSerialToIso(serialStr, is1904 = false) {
  const n = Number(serialStr);
  if (!Number.isFinite(n) || n < 0 || n > 100000) return serialStr;
  // Mac Excel 1904 system vs Windows 1900 system (with Lotus 1-2-3 Feb-29-1900 adjustment).
  let ms;
  if (is1904) {
    ms = Math.round((n - 24107) * 86400 * 1000);
  } else {
    if (n < 1) return serialStr;
    const adj = n < 60 ? n - 25568 : n - 25569;
    ms = Math.round(adj * 86400 * 1000);
  }
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const hasTime = Math.abs(n - Math.floor(n)) > 1e-6;
  if (!hasTime) return `${y}-${mo}-${d}`;
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mm = String(dt.getUTCMinutes()).padStart(2, '0');
  const ss = String(dt.getUTCSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d} ${hh}:${mm}:${ss}`;
}

function normalizeScientificInteger(rawVal) {
  if (!/^\d+(?:\.\d+)?[eE]\+\d+$/.test(rawVal)) return rawVal;
  const num = Number(rawVal);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num > Number.MAX_SAFE_INTEGER) return rawVal;
  return String(num);
}

function normalizeZipTargetPath(rawTarget) {
  const parts = String(rawTarget || '').replace(/\\/g, '/').replace(/^\/+/, '').split('/');
  const base = parts[0] === 'xl' ? [] : ['xl'];
  const stack = [...base];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
}

function resolveFirstVisibleSheetPath(workbookXml, relsXml, directory) {
  if (workbookXml && relsXml) {
    const relMap = new Map();
    const relRe = /<(?:\w+:)?Relationship\b([^>]*)\/?>/g;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const id = (rm[1].match(/\bId="([^"]+)"/) || [])[1];
      const target = (rm[1].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && target) {
        relMap.set(id, normalizeZipTargetPath(target));
      }
    }
    const sheetRe = /<(?:\w+:)?sheet\b([^>]*)\/?>/g;
    let sm;
    while ((sm = sheetRe.exec(workbookXml)) !== null) {
      const state = (sm[1].match(/\bstate="([^"]+)"/) || [])[1] || 'visible';
      if (state === 'hidden' || state === 'veryHidden') continue;
      const rid = (sm[1].match(/\br:id="([^"]+)"/) || [])[1];
      const targetPath = rid ? relMap.get(rid) : null;
      if (targetPath && directory.has(targetPath)) return targetPath;
    }
  }
  if (directory.has('xl/worksheets/sheet1.xml')) return 'xl/worksheets/sheet1.xml';
  return Array.from(directory.keys()).find((k) => k.startsWith('xl/worksheets/sheet')) || null;
}

function parseWorkbookDate1904(workbookXml) {
  if (!workbookXml) return false;
  return /<(?:\w+:)?workbookPr\b[^>]*\bdate1904="(?:1|true)"/i.test(workbookXml);
}

function parseSheetXml(xml, sharedStrings, dateStyles, is1904 = false) {
  const rows = [];
  let maxCol = 0;
  const rowRe = /<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rm;
  while ((rm = rowRe.exec(xml)) !== null) {
    if (rows.length >= MAX_SHEET_ROWS) {
      throw new RangeError(`XLSX worksheet exceeds safe row limit (${MAX_SHEET_ROWS} rows). Export a smaller CSV instead.`);
    }
    const rowArr = [];
    const cellRe = /<(?:\w+:)?c\b([^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let cm;
    let nextCol = 0;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const rAttr = (attrs.match(/\br="([^"]+)"/) || [])[1];
      const tAttr = (attrs.match(/\bt="([^"]+)"/) || [])[1] || '';
      const sAttr = (attrs.match(/\bs="(\d+)"/) || [])[1];
      const styleIdx = sAttr ? Number(sAttr) : -1;
      const col = rAttr ? colRefToIndex(rAttr) : nextCol;
      if (col >= MAX_SHEET_COLS) {
        throw new RangeError(`XLSX worksheet exceeds safe column limit (${MAX_SHEET_COLS} columns; cell ${rAttr || col}).`);
      }
      nextCol = col + 1;

      let value = '';
      if (tAttr === 'inlineStr') {
        value = extractAllTextRuns(body);
      } else {
        const vm = body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/);
        const rawVal = vm ? decodeXmlEntities(vm[1]) : '';
        if (tAttr === 's') {
          const idx = Number.parseInt(rawVal, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (tAttr === 'b') {
          value = rawVal === '1' ? 'true' : 'false';
        } else if (tAttr === 'str') {
          value = rawVal;
        } else if (dateStyles.has(styleIdx) && /^\d+(?:\.\d+)?$/.test(rawVal)) {
          value = excelSerialToIso(rawVal, is1904);
        } else {
          value = normalizeScientificInteger(rawVal);
        }
      }
      rowArr[col] = value;
      if (col + 1 > maxCol) maxCol = col + 1;
    }
    if (rowArr.length > 0) rows.push(rowArr);
  }
  return rows.map((r) => {
    const out = [];
    for (let c = 0; c < maxCol; c++) out.push(r[c] === undefined ? '' : String(r[c]));
    return out;
  });
}

/**
 * Parse an XLSX ArrayBuffer into CSV-compatible table matrix { sheetName, matrix }.
 */
async function parseXlsxFirstSheet(arrayBuffer) {
  const { bytes, view, decoder, directory } = listZipDirectory(arrayBuffer);
  const budget = { used: 0 };
  const readIf = async (name) => (directory.has(name) ? readZipEntry(bytes, view, directory.get(name), decoder, budget) : null);

  const wbXml = await readIf('xl/workbook.xml');
  const relsXml = await readIf('xl/_rels/workbook.xml.rels');
  const sheetName = resolveFirstVisibleSheetPath(wbXml, relsXml, directory);
  if (!sheetName) {
    throw new Error('No worksheet found inside XLSX archive.');
  }
  const [sharedXml, stylesXml, sheetXml] = await Promise.all([
    readIf('xl/sharedStrings.xml'),
    readIf('xl/styles.xml'),
    readIf(sheetName),
  ]);
  const shared = parseSharedStrings(sharedXml);
  const dateStyles = parseDateStyleIndices(stylesXml);
  const is1904 = parseWorkbookDate1904(wbXml);
  const matrix = parseSheetXml(sheetXml, shared, dateStyles, is1904);
  if (matrix.length === 0) {
    throw new Error('First worksheet in XLSX file is empty.');
  }
  return { sheetName, matrix };
}



/* ===== src/deadlines.mjs ===== */
/**
 * WeightGuard — IST-aware dispute deadline calculator (Asia/Kolkata, UTC+05:30).
 *
 * Pure ES module. Never relies on the user's OS timezone.
 * Supports ISO, Indian DD/MM/YYYY, single-digit D/M/YYYY, 2-digit YY,
 * named months ("20 Dec 2026", "12-Dec-2026", "Dec 20, 2026"), and 12-hour AM/PM.
 * Surfaces both working-day estimate and conservative calendar-day worst-case cutoff.
 */
const IST_OFFSET_MS = 330 * 60 * 1000; // +05:30 (no DST in India)
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
});
const SUBMITTED_STATES = new Set([
  'Submitted',
  'Under review',
  'Accepted',
  'Rejected',
  'Escalated',
  'Credit issued',
  'Recovered',
  'Closed',
]);
function isValidCalendarDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseTimePart(hhRaw, mmRaw, ssRaw, ampmRaw, endOfDay) {
  if (hhRaw === undefined || hhRaw === null || hhRaw === '') {
    return { hh: endOfDay ? 23 : 0, mm: endOfDay ? 59 : 0, ss: endOfDay ? 59 : 0 };
  }
  let hh = Number(hhRaw);
  const mm = Number(mmRaw || 0);
  const ss = Number(ssRaw || 0);
  if (ampmRaw) {
    const ap = ampmRaw.toLowerCase();
    if (hh < 1 || hh > 12) return null;
    if (ap === 'pm' && hh < 12) hh += 12;
    if (ap === 'am' && hh === 12) hh = 0;
  }
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return { hh, mm, ss };
}

function toUtcFromIst(y, mo, d, timeObj) {
  if (!timeObj || !isValidCalendarDate(y, mo, d)) return null;
  return Date.UTC(y, mo - 1, d, timeObj.hh, timeObj.mm, timeObj.ss) - IST_OFFSET_MS;
}

function normalizeYear(yStr) {
  const n = Number(yStr);
  return yStr.length === 2 ? 2000 + n : n;
}

/**
 * Detect ambiguous numeric slash/hyphen dates where DD/MM vs MM/DD cannot be distinguished
 * (e.g. "12/05/2026" could be May 12 IN or Dec 5 US).
 */
function isAmbiguousSlashDate(raw) {
  if (typeof raw !== 'string') return false;
  const s = raw.trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](?:\d{2}|\d{4})(?:\b|\s|$)/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a >= 1 && a <= 12 && b >= 1 && b <= 12 && a !== b;
}

function hasExplicitTime(raw) {
  return /\d{1,2}:\d{2}/.test(String(raw || ''));
}

/**
 * Parse a date string into UTC epoch ms representing the IST instant.
 * Rejects impossible calendar dates like 2026-02-30 or 32/13/2026.
 */
function parseIstDate(raw, { endOfDay = false, dateFormat = 'DMY' } = {}) {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.getTime() : null;
  }
  const s = String(raw).trim();
  if (!s) return null;

  // 1. ISO timestamp with explicit offset or Z (supports optional ms)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(s)) {
    const [y, mo, d] = s.slice(0, 10).split('-').map(Number);
    if (!isValidCalendarDate(y, mo, d)) return null;
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }

  // 2. ISO date or naive datetime (YYYY-MM-DD[ HH:mm[:ss[.sss]][ AM|PM]])
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?)?$/i);
  if (m) {
    return toUtcFromIst(Number(m[1]), Number(m[2]), Number(m[3]), parseTimePart(m[4], m[5], m[6], m[7], endOfDay));
  }

  // 3. Indian D/M/YYYY (default) or US M/D/YYYY (when dateFormat === 'MDY')
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?)?$/i);
  if (m) {
    const day = dateFormat === 'MDY' ? Number(m[2]) : Number(m[1]);
    const month = dateFormat === 'MDY' ? Number(m[1]) : Number(m[2]);
    return toUtcFromIst(normalizeYear(m[3]), month, day, parseTimePart(m[4], m[5], m[6], m[7], endOfDay));
  }

  // 4. Day Month Year ("20 Dec 2026", "12-Dec-2026", "20 Dec 2026, 04:30 PM")
  m = s.match(/^(\d{1,2})[\s-]+([A-Za-z]+)[\s,-]+(\d{2}|\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?)?$/i);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase()];
    if (!mo) return null;
    return toUtcFromIst(normalizeYear(m[3]), mo, Number(m[1]), parseTimePart(m[4], m[5], m[6], m[7], endOfDay));
  }

  // 5. Month Day Year ("Dec 20, 2026", "December 20 2026 4:30 PM")
  m = s.match(/^([A-Za-z]+)[\s-]+(\d{1,2}),?[\s-]+(\d{2}|\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?)?$/i);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (!mo) return null;
    return toUtcFromIst(normalizeYear(m[3]), mo, Number(m[2]), parseTimePart(m[4], m[5], m[6], m[7], endOfDay));
  }

  return null;
}

/**
 * Format UTC epoch ms as YYYY-MM-DD in IST.
 */
function formatIstDate(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const shifted = new Date(ms + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function getIstWeekday(ms) {
  const shifted = new Date(ms + IST_OFFSET_MS);
  return shifted.getUTCDay(); // 0=Sun, 6=Sat
}
function isNonWorkingDay(ms, { holidays = new Set(), excludeSaturdays = false } = {}) {
  const dow = getIstWeekday(ms);
  if (dow === 0) return true; // Sunday
  if (excludeSaturdays && dow === 6) return true; // Saturday
  return holidays.has(formatIstDate(ms));
}

/**
 * Add N working days or calendar days in IST starting from anchorMs.
 */
function addDaysIst(anchorMs, count, { windowType = 'calendar', holidays = new Set(), excludeSaturdays = false } = {}) {
  if (!Number.isFinite(anchorMs) || !Number.isInteger(count) || count < 0) return null;
  if (windowType === 'calendar') {
    return anchorMs + count * DAY_MS;
  }
  let current = anchorMs;
  let remaining = count;
  let safety = 0;
  while (remaining > 0 && safety < 3650) {
    current += DAY_MS;
    safety += 1;
    if (!isNonWorkingDay(current, { holidays, excludeSaturdays })) {
      remaining -= 1;
    }
  }
  return current;
}

/**
 * Evaluate dispute deadline & urgency bucket for one shipment.
 * Never presents estimated deadlines as guaranteed deadlines.
 */
function evaluateDeadline({
  panelDeadlineRaw = '',
  discrepancyDateRaw = '',
  deliveredDateRaw = '',
  shipmentStatus = '',
  claimLifecycleState = 'Detected',
  providerRule = {},
  holidays = [],
  nowMs = Date.now(),
  excludeSaturdays = false,
}) {
  const holidaySet = new Set(Array.isArray(holidays) ? holidays : Array.from(holidays || []));

  if (SUBMITTED_STATES.has(claimLifecycleState)) {
    return {
      bucket: claimLifecycleState === 'Rejected' ? 'ESCALATION_NEEDED' : 'SUBMITTED',
      label: claimLifecycleState === 'Rejected' ? 'Rejected (review escalation)' : `Already ${claimLifecycleState.toLowerCase()}`,
      deadlineIst: null,
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: null,
      source: 'tracker_state',
      isGuaranteed: false,
      note: 'Tracked lifecycle state supersedes countdown.',
    };
  }

  // 1. Prefer explicit seller-panel deadline whenever present and valid.
  if (panelDeadlineRaw && String(panelDeadlineRaw).trim() !== '') {
    const rawPanel = String(panelDeadlineRaw).trim();
    const explicitMs = parseIstDate(rawPanel, { endOfDay: true });
    if (explicitMs === null) {
      return {
        bucket: 'UNCERTAIN',
        label: 'Invalid panel deadline',
        deadlineIst: null,
        calendarWorstCaseDeadlineIst: null,
        hoursRemaining: null,
        source: 'invalid_panel_date',
        isGuaranteed: false,
        note: `Could not parse explicit panel deadline "${panelDeadlineRaw}".`,
      };
    }
    const hours = (explicitMs - nowMs) / (3600 * 1000);
    const hasTime = hasExplicitTime(rawPanel);
    const ambig = isAmbiguousSlashDate(rawPanel);
    const caveats = [];
    if (!hasTime) caveats.push('Date-only panel deadline assumes 23:59:59 IST — verify exact cutoff hour in portal.');
    if (ambig) caveats.push('Ambiguous DD/MM vs MM/DD date — verify month/day in seller panel.');
    return {
      ...bucketFromHours(hours),
      deadlineIsoMs: explicitMs,
      deadlineIst: formatIstDate(explicitMs),
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: Math.round(hours * 10) / 10,
      source: 'panel_explicit',
      isGuaranteed: hasTime && !ambig,
      isAmbiguousDate: ambig,
      note: caveats.length
        ? `Uses explicit panel deadline (IST). ${caveats.join(' ')}`
        : 'Uses explicit deadline timestamp reported by seller panel (IST).',
    };
  }

  // 2. Check provider-specific eligibility (e.g., Delhivery requires forward Delivered status).
  const requiresDelivered = Boolean(providerRule.requires_delivered);
  const deliveredMs = parseIstDate(deliveredDateRaw, { endOfDay: true });
  const statusNorm = String(shipmentStatus || '').toLowerCase();
  const isRtoStatus = /\brto\b|return to origin/.test(statusNorm);
  const explicitlyNotDelivered = /\b(in\s*transit|undelivered|pending|manifested|picked|out\s*for\s*delivery|ofd|cancelled|canceled)\b/.test(statusNorm);
  const looksDelivered = !explicitlyNotDelivered && (statusNorm.includes('delivered') || (!statusNorm && deliveredMs !== null));

  if (requiresDelivered && isRtoStatus) {
    return {
      bucket: 'UNCERTAIN',
      label: 'Eligibility uncertain (RTO)',
      deadlineIst: null,
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: null,
      source: 'rto_status_check',
      isGuaranteed: false,
      note: 'Shipment status indicates RTO. Verify exact carrier claim eligibility in seller panel before disputing.',
    };
  }

  if (requiresDelivered && !looksDelivered) {
    return {
      bucket: 'UNCERTAIN',
      label: 'Eligibility uncertain (not yet delivered)',
      deadlineIst: null,
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: null,
      source: 'awaiting_delivery',
      isGuaranteed: false,
      note: 'Provider rule indicates claim window opens only after shipment is marked Delivered. Verify in seller panel.',
    };
  }

  const windowDays = Number.isInteger(providerRule.dispute_window_days) ? providerRule.dispute_window_days : null;
  const windowType = String(providerRule.window_type || '').toLowerCase().startsWith('working') ? 'working' : 'calendar';
  const anchorType = providerRule.deadline_anchor || (requiresDelivered ? 'delivered_date' : 'discrepancy_date');

  if (windowDays === null) {
    return {
      bucket: 'UNCERTAIN',
      label: 'Eligibility uncertain (no configured rule)',
      deadlineIst: null,
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: null,
      source: 'missing_rule',
      isGuaranteed: false,
      note: 'No verified dispute window configured for this provider. Check seller panel directly.',
    };
  }

  const anchorRaw = anchorType === 'delivered_date' ? deliveredDateRaw : discrepancyDateRaw;
  const anchorMs = parseIstDate(anchorRaw, { endOfDay: true });
  if (anchorMs === null) {
    const rawNotice = anchorRaw ? `Invalid ${anchorType} "${anchorRaw}"` : `Missing ${anchorType}`;
    return {
      bucket: 'UNCERTAIN',
      label: 'Eligibility uncertain',
      deadlineIst: null,
      calendarWorstCaseDeadlineIst: null,
      hoursRemaining: null,
      source: 'missing_or_invalid_anchor',
      isGuaranteed: false,
      note: `${rawNotice}. Cannot estimate deadline reliably; verify seller panel.`,
    };
  }

  const deadlineMs = addDaysIst(anchorMs, windowDays, {
    windowType,
    holidays: holidaySet,
    excludeSaturdays,
  });
  const worstCaseMs =
    windowType === 'working'
      ? addDaysIst(anchorMs, windowDays, { windowType: 'calendar', holidays: holidaySet, excludeSaturdays })
      : deadlineMs;
  const hours = (deadlineMs - nowMs) / (3600 * 1000);
  const worstCaseIst = formatIstDate(worstCaseMs);
  const ambigAnchor = isAmbiguousSlashDate(String(anchorRaw || ''));
  const futureAnchor = anchorMs > nowMs + DAY_MS;
  const extraCaveats = [];
  if (ambigAnchor) extraCaveats.push(`Ambiguous slash date "${anchorRaw}" (parsed as DD/MM/YYYY) — verify month/day.`);
  if (futureAnchor) extraCaveats.push(`Anchor date "${anchorRaw}" is in the future relative to reference date — check clock/date format.`);
  const caveat =
    (windowType === 'working'
      ? `Estimated ${windowDays} working days from ${anchorType} (excludes Sundays${excludeSaturdays ? ', Saturdays' : ''} & configured holidays). Worst-case ${windowDays} calendar-day cutoff: ${worstCaseIst}. Verify exact panel cutoff.`
      : `Estimated ${windowDays} calendar days from ${anchorType}. Verify exact panel cutoff.`) +
    (extraCaveats.length ? ` ${extraCaveats.join(' ')}` : '');

  return {
    ...bucketFromHours(hours),
    deadlineIsoMs: deadlineMs,
    deadlineIst: formatIstDate(deadlineMs),
    calendarWorstCaseDeadlineIst: windowType === 'working' ? worstCaseIst : null,
    hoursRemaining: Math.round(hours * 10) / 10,
    source: 'estimated_rule',
    isGuaranteed: false,
    isAmbiguousDate: ambigAnchor,
    isFutureAnchor: futureAnchor,
    note: caveat,
  };
}

function bucketFromHours(hours) {
  if (hours <= 0) {
    return { bucket: 'EXPIRED', label: 'Expired' };
  }
  if (hours <= 24) {
    return { bucket: 'EXPIRING_24H', label: 'Expiring ≤ 24h' };
  }
  if (hours <= 48) {
    return { bucket: 'EXPIRING_48H', label: 'Expiring ≤ 48h' };
  }
  if (hours <= 120) {
    return { bucket: 'EXPIRING_5D', label: 'Expiring ≤ 5 days' };
  }
  return { bucket: 'OPEN', label: 'Open' };
}



/* ===== src/evidence.mjs ===== */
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
function classifyEvidenceFile(filename) {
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
const EVIDENCE_TYPE_LABELS = Object.freeze({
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
function matchEvidenceFiles(shipments, files, verifiedKeys = new Set()) {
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



/* ===== src/rules-data.mjs ===== */
// Auto-generated by app/build_offline.mjs from config/courier-rules.json (source_urls live in config/courier-rules.json)
const COURIER_RULES_JSON = {
  "schema_version": "1.0.0",
  "verified_date": "2026-12-28",
  "currency": "INR",
  "disclaimer": "Public reference defaults only. Account-specific rate cards, B2B/heavy cargo contracts, and live panel countdowns always take precedence over these defaults.",
  "holiday_calendar_note": "CONFIGURABLE & ILLUSTRATIVE DEFAULT ONLY. Public Indian gazetted/national holiday dates vary by year, state, and courier hub operations (notably Holi/Diwali lunar dates). Verify actual courier working-day exclusions in your active Shiprocket/Delhivery panel and edit this list as needed.",
  "default_holidays_2026_2027": [
    {
      "date": "2026-01-26",
      "name": "Republic Day",
      "type": "national_illustrative"
    },
    {
      "date": "2026-03-04",
      "name": "Holi (illustrative — verify state/lunar date)",
      "type": "configurable_illustrative"
    },
    {
      "date": "2026-04-03",
      "name": "Good Friday (illustrative)",
      "type": "configurable_illustrative"
    },
    {
      "date": "2026-08-15",
      "name": "Independence Day",
      "type": "national_illustrative"
    },
    {
      "date": "2026-10-02",
      "name": "Gandhi Jayanti",
      "type": "national_illustrative"
    },
    {
      "date": "2026-10-20",
      "name": "Dussehra (illustrative — verify lunar date)",
      "type": "configurable_illustrative"
    },
    {
      "date": "2026-11-08",
      "name": "Diwali (illustrative — verify lunar date)",
      "type": "configurable_illustrative"
    },
    {
      "date": "2026-12-25",
      "name": "Christmas Day",
      "type": "configurable_illustrative"
    },
    {
      "date": "2027-01-26",
      "name": "Republic Day",
      "type": "national_illustrative"
    },
    {
      "date": "2027-08-15",
      "name": "Independence Day",
      "type": "national_illustrative"
    },
    {
      "date": "2027-10-02",
      "name": "Gandhi Jayanti",
      "type": "national_illustrative"
    },
    {
      "date": "2027-12-25",
      "name": "Christmas Day",
      "type": "configurable_illustrative"
    }
  ],
  "providers": {
    "shiprocket": {
      "display_name": "Shiprocket (Aggregator)",
      "volumetric_divisor": 5000,
      "divisor_overrides": {
        "FEDEX_SURFACE": 4500,
        "FEDEX_SURFACE_LIGHT": 4500,
        "FEDEX_SURFACE_MIN": 4500,
        "ARAMEX": 6000,
        "DTDC_SURFACE": 4750
      },
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": false,
        "max_dead_weight_g": null,
        "requires_explicit_packaging_type": true,
        "note": "No blanket Shiprocket flyer exemption verified; apply courier-specific rule (e.g., Delhivery flyer rule only when underlying courier is Delhivery and confirmed)."
      },
      "dispute_window_days": 7,
      "window_type": "working_days",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": true,
      "requires_delivered": false,
      "max_bulk_rows": null,
      "max_active_claims_per_awb_type": null,
      "resolution_sla_note": "Official docs cite 5-6 working days, 5-7 working days, or minimum 7 days. Early COD fees (D+2 0.99%, D+3 0.69%, D+4 0.49%) are GST-inclusive.",
      "escalation_contacts": {
        "rejected_or_auto_accepted_weight_disputes": "weight.desk@shiprocket.com",
        "escalation_manager": "escalation@shiprocket.com",
        "grievance_nodal_officer": "grievance@shiprocket.com"
      },
      "uncertain_flags": [
        "window_wording_7_working_days_vs_7_days",
        "saturday_dispute_clock_not_explicitly_documented",
        "resolution_sla_varies_5_to_7_working_days",
        "slab_rounding_500g_domestic_vs_next_full_kg_doc_note",
        "bulk_dispute_upload_cap_not_publicly_verified",
        "courier_specific_divisor_must_be_checked_on_rate_card"
      ]
    },
    "delhivery": {
      "display_name": "Delhivery One (Direct B2C)",
      "volumetric_divisor": 5000,
      "divisor_overrides": {
        "SURFACE": 5000,
        "EXPRESS": 5000
      },
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": true,
        "max_dead_weight_g": 1000,
        "requires_explicit_packaging_type": true,
        "packaging_values": [
          "flyer",
          "polybag"
        ],
        "note": "Official help doc states flyer/polybag shipments are charged on dead weight only up to 1 kg. Require explicit packaging_type confirmation before flagging high-confidence dispute."
      },
      "dispute_window_days": 30,
      "window_type": "calendar_days_post_delivery",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": false,
      "requires_delivered": true,
      "max_bulk_rows": 3000,
      "max_active_claims_per_awb_type": 1,
      "resolution_sla_note": "Not publicly verified as fixed SLA across all claim types; auto-rejected claims can be escalated via 'Need Help?' on closed claim.",
      "uncertain_flags": [
        "alternate_4000_divisor_mentioned_in_one_help_snippet_verify_contract",
        "general_under_1kg_dead_weight_wording_vs_flyer_only_enforcement",
        "universal_min_weight_and_slab_step_rate_card_dependent",
        "b2b_heavy_cft_divisor_not_covered_by_b2c_default"
      ]
    },
    "xpressbees": {
      "display_name": "XpressBees",
      "volumetric_divisor": 5000,
      "divisor_overrides": {},
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": false,
        "max_dead_weight_g": null,
        "requires_explicit_packaging_type": true,
        "note": "Flyer exemption not publicly verified for XpressBees."
      },
      "dispute_window_days": 7,
      "window_type": "working_days",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": true,
      "requires_delivered": false,
      "max_bulk_rows": null,
      "max_active_claims_per_awb_type": null,
      "uncertain_flags": [
        "official_public_divisor_table_not_verified",
        "custom_contracts_may_use_4000_or_4500_divisor",
        "direct_claim_window_not_publicly_verified_uses_aggregator_7d_default",
        "slab_step_and_min_weight_not_publicly_verified",
        "flyer_rule_not_publicly_verified",
        "bulk_upload_limit_not_publicly_verified"
      ]
    },
    "dtdc": {
      "display_name": "DTDC",
      "volumetric_divisor": 5000,
      "divisor_overrides": {
        "AIR": 5000,
        "INTERNATIONAL": 5000,
        "SURFACE": 4750
      },
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": false,
        "max_dead_weight_g": null,
        "requires_explicit_packaging_type": true,
        "note": "Flyer exemption not publicly verified for DTDC."
      },
      "dispute_window_days": null,
      "window_type": "working_days",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": true,
      "requires_delivered": false,
      "max_bulk_rows": null,
      "max_active_claims_per_awb_type": null,
      "uncertain_flags": [
        "surface_divisor_4750_from_secondary_aggregator_docs_only",
        "official_dtdc_public_claim_window_not_verified",
        "slab_step_and_min_weight_not_publicly_verified",
        "flyer_rule_not_publicly_verified",
        "bulk_upload_limit_not_publicly_verified"
      ]
    },
    "bluedart": {
      "display_name": "Blue Dart",
      "volumetric_divisor": 5000,
      "divisor_overrides": {
        "AIR_EXPRESS": 5000
      },
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": false,
        "max_dead_weight_g": null,
        "requires_explicit_packaging_type": true,
        "note": "Flyer exemption not publicly verified for Blue Dart."
      },
      "dispute_window_days": null,
      "window_type": "working_days",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": true,
      "requires_delivered": false,
      "max_bulk_rows": null,
      "max_active_claims_per_awb_type": null,
      "uncertain_flags": [
        "surfaceline_apex_divisor_contract_dependent_not_publicly_verified",
        "cft_2700_rule_1cft_equals_27000cm3_equals_10kg_never_divide_by_27000",
        "official_public_dispute_window_not_verified",
        "slab_step_and_min_weight_not_publicly_verified",
        "flyer_rule_not_publicly_verified",
        "bulk_upload_limit_not_publicly_verified"
      ]
    },
    "generic": {
      "display_name": "Generic / Custom Rate Card",
      "volumetric_divisor": 5000,
      "divisor_overrides": {},
      "slab_step_g": 500,
      "min_weight_g": 500,
      "flyer_rule": {
        "enabled": false,
        "max_dead_weight_g": null,
        "requires_explicit_packaging_type": true,
        "note": "Disabled by default; enable only if your carrier contract grants a flyer dead-weight cap."
      },
      "dispute_window_days": null,
      "window_type": "calendar_days",
      "count_saturday_as_working_day_default": true,
      "auto_accept_on_expiry": false,
      "requires_delivered": false,
      "max_bulk_rows": null,
      "max_active_claims_per_awb_type": null,
      "uncertain_flags": [
        "user_must_configure_all_values_from_signed_rate_card"
      ]
    }
  }
};



/* ===== src/rules.mjs ===== */
/**
 * WeightGuard — Versioned courier rule configuration & lookup helpers.
 *
 * Single source of truth: loads config/courier-rules.json via auto-generated
 * src/rules-data.mjs (synced by app/build_offline.mjs). Never hardcode rules
 * separately from config/courier-rules.json.
 */
/* bundled import from src/rules.mjs */
function buildDefaultRules(raw) {
  const holidaysObj = Array.isArray(raw.default_holidays_2026_2027) ? raw.default_holidays_2026_2027 : [];
  const providers = {};
  for (const [key, p] of Object.entries(raw.providers || {})) {
    const anchor = p.deadline_anchor || (p.requires_delivered ? 'delivered_date' : 'discrepancy_date');
    providers[key] = {
      ...p,
      deadline_anchor: anchor,
      divisor_varies_by_service: true,
      flyer_rule: {
        ...(p.flyer_rule || {}),
        requires_strict_flyer_confirmation: Boolean(p.flyer_rule?.requires_explicit_packaging_type ?? true),
      },
    };
  }
  const satWorking = providers.shiprocket?.count_saturday_as_working_day_default ?? true;
  return Object.freeze({
    ...raw,
    default_holidays_2026_2027: holidaysObj,
    default_holidays: holidaysObj.map((h) => (typeof h === 'string' ? h : h.date)).filter(Boolean),
    // Conservative default per POLICY_CONFLICTS.md C1: count Saturday as working day so warnings fire earlier.
    exclude_saturdays: !satWorking,
    providers,
  });
}
const DEFAULT_HOLIDAYS_2026_2027 = Object.freeze(COURIER_RULES_JSON.default_holidays_2026_2027 || []);
const DEFAULT_COURIER_RULES = buildDefaultRules(COURIER_RULES_JSON);
function normalizeHolidays(rulesConfig) {
  if (!rulesConfig) return DEFAULT_COURIER_RULES.default_holidays;
  if (Array.isArray(rulesConfig.default_holidays)) {
    return rulesConfig.default_holidays.map((h) => (typeof h === 'string' ? h : h?.date)).filter(Boolean);
  }
  if (Array.isArray(rulesConfig.default_holidays_2026_2027)) {
    return rulesConfig.default_holidays_2026_2027.map((h) => (typeof h === 'string' ? h : h?.date)).filter(Boolean);
  }
  return [];
}

/**
 * Resolve service/courier-specific volumetric divisor override (never hardcode 5000 blindly).
 * Precedence: rate_card divisor (caller) > service/courier override > provider default.
 */
function resolveServiceDivisor(providerRule, courierName = '', serviceName = '') {
  const overrides = providerRule?.divisor_overrides;
  if (overrides && typeof overrides === 'object') {
    const c = String(courierName || '').toLowerCase();
    const s = String(serviceName || '').toLowerCase();
    const combined = `${c} ${s}`;

    if (combined.includes('aramex') && overrides.ARAMEX) {
      return { divisor: Number(overrides.ARAMEX), source: 'service_override_aramex' };
    }
    if (combined.includes('fedex')) {
      if (combined.includes('min') && overrides.FEDEX_SURFACE_MIN) {
        return { divisor: Number(overrides.FEDEX_SURFACE_MIN), source: 'service_override_fedex_surface_min' };
      }
      if (combined.includes('light') && overrides.FEDEX_SURFACE_LIGHT) {
        return { divisor: Number(overrides.FEDEX_SURFACE_LIGHT), source: 'service_override_fedex_surface_light' };
      }
      if ((combined.includes('surface') || !s.trim() || (!s.includes('air') && !s.includes('priority') && !s.includes('express'))) && overrides.FEDEX_SURFACE) {
        return { divisor: Number(overrides.FEDEX_SURFACE), source: 'service_override_fedex_surface' };
      }
    }
    if (c.includes('dtdc') && (s.includes('surface') || c.includes('surface')) && overrides.DTDC_SURFACE) {
      return { divisor: Number(overrides.DTDC_SURFACE), source: 'service_override_dtdc_surface' };
    }
    if (s.includes('international') && overrides.INTERNATIONAL) {
      return { divisor: Number(overrides.INTERNATIONAL), source: 'service_override_international' };
    }
    if (s.includes('air') && s.includes('express') && overrides.AIR_EXPRESS) {
      return { divisor: Number(overrides.AIR_EXPRESS), source: 'service_override_air_express' };
    }
    if (s.includes('air') && overrides.AIR) {
      return { divisor: Number(overrides.AIR), source: 'service_override_air' };
    }
    if ((s.includes('surface') || c.includes('surface')) && overrides.SURFACE) {
      return { divisor: Number(overrides.SURFACE), source: 'service_override_surface' };
    }
    if (s.includes('express') && overrides.EXPRESS) {
      return { divisor: Number(overrides.EXPRESS), source: 'service_override_express' };
    }
  }
  const fallback = Number(providerRule?.volumetric_divisor);
  if (Number.isFinite(fallback) && fallback > 0) {
    return { divisor: fallback, source: 'provider_rule' };
  }
  return { divisor: 5000, source: 'default_assumed' };
}
function resolveProviderRule(rulesConfig, providerName = '', courierName = '') {
  const cfg = rulesConfig && rulesConfig.providers ? rulesConfig : DEFAULT_COURIER_RULES;
  const p = String(providerName || '').toLowerCase().trim();
  const c = String(courierName || '').toLowerCase().trim();

  // Explicit provider takes precedence over courier description (e.g., "Delhivery via Shiprocket" when provider='delhivery').
  let key = null;
  if (p && p !== 'generic') {
    if (p.includes('shiprocket')) key = 'shiprocket';
    else if (p.includes('delhivery')) key = 'delhivery';
    else if (p.includes('xpressbees') || p.includes('xpress bees')) key = 'xpressbees';
    else if (p.includes('dtdc')) key = 'dtdc';
    else if (p.includes('bluedart') || p.includes('blue dart')) key = 'bluedart';
  }
  if (!key) {
    if (c.includes('shiprocket')) key = 'shiprocket';
    else if (c.includes('delhivery')) key = 'delhivery';
    else if (c.includes('xpressbees') || c.includes('xpress bees')) key = 'xpressbees';
    else if (c.includes('dtdc')) key = 'dtdc';
    else if (c.includes('bluedart') || c.includes('blue dart')) key = 'bluedart';
    else key = 'generic';
  }

  return {
    providerKey: key,
    ...(cfg.providers[key] || cfg.providers.generic || DEFAULT_COURIER_RULES.providers.generic),
  };
}



/* ===== src/engine.mjs ===== */
/**
 * WeightGuard — Deterministic Weight Audit Engine, Explainable Discrepancy Detector,
 * Financial Rollup (zero double-counting), Prevention Engine & Pre-Shipment Calculator.
 *
 * Pure ES module (Node 20+ and browsers, zero external dependencies).
 * Financial decisions are 100% deterministic. Statistical anomaly checks are strictly
 * advisory (LOW CONFIDENCE / MANUAL REVIEW) and never replace exact formulas.
 * Never accuses any courier of fraud.
 */
/* bundled import from src/engine.mjs */
/* bundled import from src/engine.mjs */
/* bundled import from src/engine.mjs */
/* bundled import from src/engine.mjs */
/* bundled import from src/engine.mjs */
const EPS = 1e-6;
const CLASSIFICATIONS = Object.freeze({
  HIGH: 'HIGH CONFIDENCE',
  MEDIUM: 'MEDIUM CONFIDENCE',
  LOW: 'LOW CONFIDENCE',
  MANUAL: 'MANUAL REVIEW',
  INSUFFICIENT: 'INSUFFICIENT DATA',
  NONE: 'NO DISCREPANCY',
});
const FLYER_TYPES = new Set([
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
function isFlyerPackaging(rawType) {
  const norm = String(rawType || '').trim().toLowerCase();
  if (!norm) return false;
  if (FLYER_TYPES.has(norm)) return true;
  return /\b(flyer|poly\s*-?\s*bag|courier\s*bag)\b/.test(norm);
}

/**
 * Ceiling-round weight in grams to billing slab with minimum weight floor.
 * Includes floating-point epsilon guard so exact 1000g never rounds to 1500g.
 */
function roundToBillingSlab(weightG, minWeightG = 500, slabStepG = 500) {
  if (typeof weightG !== 'number' || !Number.isFinite(weightG) || weightG <= 0) {
    return null;
  }
  const minW = Number.isFinite(minWeightG) && minWeightG > 0 ? minWeightG : 500;
  const step = Number.isFinite(slabStepG) && slabStepG > 0 ? slabStepG : 500;
  const floored = Math.max(weightG, minW);
  return Math.ceil((floored - 1e-6) / step) * step;
}
function computeVolumetricGrams(lengthCm, breadthCm, heightCm, divisor = 5000) {
  if (![lengthCm, breadthCm, heightCm, divisor].every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    return null;
  }
  const kg = (lengthCm * breadthCm * heightCm) / divisor;
  return Math.round(kg * 1e9) / 1e6; // Clean precision to 0.000001 g
}
function buildSkuIndex(skuTable, mapping = null) {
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
function buildRateCardList(rateTable, mapping = null) {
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
function matchRateCard(rateCards, courier, service, zone) {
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
function calculateChargeBreakdown(slabWeightG, rateCard, { isRto = false, includeCod = false } = {}) {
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
function calculateChargeFromRateCard(slabWeightG, rateCard, opts = {}) {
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
function auditShipments({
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
function buildPreventionRecommendations({ results, counts, courierSummary, skuSummary, rateCardsCount }) {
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
      detail: `${topCourier.discrepancies} of ${topCourier.total} shipments were flagged for review. Ask the courier to re-measure a few of these parcels with you.`,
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
function calculatePreShipment({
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



/* ===== src/reconcile.mjs ===== */
/**
 * WeightGuard v1.2 — Billing anomaly extensions (Zone Mismatch PP15,
 * RTO-on-Delivered PP30, Surcharge/FSC/ODA/GST Drift PP31), Flat-Zone
 * Break-Even Comparator (PP24), and Local 3-Hop COD Remittance Reconciler (PP28).
 *
 * Pure ES module, zero external deps, zero fabricated numbers.
 */
/* bundled import from src/reconcile.mjs */
/* bundled import from src/reconcile.mjs */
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
function normalizeZoneLabel(raw) {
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
function detectBillingAnomalies({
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
function compareFlatZoneBreakEven({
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
function reconcileCodRemittance({ ordersTable, remittanceTable, toleranceInr = 1.0 }) {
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



/* ===== src/escalation.mjs ===== */
/**
 * WeightGuard v1.2 — Polite Tier 1–3 Escalation & Hub-Proof Demand Letters
 * (PP07, PP08, PP17) plus Printable Weight Freeze 6-Photo SKU Checklist (PP10, PP35).
 *
 * Uses verified public escalation contacts from config/courier-rules.json.
 * Never accuses any carrier of fraud; focuses on factual verification & hub proof.
 */
/* bundled import from src/escalation.mjs */
/* bundled import from src/escalation.mjs */
function getEscalationContacts(providerKey) {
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
function generateEscalationLetter(row, stage = 'tier1', evidenceMatch = null) {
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
function buildWeightFreezeChecklist(repeatSkus = [], maxSkus = 10) {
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



/* ===== src/disputes.mjs ===== */
/**
 * WeightGuard — Dispute draft preparation, official blank Delhivery template
 * preservation (strict column classifier), duplicate-claim blocker, batch
 * splitter, and 12-state Claim Lifecycle Tracker.
 *
 * Never auto-logs into or submits claims to any courier portal.
 */
/* bundled import from src/disputes.mjs */
const LIFECYCLE_STATES = Object.freeze([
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
const PRE_CLAIM_STATES = new Set(['Detected', 'Reviewed', 'Evidence incomplete', 'Ready for submission']);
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
function canSubmitClaim(row, { requireKnownAmount = false } = {}) {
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
function getEvidenceStatus(row, evidenceMatch = null) {
  const status = evidenceMatch?.status || 'MISSING';
  if (status === 'MISSING' && row.classification === 'NO DISCREPANCY' && PRE_CLAIM_STATES.has(row.lifecycleState)) {
    return 'NOT_NEEDED';
  }
  return status;
}

const CLASS_ORDER = ['HIGH CONFIDENCE', 'MEDIUM CONFIDENCE', 'MANUAL REVIEW', 'LOW CONFIDENCE', 'INSUFFICIENT DATA', 'NO DISCREPANCY'];

/** Sort by time left. Closed windows and unknown deadlines come after open ones. */
function compareByDeadline(a, b) {
  const rank = (r) => (r.deadline?.bucket === 'EXPIRED' ? 2 : Number.isFinite(r.deadline?.hoursRemaining) ? 0 : 1);
  return rank(a) - rank(b) || (rank(a) === 0 ? a.deadline.hoursRemaining - b.deadline.hoursRemaining : 0);
}

/** Work order: claims that can be filed now, then the rest by confidence, urgency and amount. Duplicates come last. */
function compareByPriority(a, b) {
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
function generateDisputeDraft(row, evidenceMatch = null) {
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
function parseBlankClaimTemplate(rawCsv) {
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
function buildBulkClaimCsv(rows, { template = null, maxBulkRows = 3000 } = {}) {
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
function buildBulkClaimBatches(rows, { template = null, maxBulkRows = 3000 } = {}) {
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
function exportTrackerState(overridesMap, meta = {}) {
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
function importTrackerState(rawJson) {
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



/* ===== ../engine-v2/pipeline.mjs ===== */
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
/* bundled import from ../engine-v2/pipeline.mjs */
/* bundled import from ../engine-v2/pipeline.mjs */
/* bundled import from ../engine-v2/pipeline.mjs */
/* bundled import from ../engine-v2/pipeline.mjs */
/* bundled import from ../engine-v2/pipeline.mjs */
/* bundled import from ../engine-v2/pipeline.mjs */
const ENGINE_VERSION = '2.0.0';

/**
 * Derive a deterministic 7-stage audit trace for a single audited row.
 */
function buildShipmentTrace(row, evidenceMatch = null, rulesConfig = DEFAULT_COURIER_RULES) {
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

const traceGrams = (g) => `${Number(g).toLocaleString('en-IN')} g`;

/**
 * The same seven steps in plain words, for people who do not read the JSON.
 */
function explainTrace(row, trace) {
  const [read, rule, weight, billing, deadline, evidence, decision] = trace.stages;
  const fair = row.classification === 'NO DISCREPANCY' && !row.hasActiveExistingClaim;
  const word = { OK: 'OK', FLAG: 'Problem', WARN: 'Check', HOLD: 'Check' };
  const step = (title, status, text) => ({ title, status: word[status] || status, text });

  const from =
    row.divisorSource === 'rate_card' ? 'from the rate card'
      : row.divisorSource === 'default_assumed' ? 'assumed, so check the contract'
        : "from the courier's rules";
  let weightText = 'The weights cannot be compared safely, so a person has to look.';
  if (weight.status !== 'HOLD' && row.expectedSlabG !== null && row.chargedWeightG !== null) {
    const diff = Math.round((row.chargedWeightG - row.expectedSlabG) * 100) / 100;
    const compared = diff === 0 ? 'which matches' : `which is ${traceGrams(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`;
    weightText = `The fair slab is ${traceGrams(row.expectedSlabG)}. The courier billed ${traceGrams(row.chargedWeightG)}, ${compared}.`;
  }

  const dl = row.deadline || {};
  let dlText = 'The deadline could not be worked out. Check the courier panel.';
  let dlStatus = deadline.status;
  if (fair) {
    dlText = 'The charge is fair, so there is no deadline to meet.';
    dlStatus = 'OK';
  } else if (dl.bucket === 'SUBMITTED') dlText = 'A claim is already open.';
  else if (dl.bucket === 'EXPIRED') dlText = `The time to dispute appears to have ended${dl.deadlineIst ? ` on ${dl.deadlineIst}` : ''}.`;
  else if (dl.deadlineIst) {
    dlText = dl.source === 'panel_explicit'
      ? `The last date is ${dl.deadlineIst}, as printed in the file.`
      : `The last date is about ${dl.deadlineIst}, estimated from the courier's rule. Check the panel.`;
  }

  const files = evidence.output.files.length;
  const evText =
    evidence.output.status === 'NOT_NEEDED' ? 'The charge is fair, so no photos are needed.'
      : files === 0 ? 'No photos are matched yet.'
        : evidence.output.status === 'VERIFIED_COMPLETE' ? 'Photos are matched and checked by a person.'
          : `Photos matched by file name: ${files}. A person still has to look at them.`;

  return [
    step('Read the row', read.status,
      row.isDuplicate ? 'This row is a repeat, so it is left out of the totals.'
        : read.status === 'OK' ? `Row ${row.sourceRow} was read without a problem.`
          : `Row ${row.sourceRow} was read, but some values need a check.`),
    step('Pick the rule', rule.status,
      `${row.courier || 'Courier'}: divisor ${row.divisor} ${from}, billed in steps of ${traceGrams(row.slabStepG)}.${row.isFlyerEligible ? ' It is a flyer of 1 kg or less, so only the scale weight counts.' : ''}`),
    step('Work out the weight', weight.status, weightText),
    step('Check the billing', billing.status,
      billing.output.billingFlags.length ? billing.output.billingFlags.map((f) => f.reason).join(' ')
        : billing.status === 'WARN' ? 'There is no rate card, so the rupee amount was not checked.'
          : 'Nothing wrong found in zone, return or surcharge.'),
    step('Count the days', dlStatus, dlText),
    step('Look for proof', evidence.status, evText),
    step('Decide', decision.status,
      fair ? 'The charge is fair.'
        : decision.inputs.claimEligible ? 'The charge looks wrong and can be disputed. A person sends the claim.'
          : decision.inputs.claimGateReason),
  ];
}

/**
 * Copies of the rules and rate cards with one volumetric divisor everywhere, for a "what if" run.
 * The originals are not changed.
 */
function withDivisor({ rulesConfig = DEFAULT_COURIER_RULES, rateCards = [], divisor }) {
  if (!Number.isFinite(divisor) || divisor <= 0) throw new RangeError('Volumetric divisor must be a positive number.');
  const rules = structuredClone(rulesConfig);
  for (const p of Object.values(rules.providers)) {
    p.volumetric_divisor = divisor;
    p.divisor_overrides = {};
  }
  return { rulesConfig: rules, rateCards: rateCards.map((c) => ({ ...c, divisor })) };
}

/**
 * Run the full standalone traceable Engine v2 over a parsed table.
 */
function runEnginePipeline({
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



/* ===== src/demo-data.mjs ===== */
// Auto-generated by app/build_offline.mjs
// SYNTHETIC DATA — DEMONSTRATION ONLY
const DEMO_PACK = {
  watermark: 'SYNTHETIC DATA — DEMONSTRATION ONLY',
  shipmentsCsv: "AWB,Order ID,Shipment ID,Provider,Courier,Service,Zone,SKU,Quantity,Package Count,Packaging Type,Status,Discrepancy Date,Delivered Date,Panel Deadline,Applied Weight (g),Dead Weight (g),Charged Weight (g),Length (cm),Breadth (cm),Height (cm),Applied Amount,Charged Amount,Additional Charge,Claim ID,Claim Status,Is RTO,Customer Name,Phone,Remarks\r\n000900000001,DEMO-MAND-001,SHP-0001,shiprocket,Delhivery,Surface,Z1,LAMP-CERAMIC,1,1,box,Delivered,2026-12-24,2026-12-26,,400,400,1500,30,20,10,45,109,64,,,false,SYNTHETIC USER A,9000000001,SYNTHETIC DATA — DEMONSTRATION ONLY: Mandatory 400g / 30x20x10cm => 1.2kg => 1.5kg slab (valid)\r\n000900000002,DEMO-FLYER-002,SHP-0002,delhivery,Delhivery,Surface,Z2,KURTA-COT-M,1,1,flyer,Delivered,2026-12-20,2026-12-22,,315,315,1500,28,22,10,55,135,80,,,false,SYNTHETIC USER B,9000000002,SYNTHETIC DATA — DEMONSTRATION ONLY: Flyer parcel <= 1kg billed volumetric\r\n000900000999,DEMO-BND-999,SHP-0999,shiprocket,XpressBees,Surface,Z1,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-26,2026-12-27,2026-12-29,999,999,1000,16,16,15,72,72,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 999g => 1000g slab\r\n000900001000,DEMO-BND-1000,SHP-1000,delhivery,Delhivery,Surface,Z1,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-18,2026-12-20,,1000,1000,1500,25,20,14,77,109,32,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 1000g flyer charged 1500g\r\n000900001001,DEMO-BND-1001,SHP-1001,delhivery,Delhivery,Surface,Z1,TOTE-1001G,1,1,flyer,Delivered,2026-12-18,2026-12-20,,1001,1001,1500,20,18,8,109,109,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 1001g => 1500g valid slab (exceeds 1kg flyer cap)\r\n000900000006,DEMO-SLAB-006,SHP-0006,shiprocket,XpressBees,Surface,Z2,SERUM-30ML,1,1,box,Delivered,2026-12-22,2026-12-24,2026-12-28,280,280,2500,14,10,8,52,204,152,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Overcharged 2500g vs expected 500g slab\r\n000900000007,DEMO-NODIM-007,SHP-0007,shiprocket,DTDC,Surface,Z1,UNKNOWN-SKU,1,1,,In Transit,2026-12-25,,,350,350,1500,,,,50.4,123.9,73.5,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Missing dimensions & packaging type\r\n000900000006,DEMO-SLAB-006,SHP-0006,shiprocket,XpressBees,Surface,Z2,SERUM-30ML,1,1,box,Delivered,2026-12-22,2026-12-24,2026-12-28,280,280,2500,14,10,8,52,204,152,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Duplicate export row\r\n000900000009,DEMO-CLM-009,SHP-0009,delhivery,Delhivery,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-10,2026-12-12,,940,940,3000,34,22,13,109,205,96,DLV-CLM-7712,Under review,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Already submitted active claim\r\n000900000010,DEMO-EXP-010,SHP-0010,shiprocket,XpressBees,Surface,Z1,SERUM-30ML,1,1,box,Delivered,2026-12-01,2026-12-03,,280,280,1500,14,10,8,42,102,60,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Expired Shiprocket window\r\n000900000011,DEMO-BADDT-011,SHP-0011,shiprocket,Delhivery,Surface,Z1,CABLE-USBC-2M,1,1,flyer,Delivered,2026-02-30,32/13/2026,,120,120,1000,18,12,3,,,,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Invalid date & missing rate amounts\r\n000900000012,DEMO-NEG-012,SHP-0012,generic,Blue Dart,Air,Z3,SERUM-30ML,1,1,box,Delivered,2026-12-23,2026-12-25,,-200,-200,1000,14,10,8,85,-50,,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Negative weight & charge rejected\r\n000900000013,DEMO-UNIT-013,SHP-0013,shiprocket,XpressBees,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-24,2026-12-25,,500000,500000,500,26,20,2,42,42,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: 1000x unit mismatch check\r\n000900000014,DEMO-MPS-014,SHP-0014,delhivery,Delhivery,Surface,Z2,SNEAKER-UK9,2,2,box,Delivered,2026-12-21,2026-12-24,,1880,1880,4500,,,,175,375,200,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY: Multi-package shipment manual review\r\n000900000015,DEMO-RTO-015,SHP-0015,shiprocket,DTDC,Express,Z9,CUSHION-FLUFF,1,1,box,RTO Delivered,2026-12-26,2026-12-27,,510,510,5000,40,40,15,,,,,,true,,,=CMD|' /C calc'!A0 SYNTHETIC DATA — DEMONSTRATION ONLY: Formula-escape + RTO + missing rate card\r\n001000000015,SYN-ORD-00015,SYN-SHP-00015,shiprocket,Blue Dart,Air,Z3,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-15,2026-12-17,,999,999,1000,16,16,15,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000016,SYN-ORD-00016,SYN-SHP-00016,shiprocket,Delhivery,Surface,Z1,LAMP-CERAMIC,1,1,box,Delivered,2026-12-24,2026-12-26,,400,400,1500,30,20,10,109,109,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000017,SYN-ORD-00017,SYN-SHP-00017,shiprocket,Delhivery,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-02,2026-12-04,,250,250,1000,26,20,2,45,77,32,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000018,SYN-ORD-00018,SYN-SHP-00018,shiprocket,DTDC,Surface,Z1,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-26,2026-12-28,,1000,1000,1500,,,,83,118,35,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000019,SYN-ORD-00019,SYN-SHP-00019,shiprocket,Delhivery,Surface,Z1,SNEAKER-UK9,2,1,box,Delivered,2026-12-02,2026-12-04,,1660,1660,2000,36,24,17,141,141,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000020,SYN-ORD-00020,SYN-SHP-00020,shiprocket,DTDC,Surface,Z1,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-14,2026-12-16,,1000,1000,1000,16,16,15,83,83,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000021,SYN-ORD-00021,SYN-SHP-00021,shiprocket,DTDC,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-24,2026-12-26,,250,250,500,26,20,2,48,48,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000022,SYN-ORD-00022,SYN-SHP-00022,shiprocket,Blue Dart,Air,Z3,TOTE-1001G,1,1,flyer,RTO Delivered,2026-12-26,2026-12-28,,1001,1001,1500,20,18,8,215,215,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000023,SYN-ORD-00023,SYN-SHP-00023,shiprocket,Blue Dart,Air,Z3,KURTA-COT-M,2,1,flyer,Delivered,2026-12-24,2026-12-26,,595,595,1000,30,24,7,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000024,SYN-ORD-00024,SYN-SHP-00024,shiprocket,XpressBees,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-24,2026-12-26,,250,250,1500,26,20,2,42,102,60,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000025,SYN-ORD-00025,SYN-SHP-00025,shiprocket,Delhivery,Surface,Z1,SERUM-30ML,1,1,box,Delivered,2026-12-24,2026-12-26,,280,280,500,14,10,8,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000026,SYN-ORD-00026,SYN-SHP-00026,shiprocket,DTDC,Surface,Z1,LAMP-CERAMIC,1,1,box,Delivered,2026-12-22,2026-12-24,,400,400,2000,30,20,10,118,153,35,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000027,SYN-ORD-00027,SYN-SHP-00027,delhivery,Delhivery,Surface,Z2,CUSHION-FLUFF,1,1,box,Delivered,2026-12-17,2026-12-19,,510,510,5500,,,,415,455,40,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000028,SYN-ORD-00028,SYN-SHP-00028,shiprocket,XpressBees,Surface,Z1,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-08,2026-12-10,,1000,1000,1500,,,,72,102,30,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000029,SYN-ORD-00029,SYN-SHP-00029,shiprocket,DTDC,Surface,Z1,JAR-CANDLE-XL,1,1,box,RTO Delivered,2026-12-09,2026-12-11,,999,999,1000,16,16,15,83,83,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000030,SYN-ORD-00030,SYN-SHP-00030,shiprocket,Blue Dart,Air,Z3,POT-EXACT-1KG,2,1,flyer,Delivered,2026-12-16,2026-12-18,,1900,1900,2000,18,18,19,280,280,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000031,SYN-ORD-00031,SYN-SHP-00031,shiprocket,Blue Dart,Air,Z3,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-22,2026-12-24,,250,250,500,26,20,2,85,85,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000032,SYN-ORD-00032,SYN-SHP-00032,shiprocket,DTDC,Surface,Z1,KURTA-COT-M,1,1,flyer,RTO Delivered,2026-12-20,2026-12-22,,315,315,500,28,22,3,48,48,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000033,SYN-ORD-00033,SYN-SHP-00033,shiprocket,Blue Dart,Air,Z3,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-20,2026-12-22,,999,999,1000,16,16,15,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000034,SYN-ORD-00034,SYN-SHP-00034,shiprocket,Delhivery,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-15,2026-12-17,,940,940,2000,34,22,13,141,141,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000035,SYN-ORD-00035,SYN-SHP-00035,shiprocket,Blue Dart,Air,Z3,JAR-CANDLE-XL,1,1,box,RTO Delivered,2026-12-08,2026-12-10,,999,999,1000,16,16,15,150,150,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000036,SYN-ORD-00036,SYN-SHP-00036,shiprocket,Blue Dart,Air,Z3,TOTE-1001G,1,1,flyer,Delivered,2026-12-23,2026-12-25,,1001,1001,1500,20,18,8,215,215,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000037,SYN-ORD-00037,SYN-SHP-00037,shiprocket,XpressBees,Surface,Z1,LAMP-CERAMIC,1,1,box,Delivered,2026-12-23,2026-12-25,,400,400,1500,30,20,10,102,102,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000038,SYN-ORD-00038,SYN-SHP-00038,delhivery,Delhivery,Surface,Z2,CABLE-USBC-2M,1,1,flyer,In Transit,2026-12-16,,,120,120,1000,,,,55,95,40,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000039,SYN-ORD-00039,SYN-SHP-00039,delhivery,Delhivery,Surface,Z2,KURTA-COT-M,1,1,flyer,Delivered,2026-12-12,2026-12-14,,315,315,2000,28,22,3,55,175,120,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000040,SYN-ORD-00040,SYN-SHP-00040,shiprocket,XpressBees,Surface,Z1,TOTE-1001G,1,1,flyer,Delivered,2026-12-05,2026-12-07,,1001,1001,2000,,,,102,132,30,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000041,SYN-ORD-00041,SYN-SHP-00041,shiprocket,Delhivery,Surface,Z1,JAR-CANDLE-XL,2,1,box,Delivered,2026-12-13,2026-12-15,,1879,1879,2500,18,18,19,141,173,32,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000042,SYN-ORD-00042,SYN-SHP-00042,shiprocket,XpressBees,Surface,Z1,SNEAKER-UK9,1,1,box,In Transit,2026-12-27,,,940,940,2000,34,22,13,132,132,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000043,SYN-ORD-00043,SYN-SHP-00043,shiprocket,XpressBees,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-01,2026-12-03,,250,250,2000,26,20,2,42,132,90,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000044,SYN-ORD-00044,SYN-SHP-00044,shiprocket,Delhivery,Surface,Z1,TOTE-1001G,1,1,flyer,In Transit,2026-12-26,,,1001,1001,1500,20,18,8,109,109,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000045,SYN-ORD-00045,SYN-SHP-00045,shiprocket,Delhivery,Surface,Z1,CABLE-USBC-2M,1,1,flyer,Delivered,2026-12-18,2026-12-20,,120,120,500,18,12,3,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000046,SYN-ORD-00046,SYN-SHP-00046,shiprocket,DTDC,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-03,2026-12-05,,940,940,3500,34,22,13,153,258,105,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000047,SYN-ORD-00047,SYN-SHP-00047,shiprocket,XpressBees,Surface,Z1,TOTE-1001G,1,1,flyer,RTO Delivered,2026-12-07,2026-12-09,,1001,1001,1500,20,18,8,102,102,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000048,SYN-ORD-00048,SYN-SHP-00048,shiprocket,Delhivery,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-18,2026-12-20,,250,250,500,26,20,2,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000049,SYN-ORD-00049,SYN-SHP-00049,shiprocket,DTDC,Surface,Z1,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-27,2026-12-28,,1000,1000,1000,16,16,15,83,83,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000050,SYN-ORD-00050,SYN-SHP-00050,delhivery,Delhivery,Surface,Z2,KURTA-COT-M,1,1,flyer,Delivered,2026-12-07,2026-12-09,,315,315,500,28,22,3,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000051,SYN-ORD-00051,SYN-SHP-00051,shiprocket,Blue Dart,Air,Z3,CUSHION-FLUFF,1,1,box,Delivered,2026-12-13,2026-12-15,,510,510,6000,40,40,15,670,800,130,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000052,SYN-ORD-00052,SYN-SHP-00052,shiprocket,XpressBees,Surface,Z1,LAMP-CERAMIC,1,1,box,In Transit,2026-12-20,,,400,400,1500,30,20,10,102,102,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000053,SYN-ORD-00053,SYN-SHP-00053,shiprocket,Delhivery,Surface,Z1,SERUM-30ML,1,1,box,Delivered,2026-12-27,2026-12-28,,280,280,500,14,10,8,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000054,SYN-ORD-00054,SYN-SHP-00054,shiprocket,XpressBees,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-16,2026-12-18,,250,250,500,26,20,2,42,42,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000055,SYN-ORD-00055,SYN-SHP-00055,shiprocket,DTDC,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-11,2026-12-13,,250,250,500,26,20,2,48,48,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000056,SYN-ORD-00056,SYN-SHP-00056,shiprocket,Delhivery,Surface,Z1,CABLE-USBC-2M,1,1,flyer,RTO Delivered,2026-12-11,2026-12-13,,120,120,500,18,12,3,45,45,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000057,SYN-ORD-00057,SYN-SHP-00057,delhivery,Delhivery,Surface,Z2,SERUM-30ML,2,1,box,Delivered,2026-12-17,2026-12-19,,470,470,500,16,12,12,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000058,SYN-ORD-00058,SYN-SHP-00058,shiprocket,XpressBees,Surface,Z1,KURTA-COT-M,1,1,flyer,Delivered,2026-12-27,2026-12-28,,315,315,500,28,22,3,42,42,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000059,SYN-ORD-00059,SYN-SHP-00059,shiprocket,DTDC,Surface,Z1,KURTA-COT-M,1,1,flyer,Delivered,2026-12-26,2026-12-28,,315,315,500,28,22,3,48,48,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000060,SYN-ORD-00060,SYN-SHP-00060,shiprocket,Delhivery,Surface,Z1,JAR-CANDLE-XL,1,1,box,RTO Delivered,2026-12-24,2026-12-26,,999,999,1000,16,16,15,77,77,0,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000061,SYN-ORD-00061,SYN-SHP-00061,shiprocket,Blue Dart,Air,Z3,SNEAKER-UK9,1,1,box,Delivered,2026-12-05,2026-12-07,,940,940,2000,34,22,13,280,280,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000062,SYN-ORD-00062,SYN-SHP-00062,delhivery,Delhivery,Surface,Z2,SERUM-30ML,1,1,box,RTO Delivered,2026-12-24,2026-12-26,,280,280,1000,14,10,8,55,95,40,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000063,SYN-ORD-00063,SYN-SHP-00063,shiprocket,XpressBees,Surface,Z1,CABLE-USBC-2M,1,1,flyer,Delivered,2026-12-12,2026-12-14,,120,120,500,18,12,3,42,42,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000064,SYN-ORD-00064,SYN-SHP-00064,shiprocket,Delhivery,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-08,2026-12-10,,940,940,2000,34,22,13,141,141,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000065,SYN-ORD-00065,SYN-SHP-00065,shiprocket,XpressBees,Surface,Z1,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-02,2026-12-04,,999,999,2500,16,16,15,72,162,90,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000066,SYN-ORD-00066,SYN-SHP-00066,shiprocket,Blue Dart,Air,Z3,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-07,2026-12-09,,250,250,500,26,20,2,85,85,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000067,SYN-ORD-00067,SYN-SHP-00067,shiprocket,Blue Dart,Air,Z3,KURTA-COT-M,1,1,flyer,Delivered,2026-12-26,2026-12-28,,315,315,500,28,22,3,85,85,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000068,SYN-ORD-00068,SYN-SHP-00068,shiprocket,DTDC,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-02,2026-12-04,,940,940,2000,34,22,13,153,153,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000069,SYN-ORD-00069,SYN-SHP-00069,shiprocket,DTDC,Surface,Z1,CUSHION-FLUFF,1,1,box,Delivered,2026-12-27,2026-12-28,,510,510,5000,40,40,15,363,363,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000070,SYN-ORD-00070,SYN-SHP-00070,shiprocket,DTDC,Surface,Z1,TOTE-1001G,2,1,flyer,Delivered,2026-12-07,2026-12-09,,1962,1962,2000,22,20,12,153,153,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000071,SYN-ORD-00071,SYN-SHP-00071,shiprocket,Blue Dart,Air,Z3,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-23,2026-12-25,,999,999,1000,16,16,15,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000072,SYN-ORD-00072,SYN-SHP-00072,shiprocket,Blue Dart,Air,Z3,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-02,2026-12-04,,1000,1000,1000,16,16,15,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000073,SYN-ORD-00073,SYN-SHP-00073,shiprocket,XpressBees,Surface,Z1,KURTA-COT-M,2,1,flyer,Delivered,2026-12-03,2026-12-05,,595,595,1000,30,24,7,72,72,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000074,SYN-ORD-00074,SYN-SHP-00074,shiprocket,Blue Dart,Air,Z3,LAMP-CERAMIC,1,1,box,Delivered,2026-12-01,2026-12-03,,400,400,1500,30,20,10,215,215,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000075,SYN-ORD-00075,SYN-SHP-00075,shiprocket,XpressBees,Surface,Z1,CUSHION-FLUFF,1,1,box,Delivered,2026-12-24,2026-12-26,,510,510,5500,40,40,15,312,342,30,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000076,SYN-ORD-00076,SYN-SHP-00076,delhivery,Delhivery,Surface,Z2,KURTA-COT-M,1,1,flyer,Delivered,2026-12-02,2026-12-04,,315,315,500,28,22,3,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000077,SYN-ORD-00077,SYN-SHP-00077,shiprocket,Delhivery,Surface,Z1,CABLE-USBC-2M,1,1,flyer,Delivered,2026-12-11,2026-12-13,,120,120,500,18,12,3,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000078,SYN-ORD-00078,SYN-SHP-00078,delhivery,Delhivery,Surface,Z2,CUSHION-FLUFF,1,1,box,In Transit,2026-12-10,,,510,510,5000,40,40,15,415,415,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000079,SYN-ORD-00079,SYN-SHP-00079,delhivery,Delhivery,Surface,Z2,LAMP-CERAMIC,1,1,box,Delivered,2026-12-12,2026-12-14,,400,400,1500,30,20,10,135,135,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000080,SYN-ORD-00080,SYN-SHP-00080,delhivery,Delhivery,Surface,Z2,CABLE-USBC-2M,1,1,flyer,Delivered,2026-12-19,2026-12-21,,120,120,500,18,12,3,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000081,SYN-ORD-00081,SYN-SHP-00081,delhivery,Delhivery,Surface,Z2,SNEAKER-UK9,1,1,box,In Transit,2026-12-23,,,940,940,2000,34,22,13,175,175,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000082,SYN-ORD-00082,SYN-SHP-00082,delhivery,Delhivery,Surface,Z2,SERUM-30ML,1,1,box,Delivered,2026-12-16,2026-12-18,,280,280,500,14,10,8,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000083,SYN-ORD-00083,SYN-SHP-00083,delhivery,Delhivery,Surface,Z2,SNEAKER-UK9,1,1,box,Delivered,2026-12-15,2026-12-17,,940,940,2000,34,22,13,175,175,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000084,SYN-ORD-00084,SYN-SHP-00084,shiprocket,Delhivery,Surface,Z1,TOTE-1001G,1,1,flyer,RTO Delivered,2026-12-15,2026-12-17,,1001,1001,2000,,,,109,141,32,,,true,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000085,SYN-ORD-00085,SYN-SHP-00085,shiprocket,XpressBees,Surface,Z1,SNEAKER-UK9,1,1,box,Delivered,2026-12-25,2026-12-27,,940,940,2000,34,22,13,132,132,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000086,SYN-ORD-00086,SYN-SHP-00086,shiprocket,Delhivery,Surface,Z1,TOTE-1001G,1,1,flyer,In Transit,2026-12-03,,,1001,1001,2000,20,18,8,109,141,32,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000087,SYN-ORD-00087,SYN-SHP-00087,delhivery,Delhivery,Surface,Z2,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-15,2026-12-17,,999,999,2000,16,16,15,95,175,80,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000088,SYN-ORD-00088,SYN-SHP-00088,shiprocket,Blue Dart,Air,Z3,SERUM-30ML,1,1,box,Delivered,2026-12-27,2026-12-28,,280,280,1500,14,10,8,85,215,130,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000089,SYN-ORD-00089,SYN-SHP-00089,shiprocket,DTDC,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-14,2026-12-16,,250,250,500,26,20,2,48,48,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000090,SYN-ORD-00090,SYN-SHP-00090,shiprocket,DTDC,Surface,Z1,JAR-CANDLE-XL,1,1,box,Delivered,2026-12-27,2026-12-28,,999,999,1000,16,16,15,83,83,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000091,SYN-ORD-00091,SYN-SHP-00091,shiprocket,DTDC,Surface,Z1,TSHIRT-BLK-L,1,1,polybag,Delivered,2026-12-16,2026-12-18,,250,250,500,26,20,2,48,48,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000092,SYN-ORD-00092,SYN-SHP-00092,shiprocket,Delhivery,Surface,Z1,LAMP-CERAMIC,1,1,box,Delivered,2026-12-27,2026-12-28,,400,400,1500,30,20,10,109,109,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000093,SYN-ORD-00093,SYN-SHP-00093,shiprocket,Delhivery,Surface,Z1,SERUM-30ML,1,1,box,Delivered,2026-12-10,2026-12-12,,280,280,2000,14,10,8,45,141,96,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000094,SYN-ORD-00094,SYN-SHP-00094,shiprocket,DTDC,Surface,Z1,LAMP-CERAMIC,1,1,box,In Transit,2026-12-16,,,400,400,2000,,,,118,153,35,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000095,SYN-ORD-00095,SYN-SHP-00095,delhivery,Delhivery,Surface,Z2,SERUM-30ML,1,1,box,Delivered,2026-12-17,2026-12-19,,280,280,500,14,10,8,55,55,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000096,SYN-ORD-00096,SYN-SHP-00096,shiprocket,Blue Dart,Air,Z3,SERUM-30ML,1,1,box,Delivered,2026-12-24,2026-12-26,2026-12-29,280,280,1500,14,10,8,85,215,130,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000097,SYN-ORD-00097,SYN-SHP-00097,shiprocket,Delhivery,Surface,Z1,TSHIRT-BLK-L,2,1,polybag,In Transit,2026-12-09,,,470,470,500,28,22,6,45,45,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000098,SYN-ORD-00098,SYN-SHP-00098,shiprocket,Blue Dart,Air,Z3,POT-EXACT-1KG,1,1,flyer,Delivered,2026-12-08,2026-12-10,,1000,1000,1000,16,16,15,150,150,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n001000000099,SYN-ORD-00099,SYN-SHP-00099,delhivery,Delhivery,Surface,Z2,SNEAKER-UK9,1,1,box,Delivered,2026-12-24,2026-12-26,,940,940,2000,34,22,13,175,175,0,,,false,,,SYNTHETIC DATA — DEMONSTRATION ONLY\r\n",
  skuCsv: "SKU,Dead Weight (g),Packaging Weight (g),Length (cm),Breadth (cm),Height (cm),Packaging Type\r\nKURTA-COT-M,280,35,28,22,3,flyer\r\nSERUM-30ML,190,90,14,10,8,box\r\nLAMP-CERAMIC,400,0,30,20,10,box\r\nSNEAKER-UK9,720,220,34,22,13,box\r\nTSHIRT-BLK-L,220,30,26,20,2,polybag\r\nCABLE-USBC-2M,95,25,18,12,3,flyer\r\nJAR-CANDLE-XL,880,119,16,16,15,box\r\nPOT-EXACT-1KG,900,100,16,16,15,flyer\r\nTOTE-1001G,961,40,20,18,8,flyer\r\nCUSHION-FLUFF,450,60,40,40,15,box\r\n",
  rateCsv: "Courier,Service,Zone,Base Weight (g),Base Charge (INR),Addl Slab (g),Addl Charge (INR),Divisor,Min Weight (g),Fuel Surcharge Pct,RTO Multiplier,COD Fee (INR)\r\nDelhivery,Surface,Z1,500,45,500,32,5000,500,0,1,35\r\nDelhivery,Surface,Z2,500,55,500,40,5000,500,0,1,35\r\nXpressBees,Surface,Z1,500,42,500,30,5000,500,0,1,30\r\nXpressBees,Surface,Z2,500,52,500,38,5000,500,0,1,30\r\nDTDC,Surface,Z1,500,48,500,35,5000,500,5,1,40\r\nBlue Dart,Air,Z3,500,85,500,65,5000,500,10,1,50\r\n",
};



/* ===== ui.mjs ===== */
/**
 * WeightGuard — Enterprise Dashboard & Workflow UI Controller.
 *
 * Security & privacy invariants:
 * - Zero innerHTML / outerHTML / eval / remote requests / analytics.
 * - Zero default localStorage/IndexedDB persistence of imported seller data.
 * - Every demo dataset carries an unmissable SYNTHETIC DATA — DEMONSTRATION ONLY bar.
 * - Every button is wired and functional.
 */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
/* bundled import from ui.mjs */
const SVG_NS = 'http://www.w3.org/2000/svg';
const PAGE_SIZE = 50;

const state = {
  activeView: 'dashboard',
  isDemoMode: false,
  rawShipmentTable: null,
  mapping: {},
  skuIndex: new Map(),
  rateCards: [],
  evidenceFiles: [],
  verifiedEvidenceKeys: new Set(),
  evidenceMap: new Map(),
  trackerOverrides: {},
  bulkTemplate: null,
  audit: null,
  rulesConfig: DEFAULT_COURIER_RULES,
  asOfDate: formatIstDate(Date.now()),
  queueShowAll: false,
  excludeSaturdays: Boolean(DEFAULT_COURIER_RULES.exclude_saturdays),
  holidays: [...DEFAULT_COURIER_RULES.default_holidays],
  selectedKeys: new Set(),
  page: 1,
  filters: {
    search: '',
    classification: 'all',
    deadline: 'all',
    courier: 'all',
    lifecycle: 'all',
    evidence: 'all',
    sort: 'priority',
  },
  drawerKey: null,
};

function el(tag, className = '', text = null) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== null) n.textContent = String(text);
  return n;
}

function svgEl(tag, attrs = {}, text = null) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) n.setAttribute(k, String(v));
  }
  if (text !== null) n.textContent = String(text);
  return n;
}

function showAlert(type, title, body) {
  const box = document.getElementById('global-alert');
  box.className = `alert alert-${type}`;
  box.replaceChildren(el('strong', '', title), document.createTextNode(body));
}

function clearAlert() {
  const box = document.getElementById('global-alert');
  box.className = 'alert hidden';
  box.replaceChildren();
}

function downloadFile(content, filename, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Box drawing used beside the weights of one shipment. */
function parcelSvg() {
  const svg = svgEl('svg', { viewBox: '0 0 120 120', class: 'parcel', 'aria-hidden': 'true' });
  for (const [d, fill] of [
    ['M8 38L60 16L112 38L60 62Z', '#E7B777'],
    ['M8 38V84L60 110V62Z', '#C98F4B'],
    ['M112 38V84L60 110V62Z', '#B27A3A'],
    ['M34 27L86 50V66L77 70V54L25 31Z', '#F3D3A4'],
  ]) svg.appendChild(svgEl('path', { d, fill }));
  return svg;
}

const grams = (g) => (Number.isFinite(g) ? `${g.toLocaleString('en-IN')} g` : 'Not given');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** One plain sentence that says what to do with a shipment. */
function verdictFor(r) {
  if (r.isDuplicate) return { cls: 'v-check', title: 'Repeated row.', text: 'It is left out of every total.' };
  if (r.classification === CLASSIFICATIONS.NONE) {
    return { cls: 'v-fair', title: 'The charge is fair.', text: 'There is nothing to dispute.' };
  }
  const elig = canSubmitClaim(r);
  if (elig.allowed) {
    const by = r.deadline.deadlineIst ? ` Send it by ${r.deadline.deadlineIst}.` : ' Check the deadline in the courier panel.';
    return { cls: 'v-wrong', title: `This charge looks wrong. ${formatINR(r.candidateDisputeInr)} can be disputed.`, text: by.trim() };
  }
  if (r.classification === CLASSIFICATIONS.HIGH || r.classification === CLASSIFICATIONS.MEDIUM) {
    return { cls: 'v-check', title: 'This charge looks wrong, but a claim cannot be sent now.', text: elig.reason };
  }
  if (r.classification === CLASSIFICATIONS.INSUFFICIENT) {
    return { cls: 'v-check', title: 'There is not enough data to decide.', text: 'Add the missing weight or charge and check again.' };
  }
  return { cls: 'v-check', title: 'Check this one by hand.', text: 'The reason is below.' };
}

/** Four bars on one scale: scale weight, size weight, fair slab, billed weight. */
function weighPanel(r) {
  const wrap = el('div', 'weigh');
  wrap.appendChild(parcelSvg());
  const bars = el('div', 'weigh-bars');
  const items = [
    ['On the scale', r.totalPackedWeightG, '#64748b'],
    ['By size', r.volumetricWeightG, '#0284c7'],
    ['Fair slab', r.expectedSlabG, '#0d9488'],
    ['Courier billed', r.chargedWeightG, '#d98a06'],
  ];
  const max = Math.max(1, ...items.map(([, v]) => (Number.isFinite(v) ? v : 0)));
  for (const [label, value, color] of items) {
    const row = el('div', 'weigh-row');
    row.appendChild(el('span', '', label));
    const svg = svgEl('svg', { class: 'weigh-bar', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: '100%', height: '100%', rx: 4, fill: '#eef2f6' }));
    if (Number.isFinite(value) && value > 0) {
      svg.appendChild(svgEl('rect', { x: 0, y: 0, width: `${(value / max) * 100}%`, height: '100%', rx: 4, fill: color }));
    }
    row.appendChild(svg);
    row.appendChild(el('strong', '', grams(value)));
    bars.appendChild(row);
  }
  if (r.dims) {
    bars.appendChild(el('p', 'panel-note', `Size: ${r.dims.lengthCm} × ${r.dims.breadthCm} × ${r.dims.heightCm} cm, divided by ${r.divisor}.${r.isFlyerEligible ? ' This is a flyer of 1 kg or less, so only the scale weight counts.' : ''}`));
  }
  wrap.appendChild(bars);
  return wrap;
}

function classBadge(cls) {
  if (cls === CLASSIFICATIONS.HIGH) return el('span', 'badge b-high', cls);
  if (cls === CLASSIFICATIONS.MEDIUM) return el('span', 'badge b-med', cls);
  if (cls === CLASSIFICATIONS.LOW) return el('span', 'badge b-low', cls);
  if (cls === CLASSIFICATIONS.MANUAL) return el('span', 'badge b-manual', cls);
  if (cls === CLASSIFICATIONS.INSUFFICIENT) return el('span', 'badge b-muted', cls);
  return el('span', 'badge b-ok', cls);
}

function deadlineBadge(dl) {
  if (dl.bucket === 'EXPIRING_24H' || dl.bucket === 'EXPIRING_48H') return el('span', 'badge b-urgent', dl.label);
  if (dl.bucket === 'EXPIRING_5D' || dl.bucket === 'ESCALATION_NEEDED') return el('span', 'badge b-med', dl.label);
  if (dl.bucket === 'EXPIRED') return el('span', 'badge b-muted', dl.label);
  if (dl.bucket === 'SUBMITTED') return el('span', 'badge b-low', dl.label);
  if (dl.bucket === 'UNCERTAIN') return el('span', 'badge b-manual', 'Uncertain');
  return el('span', 'badge b-ok', dl.label);
}

function evidenceBadge(row, ev) {
  const status = getEvidenceStatus(row, ev);
  if (status === 'NOT_NEEDED') return el('span', 'badge b-muted', 'Not needed');
  if (status === 'MISSING') return el('span', 'badge b-high', 'Missing');
  if (ev.status === 'VERIFIED_COMPLETE') return el('span', 'badge b-ok', 'Verified');
  if (ev.status === 'VERIFIED_PARTIAL') return el('span', 'badge b-low', 'Verified (partial)');
  if (ev.status === 'MATCHED_UNVERIFIED') return el('span', 'badge b-med', 'Unverified match');
  return el('span', 'badge b-med', 'Partial');
}

function getAsOfMs() {
  const s = state.asOfDate || '';
  if (s === formatIstDate(Date.now())) {
    return Date.now();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d, 12, 0, 0) - 330 * 60 * 1000;
  }
  return Date.now();
}

function switchView(view) {
  state.activeView = view;
  const titles = {
    dashboard: 'Courier Weight Check',
    shipments: 'Audited Shipments',
    import: 'Import Data & Column Mapper',
    disputes: 'Disputes & Export',
    calculator: 'Pre-Shipment Slab-Trap Calculator',
    settings: 'Rules, Holidays & Privacy',
  };
  document.getElementById('page-title').textContent = titles[view] || 'WeightGuard';
  document.querySelectorAll('[role="tab"]').forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    if (active) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  ['dashboard', 'shipments', 'import', 'disputes', 'calculator', 'settings'].forEach((v) => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== view);
  });
  updateTopbar();
  if (view === 'shipments') renderShipmentsTable();
  if (view === 'disputes') renderDisputesQueue();
  if (view === 'settings') {
    renderRulesSummary();
    runWhatIf();
  }
}

/** Show only the header buttons that make sense on this screen. */
function updateTopbar() {
  const onStartScreen = !state.audit && state.activeView === 'dashboard';
  document.getElementById('tour-btn').classList.toggle('hidden', !state.isDemoMode);
  document.getElementById('load-demo-btn').classList.toggle('hidden', state.isDemoMode || onStartScreen);
  document.getElementById('export-summary-top-btn').classList.toggle('hidden', !state.audit);
}

function runAudit({ preservePage = false } = {}) {
  if (!state.rawShipmentTable) {
    state.audit = null;
    state.evidenceMap = new Map();
    renderAll();
    return;
  }
  state.audit = auditShipments({
    table: state.rawShipmentTable,
    mapping: state.mapping,
    skuIndex: state.skuIndex,
    rateCards: state.rateCards,
    rulesConfig: state.rulesConfig,
    trackerOverrides: state.trackerOverrides,
    defaultProvider: document.getElementById('default-provider').value,
    defaultWeightUnit: document.getElementById('default-unit').value,
    nowMs: getAsOfMs(),
    holidays: state.holidays,
    excludeSaturdays: state.excludeSaturdays,
  });
  state.evidenceMap = matchEvidenceFiles(state.audit.rows, state.evidenceFiles, state.verifiedEvidenceKeys);
  if (!preservePage) state.page = 1;
  renderAll();
}

function renderBarChart(container, items, colorFn) {
  container.replaceChildren();
  const nonZero = items.filter((i) => i.value > 0);
  if (!nonZero.length) {
    container.appendChild(el('p', 'panel-note', 'No records to plot.'));
    return;
  }
  const width = 520;
  const labelW = 148;
  const rightPad = 68;
  const barW = width - labelW - rightPad;
  const rowH = 28;
  const height = 16 + nonZero.length * rowH;
  const maxVal = Math.max(...nonZero.map((x) => x.value));

  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg', role: 'img' });
  nonZero.forEach((item, idx) => {
    const y = 8 + idx * rowH;
    svg.appendChild(
      svgEl('text', { x: labelW - 10, y: y + 16, 'text-anchor': 'end', fill: '#334155', 'font-size': '11', 'font-family': 'ui-sans-serif, system-ui, sans-serif' }, item.label)
    );
    const w = Math.max(2, (item.value / maxVal) * barW);
    const rect = svgEl('rect', { x: labelW, y: y + 4, width: w, height: 16, rx: 3, fill: colorFn(item) });
    rect.appendChild(svgEl('title', {}, `${item.label}: ${item.value}`));
    svg.appendChild(rect);
    svg.appendChild(
      svgEl('text', { x: labelW + w + 8, y: y + 16, fill: '#0c2340', 'font-size': '11', 'font-weight': '700', 'font-family': 'ui-monospace, Consolas, monospace' }, String(item.value))
    );
  });
  container.appendChild(svg);
}

function renderResult(counts, financials) {
  const total = counts.total - counts.duplicates;
  const fair = counts.noDiscrepancy;
  const wrong = counts.high + counts.medium;
  const check = total - fair - wrong;
  document.getElementById('result-title').textContent = `${fair} of ${plural(total, 'charge is', 'charges are')} fair`;

  const parts = [
    { label: 'Fair charge', value: fair, color: '#0d9488' },
    { label: 'Looks wrong', value: wrong, color: '#d98a06' },
    { label: 'Check by hand', value: check, color: '#64748b' },
  ];
  const svg = svgEl('svg', { class: 'result-bar', role: 'img', 'aria-label': parts.map((p) => `${p.label}: ${p.value}`).join(', ') });
  let x = 0;
  for (const p of parts) {
    if (!p.value) continue;
    const w = (p.value / total) * 100;
    const rect = svgEl('rect', { x: `${x}%`, y: 0, width: `${w}%`, height: '100%', fill: p.color, stroke: '#ffffff', 'stroke-width': 2 });
    rect.appendChild(svgEl('title', {}, `${p.label}: ${p.value} of ${total}`));
    svg.appendChild(rect);
    x += w;
  }
  document.getElementById('result-bar').replaceChildren(svg);

  const legend = document.getElementById('result-legend');
  legend.replaceChildren();
  for (const [i, p] of parts.entries()) {
    const item = el('div', `lg lg-${i}`);
    item.appendChild(el('strong', '', p.value));
    item.appendChild(el('span', '', p.label));
    legend.appendChild(item);
  }

  const soon = counts.expiring24h + counts.expiring48h + counts.expiring5d;
  const next = document.getElementById('result-next');
  next.replaceChildren();
  const money = el('div');
  money.appendChild(el('strong', '', formatINR(financials.potentially_disputable_inr)));
  money.appendChild(document.createTextNode(' can still be disputed'));
  next.appendChild(money);
  next.appendChild(el('div', soon ? 'soon' : '', soon ? `${plural(soon, 'deadline', 'deadlines')} in the next 5 days` : 'No deadline in the next 5 days'));

  const list = document.getElementById('first-list');
  list.replaceChildren();
  const ready = state.audit.rows.filter((r) => canSubmitClaim(r).allowed).sort(compareByPriority);
  document.getElementById('see-disputes-btn').classList.toggle('hidden', ready.length === 0);
  if (!ready.length) list.appendChild(el('p', 'panel-note', 'No dispute can be sent right now.'));
  for (const r of ready.slice(0, 3)) {
    const btn = el('button', 'first-item');
    btn.type = 'button';
    const id = el('span', 'first-id');
    id.appendChild(el('strong', 'mono', r.primaryId));
    id.appendChild(el('small', '', `${r.courier} billed ${grams(r.chargedWeightG)}, fair slab ${grams(r.expectedSlabG)}`));
    btn.appendChild(id);
    btn.appendChild(deadlineBadge(r.deadline));
    btn.appendChild(el('strong', 'num', formatINR(r.candidateDisputeInr)));
    btn.addEventListener('click', () => openDrawer(r.key));
    list.appendChild(btn);
  }
}

function renderDashboard() {
  const empty = document.getElementById('dash-empty');
  const content = document.getElementById('dash-content');
  if (!state.audit) {
    empty.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  content.classList.remove('hidden');

  const { counts, financials, courierSummary, skuSummary, weightBuckets, recommendations } = state.audit;
  renderResult(counts, financials);

  const missingEvCount = state.audit.rows.filter(
    (r) => !r.isDuplicate && (r.classification === CLASSIFICATIONS.HIGH || r.classification === CLASSIFICATIONS.MEDIUM) && (state.evidenceMap.get(r.key)?.status || 'MISSING') === 'MISSING'
  ).length;

  const kpis = [
    { cls: '', label: 'Shipments Audited', val: String(counts.total - counts.duplicates), sub: `${counts.duplicates} duplicate(s) excluded` },
    { cls: 'high', label: 'High-Confidence Findings', val: String(counts.high), sub: `${counts.discrepancies} total findings` },
    { cls: 'med', label: 'Reported Additional Charge', val: formatINR(financials.reported_additional_inr), sub: 'From courier CSV column' },
    { cls: 'blue', label: 'Est. Billing Diff (Rate Card)', val: formatINR(financials.estimated_billing_diff_inr), sub: 'Actual − expected charge' },
    { cls: 'high', label: 'Potentially Disputable', val: formatINR(financials.potentially_disputable_inr), sub: 'Non-expired, unclaimed H/M' },
    { cls: 'teal', label: 'Submitted Claims', val: formatINR(financials.submitted_claim_inr), sub: `${counts.submitted} active claim(s)` },
    { cls: 'ok', label: 'Approved / Credit', val: formatINR(financials.approved_inr), sub: `${counts.approved} approved` },
    { cls: 'ok', label: 'Actual Recovered', val: formatINR(financials.actual_recovered_inr), sub: `${counts.recovered} recovered` },
    { cls: 'med', label: 'Urgent (≤ 48h)', val: String(counts.expiring24h + counts.expiring48h), sub: `${counts.expiring24h} within 24h` },
    { cls: 'high', label: 'Missing Proof (H/M)', val: String(missingEvCount), sub: 'Attach scale/tape proof' },
  ];

  const kpiGrid = document.getElementById('kpi-grid');
  kpiGrid.replaceChildren();
  for (const k of kpis) {
    const card = el('div', `kpi ${k.cls}`);
    card.appendChild(el('div', 'kpi-label', k.label));
    card.appendChild(el('div', 'kpi-val', k.val));
    card.appendChild(el('div', 'kpi-sub', k.sub));
    kpiGrid.appendChild(card);
  }

  const dlStrip = document.getElementById('deadline-strip');
  dlStrip.replaceChildren();
  for (const b of [
    { cls: 'crit', num: counts.expiring24h, lbl: '≤ 24 Hours' },
    { cls: 'crit', num: counts.expiring48h, lbl: '≤ 48 Hours' },
    { cls: 'warn', num: counts.expiring5d, lbl: '≤ 5 Days' },
    { cls: '', num: counts.expired, lbl: 'Expired' },
    { cls: 'ok', num: counts.submitted, lbl: 'Submitted' },
    { cls: '', num: counts.uncertainDeadline, lbl: 'Uncertain' },
  ]) {
    const box = el('div', `dl-box ${b.cls}`);
    box.appendChild(el('div', 'dl-num', b.num));
    box.appendChild(el('div', 'dl-lbl', b.lbl));
    dlStrip.appendChild(box);
  }

  renderBarChart(
    document.getElementById('chart-classifications'),
    [
      { label: 'HIGH CONFIDENCE', value: counts.high, color: '#d98a06' },
      { label: 'MEDIUM CONFIDENCE', value: counts.medium, color: '#d98a06' },
      { label: 'LOW CONFIDENCE', value: counts.low, color: '#64748b' },
      { label: 'MANUAL REVIEW', value: counts.manual, color: '#64748b' },
      { label: 'INSUFFICIENT DATA', value: counts.insufficient, color: '#64748b' },
      { label: 'NO DISCREPANCY', value: counts.noDiscrepancy, color: '#0d9488' },
    ],
    (x) => x.color
  );

  renderBarChart(
    document.getElementById('chart-weights'),
    Object.entries(weightBuckets).map(([label, value]) => ({ label, value })),
    () => '#0284c7'
  );

  const cBody = document.querySelector('#courier-table tbody');
  cBody.replaceChildren();
  for (const c of courierSummary) {
    const tr = el('tr');
    tr.appendChild(el('td', '', c.courier));
    tr.appendChild(el('td', 'num', c.total));
    tr.appendChild(el('td', 'num', c.discrepancies));
    tr.appendChild(el('td', 'num', c.high));
    tr.appendChild(el('td', 'num', `${c.ratePct}%`));
    tr.appendChild(el('td', 'num', formatINR(c.amountAtRisk)));
    cBody.appendChild(tr);
  }

  const sBody = document.querySelector('#sku-table tbody');
  sBody.replaceChildren();
  const topSkus = skuSummary.slice(0, 8);
  if (!topSkus.length) {
    const tr = el('tr');
    const td = el('td', '', 'No repeated SKU hotspots flagged.');
    td.colSpan = 5;
    tr.appendChild(td);
    sBody.appendChild(tr);
  } else {
    for (const s of topSkus) {
      const tr = el('tr');
      tr.appendChild(el('td', 'mono', s.sku));
      tr.appendChild(el('td', 'num', s.total));
      tr.appendChild(el('td', 'num', s.discrepancies));
      tr.appendChild(el('td', 'num', s.missingDims));
      tr.appendChild(el('td', 'num', formatINR(s.amountAtRisk)));
      sBody.appendChild(tr);
    }
  }

  const recList = document.getElementById('rec-list');
  recList.replaceChildren();
  for (const rec of recommendations) {
    const item = el('div', `rec-item ${rec.priority}`);
    item.appendChild(el('strong', '', `[${rec.priority} · ${rec.category}] ${rec.title}`));
    item.appendChild(el('p', '', rec.detail));
    recList.appendChild(item);
  }
}

function populateFilterOptions() {
  const fill = (id, values, allLabel) => {
    const sel = document.getElementById(id);
    const cur = sel.value || 'all';
    sel.replaceChildren();
    const allOpt = el('option', '', allLabel);
    allOpt.value = 'all';
    sel.appendChild(allOpt);
    values.forEach((v) => {
      const opt = el('option', '', v);
      opt.value = v;
      sel.appendChild(opt);
    });
    sel.value = values.includes(cur) ? cur : 'all';
  };
  fill('f-class', Object.values(CLASSIFICATIONS), 'All classifications');
  fill('f-deadline', ['EXPIRING_24H', 'EXPIRING_48H', 'EXPIRING_5D', 'OPEN', 'EXPIRED', 'SUBMITTED', 'ESCALATION_NEEDED', 'UNCERTAIN'], 'All deadlines');
  fill('f-state', LIFECYCLE_STATES, 'All states');
  const couriers = state.audit ? Array.from(new Set(state.audit.rows.map((r) => r.courier))).sort() : [];
  fill('f-courier', couriers, 'All couriers');
}

function getFilteredShipments() {
  if (!state.audit) return [];
  const q = state.filters.search.trim().toLowerCase();
  const rows = state.audit.rows.filter((r) => {
    if (q && !(r.awb.toLowerCase().includes(q) || r.orderId.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q) || r.courier.toLowerCase().includes(q))) return false;
    if (state.filters.classification !== 'all' && r.classification !== state.filters.classification) return false;
    if (state.filters.deadline !== 'all' && r.deadline.bucket !== state.filters.deadline) return false;
    if (state.filters.courier !== 'all' && r.courier !== state.filters.courier) return false;
    if (state.filters.lifecycle !== 'all' && r.lifecycleState !== state.filters.lifecycle) return false;
    if (state.filters.evidence !== 'all') {
      const st = getEvidenceStatus(r, state.evidenceMap.get(r.key));
      if (st !== state.filters.evidence) return false;
    }
    return true;
  });

  const sort = state.filters.sort;
  if (sort === 'priority') rows.sort(compareByPriority);
  else if (sort === 'risk_desc') rows.sort((a, b) => (b.candidateDisputeInr ?? -1) - (a.candidateDisputeInr ?? -1));
  else if (sort === 'deadline_asc') rows.sort(compareByDeadline);
  else if (sort === 'diff_desc') rows.sort((a, b) => (b.weightDiffG ?? -9e9) - (a.weightDiffG ?? -9e9));
  else rows.sort((a, b) => a.sourceRow - b.sourceRow);
  return rows;
}

function renderShipmentsTable() {
  const tbody = document.querySelector('#shipments-table tbody');
  tbody.replaceChildren();
  const rows = getFilteredShipments();
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;
  const start = (state.page - 1) * PAGE_SIZE;
  const slice = rows.slice(start, start + PAGE_SIZE);

  document.getElementById('shipments-heading').textContent = `Audited Shipments (${rows.length} matching)`;
  document.getElementById('page-info').textContent = rows.length
    ? `Showing ${start + 1}–${Math.min(start + slice.length, rows.length)} of ${rows.length} (Page ${state.page}/${totalPages})`
    : 'Showing 0 of 0';
  document.getElementById('prev-page-btn').disabled = state.page <= 1;
  document.getElementById('next-page-btn').disabled = state.page >= totalPages;
  document.getElementById('sel-count').textContent = `${state.selectedKeys.size} selected`;

  for (const r of slice) {
    const tr = el('tr', `clickable ${r.isDuplicate ? 'row-dup' : ''}`);
    const cbTd = el('td');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selectedKeys.has(r.key);
    cb.setAttribute('aria-label', `Select ${r.primaryId}`);
    cb.addEventListener('click', (e) => {
      e.stopPropagation();
      if (cb.checked) state.selectedKeys.add(r.key);
      else state.selectedKeys.delete(r.key);
      document.getElementById('sel-count').textContent = `${state.selectedKeys.size} selected`;
    });
    cbTd.appendChild(cb);
    tr.appendChild(cbTd);

    const idTd = el('td', 'mono');
    idTd.appendChild(el('div', '', r.awb || r.primaryId));
    if (r.orderId) idTd.appendChild(el('small', 'panel-note', r.orderId));
    if (r.isDuplicate) idTd.appendChild(el('span', 'badge b-muted', 'DUPLICATE'));
    tr.appendChild(idTd);

    const cTd = el('td');
    cTd.appendChild(classBadge(r.classification));
    tr.appendChild(cTd);

    const dTd = el('td');
    dTd.appendChild(deadlineBadge(r.deadline));
    if (r.deadline.deadlineIst) dTd.appendChild(el('div', 'panel-note', r.deadline.deadlineIst));
    tr.appendChild(dTd);

    tr.appendChild(el('td', 'num', formatINR(r.candidateDisputeInr, { showUnavailable: false })));
    tr.appendChild(el('td', '', r.courier));
    tr.appendChild(el('td', '', `${r.sku || '—'} · ${r.packagingType || '?'}`));
    tr.appendChild(el('td', 'num', `${r.totalPackedWeightG ?? '—'}g / ${r.volumetricWeightG ?? '—'}g`));
    tr.appendChild(el('td', 'num', r.expectedSlabG !== null ? `${r.expectedSlabG}g` : '—'));
    tr.appendChild(el('td', 'num', r.chargedWeightG !== null ? `${r.chargedWeightG}g` : '—'));

    const eTd = el('td');
    eTd.appendChild(evidenceBadge(r, state.evidenceMap.get(r.key)));
    tr.appendChild(eTd);

    tr.appendChild(el('td', '', r.lifecycleState));
    tr.addEventListener('click', () => openDrawer(r.key));
    tbody.appendChild(tr);
  }
}

function renderDisputesQueue() {
  const tbody = document.querySelector('#queue-table tbody');
  const showAllBtn = document.getElementById('queue-show-all-btn');
  tbody.replaceChildren();
  if (!state.audit) {
    document.getElementById('queue-count').textContent = '0 items';
    if (showAllBtn) showAllBtn.classList.add('hidden');
    return;
  }
  const items = state.audit.rows
    .filter(
      (r) =>
        !r.isDuplicate &&
        (r.classification === CLASSIFICATIONS.HIGH ||
          r.classification === CLASSIFICATIONS.MEDIUM ||
          r.classification === CLASSIFICATIONS.LOW ||
          r.classification === CLASSIFICATIONS.MANUAL)
    )
    .sort(compareByPriority);
  const limit = state.queueShowAll ? items.length : 200;
  const shown = items.slice(0, limit);
  document.getElementById('queue-count').textContent =
    items.length > shown.length ? `Showing ${shown.length} of ${items.length} action item(s)` : `${items.filter((x) => canSubmitClaim(x).allowed).length} can be disputed now, ${items.length} in all`;
  if (showAllBtn) {
    showAllBtn.classList.toggle('hidden', items.length <= 200);
    showAllBtn.textContent = state.queueShowAll ? 'Show First 200' : `Show All (${items.length})`;
  }
  for (const r of shown) {
    const elig = canSubmitClaim(r);
    const tr = el('tr');
    tr.appendChild(el('td', 'mono', r.primaryId));
    const dTd = el('td'); dTd.appendChild(deadlineBadge(r.deadline)); tr.appendChild(dTd);
    tr.appendChild(el('td', 'num', formatINR(r.candidateDisputeInr)));
    tr.appendChild(el('td', '', r.courier));
    const cTd = el('td'); cTd.appendChild(classBadge(r.classification)); tr.appendChild(cTd);
    const eTd = el('td'); eTd.appendChild(evidenceBadge(r, state.evidenceMap.get(r.key))); tr.appendChild(eTd);
    tr.appendChild(el('td', '', elig.allowed ? (getEvidenceStatus(r, state.evidenceMap.get(r.key)) === 'MISSING' ? 'Draft ready, add photos' : 'Draft ready') : elig.reason));
    const aTd = el('td');
    const openBtn = el('button', elig.allowed ? 'btn btn-sm btn-primary' : 'btn btn-sm', elig.allowed ? 'Open draft' : 'Details');
    openBtn.type = 'button';
    openBtn.addEventListener('click', () => openDrawer(r.key));
    aTd.appendChild(openBtn);
    tr.appendChild(aTd);
    tbody.appendChild(tr);
  }
}

function openDrawer(key) {
  if (!state.audit) return;
  const r = state.audit.rows.find((x) => x.key === key);
  if (!r) return;
  state.drawerKey = key;
  const ev = state.evidenceMap.get(key);

  document.getElementById('drawer-title').textContent = `AWB ${r.awb || r.primaryId}`;
  document.getElementById('drawer-sub').textContent = `${r.providerDisplay} · ${r.courier} · Row ${r.sourceRow}${r.orderId ? ` · Order ${r.orderId}` : ''}`;

  const body = document.getElementById('drawer-body');
  body.replaceChildren();

  const badges = el('div', 'btn-row');
  badges.appendChild(classBadge(r.classification));
  if (getEvidenceStatus(r, ev) !== 'NOT_NEEDED') {
    badges.appendChild(deadlineBadge(r.deadline));
    badges.appendChild(evidenceBadge(r, ev));
  }
  if (r.isFlyerEligible) badges.appendChild(el('span', 'badge b-ok', 'Flyer ≤1kg rule'));
  if (r.isRto) badges.appendChild(el('span', 'badge b-med', 'RTO'));
  if (r.isDuplicate) badges.appendChild(el('span', 'badge b-muted', 'Duplicate (excluded from totals)'));
  body.appendChild(badges);

  const verdict = verdictFor(r);
  const vBox = el('div', `verdict ${verdict.cls}`);
  vBox.appendChild(el('strong', '', verdict.title));
  vBox.appendChild(el('span', '', verdict.text));
  body.appendChild(vBox);
  body.appendChild(weighPanel(r));

  const why = el('div', 'alert alert-info');
  why.appendChild(el('strong', '', 'Why'));
  why.appendChild(el('p', '', r.reasons.join(' ')));
  why.appendChild(el('small', '', r.deadline.note));
  body.appendChild(why);

  if (r.dataWarnings.length) {
    const w = el('div', 'alert alert-warn');
    w.appendChild(el('strong', '', 'Data & Policy Warnings'));
    const ul = el('ul');
    r.dataWarnings.forEach((msg) => ul.appendChild(el('li', '', msg)));
    w.appendChild(ul);
    body.appendChild(w);
  }

  const kv = el('div', 'kv-grid');
  [
    ['Packed Dead Weight', r.totalPackedWeightG !== null ? `${r.totalPackedWeightG} g` : 'N/A'],
    ['Dimensions', r.dims ? `${r.dims.lengthCm}×${r.dims.breadthCm}×${r.dims.heightCm} cm` : 'Missing'],
    ['Volumetric Wt', r.volumetricWeightG !== null ? `${r.volumetricWeightG} g (÷${r.divisor})` : 'N/A'],
    ['Expected Slab', r.expectedSlabG !== null ? `${r.expectedSlabG} g` : 'N/A'],
    ['Charged Weight', r.chargedWeightG !== null ? `${r.chargedWeightG} g` : 'N/A'],
    ['Weight Diff', r.weightDiffG !== null ? `${r.weightDiffG} g` : 'N/A'],
    ['Reported Hold', formatINR(r.reportedAdditionalInr)],
    ['Est. Billing Diff', formatINR(r.estimatedBillingDiffInr)],
    ['Deadline Source', `${r.deadline.source} (${r.deadline.isGuaranteed ? 'explicit' : 'estimated'})`],
  ].forEach(([k, v]) => {
    const box = el('div', 'kv');
    box.appendChild(el('span', '', k));
    box.appendChild(el('strong', '', v));
    kv.appendChild(box);
  });
  const facts = el('details', 'more');
  facts.appendChild(el('summary', '', 'All numbers'));
  facts.appendChild(kv);
  body.appendChild(facts);

  // Lifecycle tracker controls
  const track = el('div', 'panel');
  track.appendChild(el('h3', '', 'Claim Lifecycle Tracker'));
  const fg = el('div', 'form-grid');
  const stField = el('div', 'field');
  stField.appendChild(el('label', '', 'Lifecycle State'));
  const stSel = document.createElement('select');
  LIFECYCLE_STATES.forEach((s) => {
    const o = el('option', '', s);
    o.value = s;
    stSel.appendChild(o);
  });
  stSel.value = r.lifecycleState;
  stField.appendChild(stSel);
  fg.appendChild(stField);

  const appField = el('div', 'field');
  appField.appendChild(el('label', '', 'Approved ₹'));
  const appIn = document.createElement('input');
  appIn.type = 'number';
  appIn.min = '0';
  appIn.value = r.approvedInr ? String(r.approvedInr) : '';
  appField.appendChild(appIn);
  fg.appendChild(appField);

  const recField = el('div', 'field');
  recField.appendChild(el('label', '', 'Recovered ₹'));
  const recIn = document.createElement('input');
  recIn.type = 'number';
  recIn.min = '0';
  recIn.value = r.recoveredInr ? String(r.recoveredInr) : '';
  recField.appendChild(recIn);
  fg.appendChild(recField);
  track.appendChild(fg);

  const saveTrBtn = el('button', 'btn btn-primary btn-sm mt-sm', 'Save Tracker Status');
  saveTrBtn.type = 'button';
  saveTrBtn.addEventListener('click', () => {
    const appVal = appIn.value !== '' ? Number(appIn.value) : undefined;
    const recVal = recIn.value !== '' ? Number(recIn.value) : undefined;
    if ((appVal !== undefined && (!Number.isFinite(appVal) || appVal < 0)) || (recVal !== undefined && (!Number.isFinite(recVal) || recVal < 0))) {
      showAlert('err', 'Invalid amount', 'Approved and Recovered amounts must be non-negative numbers.');
      return;
    }
    if (recVal !== undefined && recVal > 0 && !['Accepted', 'Credit issued', 'Recovered', 'Closed'].includes(stSel.value)) {
      showAlert('err', 'Invalid tracker state', 'Recovered amount can only be set in Accepted, Credit issued, Recovered, or Closed state.');
      return;
    }
    if (recVal !== undefined && recVal > 0 && appVal !== undefined && recVal > appVal + 0.01) {
      showAlert('err', 'Invalid recovery amount', `Recovered amount (${formatINR(recVal)}) cannot exceed Approved amount (${formatINR(appVal)}).`);
      return;
    }
    const existing = state.trackerOverrides[key] || {};
    state.trackerOverrides[key] = {
      ...existing,
      state: stSel.value,
      approvedInr: appVal,
      recoveredInr: recVal,
      updatedAt: new Date().toISOString(),
    };
    runAudit({ preservePage: true });
    openDrawer(key);
  });
  track.appendChild(saveTrBtn);

  // Evidence section with human-verification checkbox (updates status badge without wiping draft edits!)
  const evPanel = el('div', 'panel');
  const evHead = el('div', 'panel-head');
  evHead.appendChild(el('h3', '', 'Matched Evidence Files'));
  const evBadgeWrap = el('span');
  evBadgeWrap.appendChild(evidenceBadge(r, ev));
  evHead.appendChild(evBadgeWrap);
  evPanel.appendChild(evHead);
  let draftTextarea = null;
  if (!ev || ev.files.length === 0) {
    evPanel.appendChild(el('p', 'panel-note', getEvidenceStatus(r, ev) === 'NOT_NEEDED' ? 'The charge is fair, so no photos are needed.' : 'No photos matched yet. Choose your packing photos folder in Import & Map.'));
  } else {
    ev.files.forEach((f) => {
      const row = el('div', 'ev-item');
      const left = el('div');
      left.appendChild(el('strong', 'mono', f.name));
      left.appendChild(el('div', 'panel-note', `${f.typeLabel} · matched ${f.matchedBy}="${f.matchedValue}"`));
      row.appendChild(left);
      const lbl = el('label');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = f.humanVerified;
      chk.addEventListener('change', () => {
        const vk = `${r.key}::${f.id}`;
        if (chk.checked) state.verifiedEvidenceKeys.add(vk);
        else state.verifiedEvidenceKeys.delete(vk);
        state.evidenceMap = matchEvidenceFiles(state.audit.rows, state.evidenceFiles, state.verifiedEvidenceKeys);
        const updatedEv = state.evidenceMap.get(key);
        evBadgeWrap.replaceChildren(evidenceBadge(r, updatedEv));
        if (draftTextarea && draftTextarea.dataset.dirty !== 'true') {
          draftTextarea.value = generateDisputeDraft(r, updatedEv);
        }
        renderShipmentsTable();
        if (state.activeView === 'disputes') renderDisputesQueue();
      });
      lbl.appendChild(chk);
      lbl.appendChild(document.createTextNode(' Content verified by human'));
      row.appendChild(lbl);
      evPanel.appendChild(row);
    });
  }
  body.appendChild(evPanel);

  // Editable Dispute Draft
  const draftPanel = el('div', 'panel draft-panel');
  draftPanel.appendChild(el('h3', '', 'Editable Dispute Draft'));
  const ta = document.createElement('textarea');
  draftTextarea = ta;
  ta.rows = 12;
  ta.value = generateDisputeDraft(r, ev);
  ta.addEventListener('input', () => { ta.dataset.dirty = 'true'; });
  draftPanel.appendChild(ta);
  const actions = el('div', 'btn-row mt-sm');
  const copyBtn = el('button', 'btn btn-primary btn-sm', 'Copy Draft');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(ta.value);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy Draft'), 1500);
    } catch {
      ta.select();
      copyBtn.textContent = 'Selected (Ctrl+C)';
    }
  });
  const dlBtn = el('button', 'btn btn-sm', 'Download .txt');
  dlBtn.type = 'button';
  dlBtn.addEventListener('click', () => downloadFile(ta.value, `dispute_${r.primaryId.replace(/[^A-Za-z0-9_-]/g, '_')}.txt`, 'text/plain;charset=utf-8'));
  const prBtn = el('button', 'btn btn-sm', 'Print');
  prBtn.type = 'button';
  prBtn.addEventListener('click', () => window.print());
  const escSel = document.createElement('select');
  escSel.className = 'input-auto';
  [['tier1', 'Tier 1: Weight Desk'], ['tier2', 'Tier 2: Escalation Mgr'], ['tier3', 'Tier 3: Grievance']].forEach(([val, lbl]) => {
    const o = el('option', '', lbl);
    o.value = val;
    escSel.appendChild(o);
  });
  const escBtn = el('button', 'btn btn-sm', 'Load Escalation Letter');
  escBtn.type = 'button';
  escBtn.addEventListener('click', () => {
    ta.value = generateEscalationLetter(r, escSel.value, state.evidenceMap.get(key));
    ta.dataset.dirty = 'true';
  });
  actions.append(copyBtn, dlBtn, prBtn, escSel, escBtn);
  draftPanel.appendChild(actions);
  // A fair charge gets no dispute letter unless a claim is already open.
  if (r.classification !== CLASSIFICATIONS.NONE || r.hasActiveExistingClaim) body.appendChild(draftPanel);
  body.appendChild(track);

  // Live 7-Stage Engine Execution Trace (Researcher / Audit Inspector)
  const traceObj = buildShipmentTrace(r, ev, state.rulesConfig);
  const trPanel = el('div', 'panel');
  const trHead = el('div', 'panel-head');
  trHead.appendChild(el('h3', '', 'How this was decided, in 7 steps'));
  trPanel.appendChild(trHead);
  const steps = el('ol', 'steps');
  for (const s of explainTrace(r, traceObj)) {
    const li = el('li');
    const words = el('div');
    words.appendChild(el('strong', '', s.title));
    words.appendChild(el('span', '', s.text));
    li.appendChild(words);
    li.appendChild(el('span', s.status === 'OK' ? 'badge b-ok' : s.status === 'Problem' ? 'badge b-high' : 'badge b-manual', s.status));
    steps.appendChild(li);
  }
  trPanel.appendChild(steps);
  const jsonText = JSON.stringify(traceObj, null, 2);
  const jsonBox = el('details', 'more');
  jsonBox.appendChild(el('summary', '', 'Full record as JSON'));
  jsonBox.appendChild(el('pre', 'json', jsonText));
  const jsonBtn = el('button', 'btn btn-sm mt-sm', 'Download JSON');
  jsonBtn.type = 'button';
  jsonBtn.addEventListener('click', () => downloadFile(jsonText, `trace_${r.primaryId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`, 'application/json;charset=utf-8'));
  jsonBox.appendChild(jsonBtn);
  trPanel.appendChild(jsonBox);
  body.appendChild(trPanel);

  document.body.classList.add('drawer-open');
  document.getElementById('drawer-backdrop').classList.remove('hidden');
}

function closeDrawer() {
  document.body.classList.remove('drawer-open');
  document.getElementById('drawer-backdrop').classList.add('hidden');
  state.drawerKey = null;
}

function renderMapperAndPreview() {
  const panel = document.getElementById('mapper-panel');
  if (!state.rawShipmentTable) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const grid = document.getElementById('mapper-grid');
  grid.replaceChildren();

  Object.keys(SHIPMENT_FIELD_ALIASES).forEach((field) => {
    const f = el('div', 'field');
    f.appendChild(el('label', '', field.replace(/_/g, ' ')));
    const sel = document.createElement('select');
    const none = el('option', '', '(unmapped)');
    none.value = '';
    sel.appendChild(none);
    state.rawShipmentTable.headers.forEach((h) => {
      const o = el('option', '', h);
      o.value = h;
      sel.appendChild(o);
    });
    sel.value = state.mapping[field] || '';
    sel.addEventListener('change', () => {
      state.mapping[field] = sel.value;
    });
    f.appendChild(sel);
    grid.appendChild(f);
  });

  const thead = document.querySelector('#preview-table thead');
  const tbody = document.querySelector('#preview-table tbody');
  thead.replaceChildren();
  tbody.replaceChildren();
  const hr = el('tr');
  state.rawShipmentTable.headers.slice(0, 12).forEach((h) => hr.appendChild(el('th', '', h)));
  thead.appendChild(hr);
  state.rawShipmentTable.rows.slice(0, 5).forEach((row) => {
    const tr = el('tr');
    state.rawShipmentTable.headers.slice(0, 12).forEach((h) => tr.appendChild(el('td', '', row[h] ?? '')));
    tbody.appendChild(tr);
  });
}

function renderRulesSummary() {
  const wrap = document.getElementById('rules-summary');
  wrap.replaceChildren();
  const tbl = document.createElement('table');
  const th = document.createElement('thead');
  const hr = el('tr');
  ['Provider', 'Divisor (Overrides)', 'Slab (g)', 'Min Wt (g)', 'Flyer ≤1kg', 'Window', 'Anchor', 'Uncertain / Escalation Notes'].forEach((h) => hr.appendChild(el('th', '', h)));
  th.appendChild(hr);
  tbl.appendChild(th);
  const tb = document.createElement('tbody');
  Object.entries(state.rulesConfig.providers).forEach(([k, p]) => {
    const tr = el('tr');
    const ov = Object.entries(p.divisor_overrides || {}).map(([ok, ovv]) => `${ok}:${ovv}`).join(', ');
    const notes = [...(p.uncertain_flags || [])];
    if (p.escalation_contacts?.rejected_or_auto_accepted_weight_disputes) {
      notes.push(`Escalation: ${p.escalation_contacts.rejected_or_auto_accepted_weight_disputes}`);
    }
    tr.appendChild(el('td', '', p.display_name || k));
    tr.appendChild(el('td', 'num', ov ? `${p.volumetric_divisor} (${ov})` : p.volumetric_divisor));
    tr.appendChild(el('td', 'num', p.slab_step_g));
    tr.appendChild(el('td', 'num', p.min_weight_g));
    tr.appendChild(el('td', '', p.flyer_rule?.enabled ? 'Yes (verify)' : 'No'));
    tr.appendChild(el('td', '', p.dispute_window_days ? `${p.dispute_window_days} ${p.window_type}` : 'Check panel'));
    tr.appendChild(el('td', 'mono', p.deadline_anchor || '—'));
    tr.appendChild(el('td', '', notes.join(' ')));
    tb.appendChild(tr);
  });
  tbl.appendChild(tb);
  wrap.appendChild(tbl);
}

/** Audit the loaded file again with another divisor. The real result stays as it is. */
function runWhatIf() {
  const out = document.getElementById('whatif-result');
  out.replaceChildren();
  if (!state.audit) {
    out.appendChild(el('p', 'panel-note', 'Load the demo or your own file first.'));
    return;
  }
  const divisor = Number(document.getElementById('whatif-divisor').value);
  if (!Number.isFinite(divisor) || divisor <= 0) {
    out.appendChild(el('p', 'panel-note', 'Enter a divisor above 0.'));
    return;
  }
  const trial = auditShipments({
    table: state.rawShipmentTable,
    mapping: state.mapping,
    skuIndex: state.skuIndex,
    ...withDivisor({ rulesConfig: state.rulesConfig, rateCards: state.rateCards, divisor }),
    trackerOverrides: state.trackerOverrides,
    defaultProvider: document.getElementById('default-provider').value,
    defaultWeightUnit: document.getElementById('default-unit').value,
    nowMs: getAsOfMs(),
    holidays: state.holidays,
    excludeSaturdays: state.excludeSaturdays,
  });
  const total = trial.counts.total - trial.counts.duplicates;
  const pair = el('div', 'whatif-pair');
  for (const [label, fair] of [
    ['With your rules now', state.audit.counts.noDiscrepancy],
    [`With divisor ${divisor}`, trial.counts.noDiscrepancy],
  ]) {
    const box = el('div');
    box.appendChild(el('span', '', label));
    box.appendChild(el('strong', '', `${fair} of ${total} fair`));
    pair.appendChild(box);
  }
  out.appendChild(pair);

  const before = new Map(state.audit.rows.map((r) => [r.key, r]));
  const changed = trial.rows.filter((r) => !r.isDuplicate && before.get(r.key)?.classification !== r.classification);
  if (!changed.length) {
    out.appendChild(el('p', 'panel-note', 'No shipment gets a different result.'));
    return;
  }
  out.appendChild(el('p', '', `${plural(changed.length, 'shipment gets', 'shipments get')} a different result.${changed.length > 5 ? ' The first 5:' : ''}`));
  const list = el('ul', 'whatif-list');
  for (const r of changed.slice(0, 5)) {
    const old = before.get(r.key);
    const li = el('li');
    li.appendChild(el('strong', 'mono', r.primaryId));
    li.appendChild(el('span', '', `Fair slab ${grams(old.expectedSlabG)} → ${grams(r.expectedSlabG)}, billed ${grams(r.chargedWeightG)}`));
    li.appendChild(classBadge(r.classification));
    list.appendChild(li);
  }
  out.appendChild(list);
}

const TOUR_FAIR_AWB = '000900000001';
const TOUR_WRONG_AWB = '000900000006';
const tour = { step: -1, target: null };
const tourRow = (awb) => state.audit.rows.find((r) => r.awb === awb && !r.isDuplicate);

const TOUR_STEPS = [
  {
    title: 'The result',
    text: () => {
      const { counts } = state.audit;
      const total = counts.total - counts.duplicates;
      const wrong = counts.high + counts.medium;
      return `${counts.noDiscrepancy} of ${total} charges are fair. ${wrong} look wrong, and ${total - counts.noDiscrepancy - wrong} need a check by hand.`;
    },
    show: () => switchView('dashboard'),
    target: '.result',
  },
  {
    title: 'A fair charge, explained',
    text: () => {
      const r = tourRow(TOUR_FAIR_AWB);
      return `The parcel weighs ${grams(r.totalPackedWeightG)}, but its size counts as ${grams(r.volumetricWeightG)}. The next slab is ${grams(r.expectedSlabG)}, so the courier is right.`;
    },
    show: () => { switchView('shipments'); openDrawer(tourRow(TOUR_FAIR_AWB).key); },
    target: '.weigh',
  },
  {
    title: 'A charge that looks wrong',
    text: () => {
      const r = tourRow(TOUR_WRONG_AWB);
      return `The fair slab is ${grams(r.expectedSlabG)}. The courier billed ${grams(r.chargedWeightG)}, so ${formatINR(r.candidateDisputeInr)} can be disputed.`;
    },
    show: () => { switchView('shipments'); openDrawer(tourRow(TOUR_WRONG_AWB).key); },
    target: '.weigh',
  },
  {
    title: 'What to do first',
    text: () => `The nearest deadline is on top. ${plural(state.audit.counts.expiring24h + state.audit.counts.expiring48h, 'dispute closes', 'disputes close')} within 48 hours.`,
    show: () => switchView('disputes'),
    target: '#queue-table',
  },
  {
    title: 'A dispute, ready to check',
    text: () => 'The letter uses the same facts. A person adds photos, reads it and sends it. WeightGuard never sends anything.',
    show: () => { switchView('disputes'); openDrawer(tourRow(TOUR_WRONG_AWB).key); },
    target: '.draft-panel',
  },
];

function startTour() {
  loadDemoData();
  showTourStep(0);
}

function endTour() {
  if (tour.step < 0) return;
  tour.step = -1;
  tour.target?.classList.remove('tour-focus');
  tour.target = null;
  document.body.classList.remove('touring');
  document.getElementById('tour-bar').classList.add('hidden');
  document.getElementById('drawer-backdrop').setAttribute('aria-modal', 'true');
  closeDrawer();
}

function showTourStep(i) {
  if (i >= TOUR_STEPS.length) {
    endTour();
    switchView('dashboard');
    window.scrollTo(0, 0);
    return;
  }
  if (i < 0) return;
  const step = TOUR_STEPS[i];
  tour.step = i;
  tour.target?.classList.remove('tour-focus');
  closeDrawer();
  document.body.classList.add('touring');
  // The tour buttons sit outside the details panel, so it is not modal while the tour runs.
  document.getElementById('drawer-backdrop').setAttribute('aria-modal', 'false');
  step.show();
  document.getElementById('tour-count').textContent = `Step ${i + 1} of ${TOUR_STEPS.length}`;
  document.getElementById('tour-title').textContent = step.title;
  document.getElementById('tour-text').textContent = step.text();
  document.getElementById('tour-back').disabled = i === 0;
  document.getElementById('tour-next').textContent = i === TOUR_STEPS.length - 1 ? 'Finish' : 'Next';
  document.getElementById('tour-bar').classList.remove('hidden');
  tour.target = document.querySelector(step.target);
  tour.target?.classList.add('tour-focus');
  // Keep the top of the page in view. Scroll the details panel only when the tour bar would cover the target.
  window.scrollTo(0, 0);
  const drawer = document.querySelector('.drawer');
  drawer.scrollTop = 0;
  if (tour.target && drawer.contains(tour.target)) {
    const limit = document.getElementById('tour-bar').getBoundingClientRect().top - 16;
    const box = tour.target.getBoundingClientRect();
    if (box.bottom > limit) drawer.scrollTop = Math.min(box.bottom - limit, box.top - 16);
  }
  document.getElementById('tour-next').focus({ preventScroll: true });
}

function renderAll() {
  if (!state.isDemoMode) endTour();
  document.getElementById('watermark-bar').classList.toggle('hidden', !state.isDemoMode);
  document.getElementById('export-summary-top-btn').disabled = !state.audit;
  updateTopbar();

  if (state.audit) {
    const { counts } = state.audit;
    const urgent = counts.expiring24h + counts.expiring48h;
    document.getElementById('pill-shipments').textContent = String(counts.total);
    const pillUrg = document.getElementById('pill-urgent');
    pillUrg.textContent = String(urgent);
    pillUrg.classList.toggle('hidden', urgent === 0);
    document.getElementById('page-sub').textContent =
      `${counts.total - counts.duplicates} unique shipments audited · ${counts.discrepancies} findings · As-of ${state.asOfDate} IST${state.isDemoMode ? ' · SYNTHETIC DEMO' : ''}`;
  } else {
    document.getElementById('pill-shipments').textContent = '0';
    document.getElementById('pill-urgent').classList.add('hidden');
    document.getElementById('page-sub').textContent = 'No file loaded yet';
  }

  populateFilterOptions();
  renderDashboard();
  renderMapperAndPreview();
  if (state.activeView === 'shipments') renderShipmentsTable();
  if (state.activeView === 'disputes') renderDisputesQueue();
  if (state.activeView === 'settings') {
    renderRulesSummary();
    runWhatIf();
  }
}

function exportAuditSummaryCsv() {
  if (!state.audit) return;
  const headers = [
    'AWB', 'Order ID', 'Provider', 'Courier', 'SKU', 'Packaging Type', 'Packed Dead Wt (g)',
    'Volumetric Wt (g)', 'Expected Slab (g)', 'Charged Wt (g)', 'Weight Diff (g)',
    'Reported Additional (INR)', 'Est Billing Diff (INR)', 'Classification',
    'Discrepancy Type', 'Deadline Bucket', 'Deadline IST', 'Lifecycle State',
    'Evidence Status', 'Duplicate', 'Reason',
  ];
  const rows = state.audit.rows.map((r) => ({
    AWB: r.awb,
    'Order ID': r.orderId,
    Provider: r.provider,
    Courier: r.courier,
    SKU: r.sku,
    'Packaging Type': r.packagingType,
    'Packed Dead Wt (g)': r.totalPackedWeightG ?? '',
    'Volumetric Wt (g)': r.volumetricWeightG ?? '',
    'Expected Slab (g)': r.expectedSlabG ?? '',
    'Charged Wt (g)': r.chargedWeightG ?? '',
    'Weight Diff (g)': r.weightDiffG ?? '',
    'Reported Additional (INR)': r.reportedAdditionalInr ?? '',
    'Est Billing Diff (INR)': r.estimatedBillingDiffInr ?? '',
    Classification: r.classification,
    'Discrepancy Type': r.discrepancyType,
    'Deadline Bucket': r.deadline.bucket,
    'Deadline IST': r.deadline.deadlineIst ?? '',
    'Lifecycle State': r.lifecycleState,
    'Evidence Status': getEvidenceStatus(r, state.evidenceMap.get(r.key)),
    Duplicate: r.isDuplicate ? 'true' : 'false',
    Reason: r.reasons.join(' | '),
  }));
  // PII columns (Customer Name, Phone, Address, Email) are never included in exported reports.
  downloadFile(serializeCsv(headers, rows, { neutralizeFormulas: true }), state.isDemoMode ? 'weightguard_SYNTHETIC_DEMO_audit.csv' : 'weightguard_audit_summary.csv');
}

function matrixToTable(matrix) {
  if (!matrix || matrix.length === 0) throw new Error('Worksheet is empty.');
  const { headers, duplicates } = resolveHeaders(matrix[0]);
  const rows = [];
  const rowErrors = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (cells.every((c) => String(c || '').trim() === '')) continue;
    if (cells.length !== headers.length) {
      rowErrors.push({ rowNumber: r + 1, message: `Expected ${headers.length} columns, got ${cells.length}.` });
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = c < cells.length ? String(cells[c]) : '';
    }
    obj.__sourceRow = r + 1;
    rows.push(obj);
  }
  return { headers, duplicateHeaders: duplicates, rows, rowErrors, totalDataRows: matrix.length - 1 };
}

async function readUploadedTable(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    const { matrix } = await parseXlsxFirstSheet(buf);
    return matrixToTable(matrix);
  }
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf);
  let text;
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(u8);
  } else if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(u8);
  } else {
    text = new TextDecoder('utf-8').decode(u8);
    if (text.includes('\uFFFD')) {
      throw new Error('File contains invalid UTF-8 bytes (likely Windows-1252/ANSI CSV). Re-save as UTF-8 CSV from Excel.');
    }
  }
  return parseCsvTable(text, { tolerant: true });
}

let codOrdersTable = null;
let codRemitTable = null;
let lastCodResult = null;

function resetAuxSessionState() {
  state.skuIndex = new Map();
  state.rateCards = [];
  state.evidenceFiles = [];
  state.verifiedEvidenceKeys.clear();
  state.evidenceMap = new Map();
  state.trackerOverrides = Object.create(null);
  state.bulkTemplate = null;
  state.selectedKeys.clear();
  state.queueShowAll = false;
  state.drawerKey = null;
  // Clear COD reconciliation tables & DOM outputs (privacy wipe invariant RT-23!)
  codOrdersTable = null;
  codRemitTable = null;
  lastCodResult = null;
  closeDrawer();
  ['file-sku', 'file-rate', 'file-evidence', 'file-template', 'import-tracker-file', 'cod-orders-file', 'cod-remit-file'].forEach((id) => {
    const n = document.getElementById(id);
    if (n) n.value = '';
  });
  document.getElementById('sku-status').textContent = '';
  document.getElementById('rate-status').textContent = '';
  document.getElementById('ev-status').textContent = '0 files loaded';
  const badge = document.getElementById('template-status');
  badge.className = 'badge b-muted';
  badge.textContent = 'Draft schema';
  document.getElementById('bulk-export-msg').replaceChildren();
  const codResultEl = document.getElementById('cod-result');
  if (codResultEl) codResultEl.replaceChildren();
  const codExportBtn = document.getElementById('cod-export-btn');
  if (codExportBtn) codExportBtn.disabled = true;
}

function loadDemoData() {
  clearAlert();
  resetAuxSessionState();
  state.isDemoMode = true;
  state.asOfDate = '2026-12-28';
  document.getElementById('set-asof').value = state.asOfDate;
  document.getElementById('default-provider').value = 'generic';
  document.getElementById('default-unit').value = 'auto';
  state.rawShipmentTable = parseCsvTable(DEMO_PACK.shipmentsCsv);
  state.mapping = autoMapHeaders(state.rawShipmentTable.headers);
  state.skuIndex = buildSkuIndex(parseCsvTable(DEMO_PACK.skuCsv));
  state.rateCards = buildRateCardList(parseCsvTable(DEMO_PACK.rateCsv));
  document.getElementById('sku-status').textContent = `${state.skuIndex.size} demo SKUs loaded`;
  document.getElementById('rate-status').textContent = `${state.rateCards.length} demo rate rows loaded`;
  runAudit();
  switchView('dashboard');
}

function clearAllData() {
  state.isDemoMode = false;
  state.rawShipmentTable = null;
  state.mapping = {};
  state.audit = null;
  state.asOfDate = formatIstDate(Date.now());
  document.getElementById('set-asof').value = state.asOfDate;
  document.getElementById('default-provider').value = 'generic';
  document.getElementById('default-unit').value = 'auto';
  resetAuxSessionState();
  const fileShip = document.getElementById('file-shipments');
  if (fileShip) fileShip.value = '';
  document.getElementById('import-warnings').replaceChildren();
  clearAlert();
  renderAll();
}

// Wire navigation
document.querySelectorAll('[role="tab"]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});
document.getElementById('load-demo-btn').addEventListener('click', loadDemoData);
document.getElementById('empty-demo-btn').addEventListener('click', loadDemoData);
document.getElementById('see-disputes-btn').addEventListener('click', () => switchView('disputes'));
document.getElementById('empty-import-btn').addEventListener('click', () => switchView('import'));
document.getElementById('exit-demo-btn').addEventListener('click', clearAllData);
document.getElementById('clear-all-btn').addEventListener('click', clearAllData);
document.getElementById('export-summary-top-btn').addEventListener('click', exportAuditSummaryCsv);
document.getElementById('export-audit-csv-btn').addEventListener('click', exportAuditSummaryCsv);
document.getElementById('print-summary-btn').addEventListener('click', () => window.print());
document.getElementById('drawer-close-btn').addEventListener('click', closeDrawer);
document.getElementById('drawer-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'drawer-backdrop') closeDrawer();
});
document.getElementById('tour-btn').addEventListener('click', startTour);
document.getElementById('empty-tour-btn').addEventListener('click', startTour);
document.getElementById('tour-next').addEventListener('click', () => showTourStep(tour.step + 1));
document.getElementById('tour-back').addEventListener('click', () => showTourStep(tour.step - 1));
document.getElementById('tour-end').addEventListener('click', endTour);
document.getElementById('whatif-divisor').addEventListener('change', runWhatIf);
document.querySelectorAll('[data-divisor]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('whatif-divisor').value = btn.dataset.divisor;
    runWhatIf();
  });
});
document.addEventListener('keydown', (e) => {
  if (tour.step < 0) return;
  if (e.key === 'Escape') {
    e.stopImmediatePropagation();
    endTour();
    return;
  }
  // Arrow keys and slide clickers move the tour, except while someone is typing.
  if (e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    e.preventDefault();
    showTourStep(tour.step + 1);
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    showTourStep(tour.step - 1);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('drawer-backdrop').classList.contains('hidden')) closeDrawer();
});

// File handlers
document.getElementById('file-shipments').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    clearAlert();
    const tbl = await readUploadedTable(file);
    // Prevent synthetic demo SKU/rate-card/tracker/asOfDate from ever contaminating real uploads!
    if (state.isDemoMode) {
      resetAuxSessionState();
      state.asOfDate = formatIstDate(Date.now());
      document.getElementById('set-asof').value = state.asOfDate;
    } else {
      state.selectedKeys.clear();
      state.verifiedEvidenceKeys.clear();
    }
    state.isDemoMode = false;
    state.rawShipmentTable = tbl;
    state.mapping = autoMapHeaders(tbl.headers);
    // The old result belongs to the old file. The new one appears when the audit is run.
    state.audit = null;
    state.evidenceMap = new Map();
    closeDrawer();
    const preset = guessCsvPreset(tbl.headers);
    document.getElementById('default-provider').value = preset === 'shiprocket' || preset === 'delhivery' ? preset : 'generic';
    const warns = [];
    if (tbl.skippedBannerRows?.length) warns.push(`Skipped ${tbl.skippedBannerRows.length} top banner/title row(s) before headers.`);
    if (tbl.duplicateHeaders.length) warns.push(`Duplicate header(s) preserved uniquely: ${tbl.duplicateHeaders.map((d) => `${d.original} -> ${d.renamed}`).join(', ')}`);
    const pii = identifyPiiColumns(tbl.headers);
    if (pii.length) warns.push(`Detected personal-data column(s) (${pii.join(', ')}): omitted from exported audit reports.`);
    if (tbl.rowErrors.length) warns.push(`${tbl.rowErrors.length} malformed column-count row(s) detected.`);
    const box = document.getElementById('import-warnings');
    box.replaceChildren();
    if (warns.length) {
      const a = el('div', 'alert alert-warn');
      a.appendChild(el('strong', '', `Import checks (guessed preset: ${preset}; verify mapping before running)`));
      warns.forEach((w) => a.appendChild(el('div', '', w)));
      box.appendChild(a);
    }
    renderAll();
  } catch (err) {
    showAlert('err', 'Import failed', err.message);
  }
});

document.getElementById('file-sku').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const tbl = await readUploadedTable(file);
    state.skuIndex = buildSkuIndex(tbl);
    document.getElementById('sku-status').textContent = `${state.skuIndex.size} SKUs loaded`;
    if (state.rawShipmentTable) runAudit();
  } catch (err) {
    showAlert('err', 'SKU master import failed', err.message);
  }
});

document.getElementById('file-rate').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const tbl = await readUploadedTable(file);
    state.rateCards = buildRateCardList(tbl);
    document.getElementById('rate-status').textContent = `${state.rateCards.length} rate rows loaded`;
    if (state.rawShipmentTable) runAudit();
  } catch (err) {
    showAlert('err', 'Rate card import failed', err.message);
  }
});

document.getElementById('file-evidence').addEventListener('change', (e) => {
  const list = Array.from(e.target.files || []);
  state.evidenceFiles = list.map((f) => ({ name: f.name, relativePath: f.webkitRelativePath || f.name, size: f.size }));
  document.getElementById('ev-status').textContent = `${state.evidenceFiles.length} local file(s) indexed (not uploaded)`;
  if (state.audit) {
    state.evidenceMap = matchEvidenceFiles(state.audit.rows, state.evidenceFiles, state.verifiedEvidenceKeys);
    renderAll();
  }
});

document.getElementById('run-audit-btn').addEventListener('click', () => {
  runAudit();
  switchView('dashboard');
});

// Filters & pagination
const filterBind = [
  ['f-search', 'search', 'input'],
  ['f-class', 'classification', 'change'],
  ['f-deadline', 'deadline', 'change'],
  ['f-courier', 'courier', 'change'],
  ['f-state', 'lifecycle', 'change'],
  ['f-evidence', 'evidence', 'change'],
  ['f-sort', 'sort', 'change'],
];
filterBind.forEach(([id, key, evt]) => {
  document.getElementById(id).addEventListener(evt, (e) => {
    state.filters[key] = e.target.value;
    state.page = 1;
    renderShipmentsTable();
  });
});

document.getElementById('default-provider').addEventListener('change', () => {
  if (state.rawShipmentTable && state.audit) runAudit({ preservePage: true });
});
document.getElementById('default-unit').addEventListener('change', () => {
  if (state.rawShipmentTable && state.audit) runAudit({ preservePage: true });
});
document.getElementById('queue-show-all-btn').addEventListener('click', () => {
  state.queueShowAll = !state.queueShowAll;
  renderDisputesQueue();
});

document.getElementById('reset-filters-btn').addEventListener('click', () => {
  state.filters = { search: '', classification: 'all', deadline: 'all', courier: 'all', lifecycle: 'all', evidence: 'all', sort: 'priority' };
  document.getElementById('f-search').value = '';
  ['f-class', 'f-deadline', 'f-courier', 'f-state', 'f-evidence'].forEach((id) => {
    document.getElementById(id).value = 'all';
  });
  document.getElementById('f-sort').value = 'priority';
  state.page = 1;
  renderShipmentsTable();
});

document.getElementById('prev-page-btn').addEventListener('click', () => { if (state.page > 1) { state.page -= 1; renderShipmentsTable(); } });
document.getElementById('next-page-btn').addEventListener('click', () => { state.page += 1; renderShipmentsTable(); });
document.getElementById('select-visible-btn').addEventListener('click', () => {
  const rows = getFilteredShipments();
  rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE).forEach((r) => state.selectedKeys.add(r.key));
  renderShipmentsTable();
});
document.getElementById('select-all-filtered-btn').addEventListener('click', () => {
  getFilteredShipments().forEach((r) => state.selectedKeys.add(r.key));
  renderShipmentsTable();
});
document.getElementById('clear-sel-btn').addEventListener('click', () => { state.selectedKeys.clear(); renderShipmentsTable(); });

// Bulk template & exports (auto-splits >3,000 rows into compliant batches + provider filter)
document.getElementById('file-template').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    state.bulkTemplate = parseBlankClaimTemplate(await file.text());
    const badge = document.getElementById('template-status');
    badge.className = 'badge b-ok';
    badge.textContent = `Official template (${state.bulkTemplate.headers.length} cols)`;
  } catch (err) {
    showAlert('err', 'Template import failed', err.message);
  }
});

function runBulkExport(rows, baseName) {
  const msg = document.getElementById('bulk-export-msg');
  msg.replaceChildren();
  const providerFilter = document.getElementById('bulk-provider-filter').value || 'all';
  const filtered = providerFilter === 'all' ? rows : rows.filter((r) => r.provider === providerFilter);
  const providersPresent = Array.from(new Set(filtered.map((r) => r.provider)));
  try {
    const out = buildBulkClaimBatches(filtered, { template: state.bulkTemplate, maxBulkRows: 3000 });
    if (out.totalExported === 0) {
      const a = el('div', 'alert alert-warn');
      a.appendChild(el('strong', '', `0 eligible rows exported (${out.blocked.length} blocked)`));
      a.appendChild(el('div', '', 'Verify selection, provider filter, classifications, AWB presence, and claim deadlines.'));
      msg.appendChild(a);
      return;
    }
    const stem = baseName.replace(/\.csv$/i, '');
    out.batches.forEach((b) => {
      const fname = out.batches.length === 1 ? baseName : `${stem}_part${b.part}.csv`;
      downloadFile(b.csv, fname);
    });
    const mixedWarn = providersPresent.length > 1 ? ` Note: export mixes ${providersPresent.length} providers (${providersPresent.join(', ')}) — select one provider for portal uploads.` : '';
    const a = el('div', `alert ${out.isVerifiedTemplate && providersPresent.length <= 1 ? 'alert-ok' : 'alert-warn'}`);
    a.appendChild(el('strong', '', `Exported ${out.totalExported} row(s) in ${out.batches.length} file(s); blocked ${out.blocked.length} ineligible row(s)`));
    a.appendChild(el('div', '', `${out.batches[0].warning}${mixedWarn}`));
    msg.appendChild(a);
  } catch (err) {
    const a = el('div', 'alert alert-err');
    a.appendChild(el('strong', '', 'Bulk export blocked'));
    a.appendChild(el('div', '', err.message));
    msg.appendChild(a);
  }
}

document.getElementById('export-selected-bulk-btn').addEventListener('click', () => {
  if (!state.audit) return;
  const rows = state.audit.rows.filter((r) => state.selectedKeys.has(r.key));
  runBulkExport(rows, 'weightguard_bulk_claims_selected.csv');
});

document.getElementById('export-high-bulk-btn').addEventListener('click', () => {
  if (!state.audit) return;
  const rows = state.audit.rows.filter((r) => r.classification === CLASSIFICATIONS.HIGH);
  runBulkExport(rows, 'weightguard_bulk_claims_high.csv');
});

document.getElementById('export-tracker-btn').addEventListener('click', () => {
  downloadFile(exportTrackerState(state.trackerOverrides, { asOfDate: state.asOfDate }), 'weightguard_tracker_backup.json', 'application/json;charset=utf-8');
});

document.getElementById('import-tracker-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    state.trackerOverrides = importTrackerState(await file.text());
    if (state.rawShipmentTable) runAudit();
    showAlert('ok', 'Tracker restored', `Loaded ${Object.keys(state.trackerOverrides).length} lifecycle override(s).`);
  } catch (err) {
    showAlert('err', 'Tracker import failed', err.message);
  }
});

// Pre-shipment calculator
function runPreShip() {
  const out = document.getElementById('pc-result');
  out.replaceChildren();
  try {
    const res = calculatePreShipment({
      deadWeightG: Number(document.getElementById('pc-dead').value),
      packagingWeightG: Number(document.getElementById('pc-pack').value || 0),
      lengthCm: Number(document.getElementById('pc-l').value || 0),
      breadthCm: Number(document.getElementById('pc-b').value || 0),
      heightCm: Number(document.getElementById('pc-h').value || 0),
      packagingType: document.getElementById('pc-type').value,
      divisor: Number(document.getElementById('pc-div').value || 5000),
      slabStepG: Number(document.getElementById('pc-step').value || 500),
      minWeightG: Number(document.getElementById('pc-min').value || 500),
      ratePerSlabInr: document.getElementById('pc-rate').value ? Number(document.getElementById('pc-rate').value) : null,
    });
    const grid = el('div', 'kv-grid');
    [
      ['Total Dead Wt', `${res.totalDeadG} g`],
      ['Volumetric Wt', res.volumetricG !== null ? `${res.volumetricG} g` : 'N/A'],
      ['Flyer Rule Applied', res.flyerApplies ? 'Yes (≤1 kg)' : 'No'],
      ['Chargeable Wt', `${res.chargeableG} g`],
      ['Expected Slab', `${res.slabG} g (${(res.slabG / 1000).toFixed(2)} kg)`],
      ['Slab-Trap Status', res.nearTrap ? `TRAP (+${res.overageG} g over)` : 'Clear'],
    ].forEach(([k, v]) => {
      const box = el('div', 'kv');
      box.appendChild(el('span', '', k));
      box.appendChild(el('strong', '', v));
      grid.appendChild(box);
    });
    out.appendChild(grid);
    res.warnings.forEach((w) => {
      const a = el('div', 'alert alert-warn mt-sm');
      a.textContent = w;
      out.appendChild(a);
    });
  } catch (err) {
    const a = el('div', 'alert alert-err');
    a.textContent = err.message;
    out.appendChild(a);
  }
}
document.getElementById('pc-calc-btn').addEventListener('click', runPreShip);

// Weight Freeze 6-photo checklist (PP10, PP35)
document.getElementById('export-freeze-btn').addEventListener('click', () => {
  const txt = buildWeightFreezeChecklist(state.audit?.repeatSkus || [], 10);
  downloadFile(txt, 'weightguard_weight_freeze_checklist.txt', 'text/plain;charset=utf-8');
});

// COD 3-hop remittance reconciler (PP28, PP30) — state declarations live above resetAuxSessionState().
document.getElementById('cod-orders-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (f) {
    try { codOrdersTable = await readUploadedTable(f); } catch (err) { showAlert('err', 'COD Orders import failed', err.message); }
  }
});
document.getElementById('cod-remit-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (f) {
    try { codRemitTable = await readUploadedTable(f); } catch (err) { showAlert('err', 'COD Remittance import failed', err.message); }
  }
});
document.getElementById('cod-run-btn').addEventListener('click', () => {
  const out = document.getElementById('cod-result');
  out.replaceChildren();
  if (!codOrdersTable || !codRemitTable) {
    const a = el('div', 'alert alert-warn');
    a.textContent = 'Select both Orders CSV and Remittance/Payout CSV first.';
    out.appendChild(a);
    return;
  }
  try {
    lastCodResult = reconcileCodRemittance({ ordersTable: codOrdersTable, remittanceTable: codRemitTable });
    const { summary, findings } = lastCodResult;
    const grid = el('div', 'kv-grid');
    [
      ['Matched COD Orders', String(summary.totalOrdersMatched)],
      ['Expected Delivered COD', formatINR(summary.totalExpectedCodInr)],
      ['Total Remitted', formatINR(summary.totalRemittedInr)],
      ['Total Shortfall / Unremitted', formatINR(summary.totalShortfallInr)],
      ['Unremitted Delivered', String(summary.unremittedCount)],
      ['RTO on Delivered', String(summary.rtoOnDeliveredCount)],
    ].forEach(([k, v]) => {
      const box = el('div', 'kv');
      box.appendChild(el('span', '', k));
      box.appendChild(el('strong', '', v));
      grid.appendChild(box);
    });
    out.appendChild(grid);
    if (findings.length > 0) {
      const wrap = el('div', 'table-wrap mt-sm');
      const tbl = document.createElement('table');
      const th = document.createElement('thead');
      const hr = el('tr');
      ['AWB', 'Issue', 'Expected Net', 'Remitted', 'Shortfall', 'Reason'].forEach((h) => hr.appendChild(el('th', '', h)));
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      findings.slice(0, 100).forEach((f) => {
        const tr = el('tr');
        tr.appendChild(el('td', 'mono', f.awb));
        tr.appendChild(el('td', '', f.issue));
        tr.appendChild(el('td', 'num', formatINR(f.expectedNetInr)));
        tr.appendChild(el('td', 'num', formatINR(f.remittedInr)));
        tr.appendChild(el('td', 'num', formatINR(f.shortfallInr)));
        tr.appendChild(el('td', '', f.reason));
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
      out.appendChild(wrap);
    }
    document.getElementById('cod-export-btn').disabled = findings.length === 0;
  } catch (err) {
    const a = el('div', 'alert alert-err');
    a.textContent = err.message;
    out.appendChild(a);
  }
});
document.getElementById('cod-export-btn').addEventListener('click', () => {
  if (!lastCodResult?.findings?.length) return;
  const headers = ['AWB', 'Order ID', 'Issue', 'Expected COD (INR)', 'Expected Net (INR)', 'Remitted (INR)', 'Shortfall (INR)', 'Reason'];
  const rows = lastCodResult.findings.map((f) => ({
    AWB: f.awb,
    'Order ID': f.orderId,
    Issue: f.issue,
    'Expected COD (INR)': f.expectedCodInr,
    'Expected Net (INR)': f.expectedNetInr,
    'Remitted (INR)': f.remittedInr,
    'Shortfall (INR)': f.shortfallInr,
    Reason: f.reason,
  }));
  downloadFile(serializeCsv(headers, rows, { neutralizeFormulas: true }), 'weightguard_cod_reconciliation_findings.csv');
});

// Flat-Zone vs Slab Break-Even Comparator (PP24)
function runFlatZoneCompare() {
  const out = document.getElementById('fz-result');
  out.replaceChildren();
  try {
    const res = compareFlatZoneBreakEven({
      slabBaseInr: Number(document.getElementById('fz-base').value || 0),
      slabAddlInr: Number(document.getElementById('fz-addl').value || 0),
      slabStepG: Number(document.getElementById('fz-step').value || 500),
      minWeightG: Number(document.getElementById('fz-min').value || 500),
      flatZoneRateInr: Number(document.getElementById('fz-rate').value || 0),
      flatZoneCapG: Number(document.getElementById('fz-cap').value || 2000),
    });
    const note = el('p', 'panel-note', res.breakEvenWeightG ? `Flat-zone breaks even or saves starting at ${res.breakEvenWeightG} g.` : 'Slab pricing remains cheaper across tested weights up to the flat-zone cap.');
    out.appendChild(note);
    const wrap = el('div', 'table-wrap mt-sm');
    const tbl = document.createElement('table');
    const th = document.createElement('thead');
    const hr = el('tr');
    ['Weight (g)', 'Slab Cost', 'Flat-Zone Cost', 'Recommendation'].forEach((h) => hr.appendChild(el('th', '', h)));
    th.appendChild(hr);
    tbl.appendChild(th);
    const tb = document.createElement('tbody');
    res.rows.forEach((r) => {
      const tr = el('tr');
      tr.appendChild(el('td', 'num', `${r.weightG} g`));
      tr.appendChild(el('td', 'num', formatINR(r.slabCostInr)));
      tr.appendChild(el('td', 'num', r.flatCostInr !== null ? formatINR(r.flatCostInr) : 'N/A (over cap)'));
      tr.appendChild(el('td', '', r.recommendation));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    wrap.appendChild(tbl);
    out.appendChild(wrap);
  } catch (err) {
    const a = el('div', 'alert alert-err');
    a.textContent = err.message;
    out.appendChild(a);
  }
}
document.getElementById('fz-calc-btn').addEventListener('click', runFlatZoneCompare);
runFlatZoneCompare();

// Settings
document.getElementById('set-asof').value = state.asOfDate;
document.getElementById('set-sat').value = String(state.excludeSaturdays);
document.getElementById('set-holidays').value = state.holidays.join('\n');
document.getElementById('apply-settings-btn').addEventListener('click', () => {
  state.asOfDate = document.getElementById('set-asof').value || formatIstDate(Date.now());
  state.excludeSaturdays = document.getElementById('set-sat').value === 'true';
  const rawTokens = document.getElementById('set-holidays').value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const validHolidays = [];
  const invalidHolidays = [];
  for (const tok of rawTokens) {
    const m = tok.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m && isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) validHolidays.push(tok);
    else invalidHolidays.push(tok);
  }
  state.holidays = validHolidays;
  if (state.rawShipmentTable) runAudit({ preservePage: true });
  const warnText = invalidHolidays.length ? ` Ignored invalid date(s): ${invalidHolidays.join(', ')}.` : '';
  showAlert(invalidHolidays.length ? 'warn' : 'ok', 'Settings applied', `Re-audited using IST reference date ${state.asOfDate} and ${state.holidays.length} holiday(s).${warnText}`);
});

renderRulesSummary();
runPreShip();
renderAll();
updateTopbar();


})();
