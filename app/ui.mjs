/**
 * WeightGuard — Enterprise Dashboard & Workflow UI Controller.
 *
 * Security & privacy invariants:
 * - Zero innerHTML / outerHTML / eval / remote requests / analytics.
 * - Zero default localStorage/IndexedDB persistence of imported seller data.
 * - Every demo dataset carries an unmissable SYNTHETIC DATA — DEMONSTRATION ONLY bar.
 * - Every button is wired and functional.
 */

import {
  SHIPMENT_FIELD_ALIASES,
  autoMapHeaders,
  formatINR,
  guessCsvPreset,
  identifyPiiColumns,
  parseCsvTable,
  resolveHeaders,
  serializeCsv,
} from './src/csv.mjs';
import { formatIstDate, isValidCalendarDate } from './src/deadlines.mjs';
import { parseXlsxFirstSheet } from './src/xlsx-reader.mjs';
import { DEFAULT_COURIER_RULES } from './src/rules.mjs';
import {
  CLASSIFICATIONS,
  auditShipments,
  buildRateCardList,
  buildSkuIndex,
  calculatePreShipment,
} from './src/engine.mjs';
import { matchEvidenceFiles } from './src/evidence.mjs';
import { compareFlatZoneBreakEven, reconcileCodRemittance } from './src/reconcile.mjs';
import { buildWeightFreezeChecklist, generateEscalationLetter } from './src/escalation.mjs';
import { buildShipmentTrace, explainTrace, withDivisor } from '../engine-v2/pipeline.mjs';
import {
  LIFECYCLE_STATES,
  buildBulkClaimBatches,
  buildBulkClaimCsv,
  canSubmitClaim,
  compareByDeadline,
  compareByPriority,
  exportTrackerState,
  generateDisputeDraft,
  getEvidenceStatus,
  importTrackerState,
  parseBlankClaimTemplate,
} from './src/disputes.mjs';
import { DEMO_PACK } from './src/demo-data.mjs';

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
