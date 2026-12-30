/**
 * WeightGuard — Versioned courier rule configuration & lookup helpers.
 *
 * Single source of truth: loads config/courier-rules.json via auto-generated
 * src/rules-data.mjs (synced by app/build_offline.mjs). Never hardcode rules
 * separately from config/courier-rules.json.
 */

import { COURIER_RULES_JSON } from './rules-data.mjs';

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

export const DEFAULT_HOLIDAYS_2026_2027 = Object.freeze(COURIER_RULES_JSON.default_holidays_2026_2027 || []);
export const DEFAULT_COURIER_RULES = buildDefaultRules(COURIER_RULES_JSON);

export function normalizeHolidays(rulesConfig) {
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
export function resolveServiceDivisor(providerRule, courierName = '', serviceName = '') {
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

export function resolveProviderRule(rulesConfig, providerName = '', courierName = '') {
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
