/**
 * WeightGuard — Strict RFC 4180 CSV parser, safe formula-guarded exporter,
 * duplicate header resolver, unit detector, column auto-mapper, and INR formatter.
 *
 * Pure ES module (Node 20+ and modern browsers, zero external dependencies).
 * Always preserves identifiers (AWB, Order ID, Shipment ID, SKU) as strings so
 * leading zeros are never lost.
 */

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024; // 25 MiB browser memory guard
export const MAX_IMPORT_ROWS = 50000;

export function stripBom(text) {
  if (typeof text !== 'string') return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function detectDelimiter(text) {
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
export function parseCsvMatrix(rawText, { maxBytes = MAX_IMPORT_BYTES, maxRows = MAX_IMPORT_ROWS, delimiter = null, tolerant = false } = {}) {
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
export function resolveHeaders(rawHeaders) {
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
export function parseCsvTable(rawText, options = {}) {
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
export function escapeCsvCell(value, { neutralizeFormulas = true } = {}) {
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

export function serializeCsv(headers, rows, options = {}) {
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
export function parseStrictNumber(value) {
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
export function parsePercentNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s*%$/, '').trim();
  return parseStrictNumber(cleaned);
}

/**
 * Detect weight unit from header text or value suffix (separator-aware: handles Weight_kg, Weight_gm, etc.).
 */
export function detectWeightUnit(headerName = '', sampleValue = '') {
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

export function parseWeightToGrams(rawValue, headerUnit = null) {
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
export function parseDimensionsTriplet(rawText) {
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
export function formatINR(amount, { showUnavailable = true } = {}) {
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
export const PII_HEADER_RE = /(?:^|[\s_-])(customer|buyer|consignee|recipient|billing|shipping|delivery|whatsapp|aadhaar|aadhar|gstin|pan|phone|mobile|contact|email|address|pin\s*code|pincode|zip)(?:$|[\s_-])/i;

export function identifyPiiColumns(headers) {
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
export const SHIPMENT_FIELD_ALIASES = Object.freeze({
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

export function normalizeHeaderToken(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function autoMapHeaders(headers, aliasMap = SHIPMENT_FIELD_ALIASES) {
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
export function guessCsvPreset(headers) {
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
