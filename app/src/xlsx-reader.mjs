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
  const { inflateRawSync } = await import('node:zlib');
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
export async function parseXlsxFirstSheet(arrayBuffer) {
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
