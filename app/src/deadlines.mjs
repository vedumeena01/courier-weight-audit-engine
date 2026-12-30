/**
 * WeightGuard — IST-aware dispute deadline calculator (Asia/Kolkata, UTC+05:30).
 *
 * Pure ES module. Never relies on the user's OS timezone.
 * Supports ISO, Indian DD/MM/YYYY, single-digit D/M/YYYY, 2-digit YY,
 * named months ("20 Dec 2026", "12-Dec-2026", "Dec 20, 2026"), and 12-hour AM/PM.
 * Surfaces both working-day estimate and conservative calendar-day worst-case cutoff.
 */

export const IST_OFFSET_MS = 330 * 60 * 1000; // +05:30 (no DST in India)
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

export const SUBMITTED_STATES = new Set([
  'Submitted',
  'Under review',
  'Accepted',
  'Rejected',
  'Escalated',
  'Credit issued',
  'Recovered',
  'Closed',
]);

export function isValidCalendarDate(y, m, d) {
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
export function isAmbiguousSlashDate(raw) {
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
export function parseIstDate(raw, { endOfDay = false, dateFormat = 'DMY' } = {}) {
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
export function formatIstDate(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const shifted = new Date(ms + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getIstWeekday(ms) {
  const shifted = new Date(ms + IST_OFFSET_MS);
  return shifted.getUTCDay(); // 0=Sun, 6=Sat
}

export function isNonWorkingDay(ms, { holidays = new Set(), excludeSaturdays = false } = {}) {
  const dow = getIstWeekday(ms);
  if (dow === 0) return true; // Sunday
  if (excludeSaturdays && dow === 6) return true; // Saturday
  return holidays.has(formatIstDate(ms));
}

/**
 * Add N working days or calendar days in IST starting from anchorMs.
 */
export function addDaysIst(anchorMs, count, { windowType = 'calendar', holidays = new Set(), excludeSaturdays = false } = {}) {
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
export function evaluateDeadline({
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
