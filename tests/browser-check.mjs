/**
 * Runs the built offline app in real browsers and walks through it like a user.
 * Needs no packages, only the browsers themselves.
 *
 *   node tests/browser-check.mjs                 every browser found on this computer
 *   node tests/browser-check.mjs firefox edge    these ones, and fail if one is missing
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'offline-app');
const TYPES = { 'index.html': 'text/html', 'bundle.js': 'text/javascript', 'styles.css': 'text/css' };

const env = process.env;
const win = (...tail) => [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).map((base) => path.join(base, ...tail));
const PLACES = {
  chrome: [...win('Google', 'Chrome', 'Application', 'chrome.exe'), '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  edge: [...win('Microsoft', 'Edge', 'Application', 'msedge.exe'), '/usr/bin/microsoft-edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  firefox: [...win('Mozilla Firefox', 'firefox.exe'), '/usr/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'],
};
const find = (name) => PLACES[name]?.find((p) => existsSync(p));

/** A one-sheet XLSX with compressed parts, like the ones Excel writes. */
function makeXlsx(rows) {
  const cells = rows.map((r) => `<row>${r.map((v) => `<c t="inlineStr"><is><t>${v}</t></is></c>`).join('')}</row>`).join('');
  const files = {
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`,
  };
  const body = [];
  const index = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const packed = deflateRawSync(raw);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(8, 4);
    common.writeUInt32LE(crc32(raw), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(raw.length, 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, Buffer.from(name), packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, Buffer.from(name)]));
    body.push(local);
    at += local.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(index.length, 8);
  end.writeUInt16LE(index.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}

/** Runs inside the browser. The app sits in a frame, so its own content policy stays in force. */
async function walk() {
  const results = [];
  const check = (name, ok, info = '') => results.push({ name, ok: Boolean(ok), info: String(info) });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => {
    for (let i = 0; i < 100 && !fn(); i++) await wait(50);
    return fn();
  };
  try {
    for (const [label, width, height] of [['desktop', 1280, 720], ['phone', 375, 812]]) {
      const frame = document.createElement('iframe');
      frame.width = width;
      frame.height = height;
      frame.src = '/index.html';
      const loaded = new Promise((r) => { frame.onload = r; });
      document.body.append(frame);
      await loaded;
      const w = frame.contentWindow;
      const d = frame.contentDocument;
      const errors = [];
      w.addEventListener('error', (e) => errors.push(e.message));
      w.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
      d.addEventListener('securitypolicyviolation', (e) => errors.push(`policy: ${e.violatedDirective}`));
      const $ = (s) => d.querySelector(s);
      const seen = (s) => $(s) !== null && w.getComputedStyle($(s)).display !== 'none' && $(s).getClientRects().length > 0;
      const fits = () => d.documentElement.scrollWidth <= w.innerWidth;
      const pick = (id, name, data) => {
        const list = new w.DataTransfer();
        list.items.add(new w.File([data], name));
        $(id).files = list.files;
        $(id).dispatchEvent(new w.Event('change', { bubbles: true }));
      };
      const add = (name, ok, info) => check(`${label}: ${name}`, ok, info);

      add('start screen', seen('#dash-empty') && seen('#empty-tour-btn') && fits());
      $('#empty-tour-btn').click();
      const titles = [];
      let tourOk = true;
      for (let i = 0; i < 5; i++) {
        titles.push($('#tour-title').textContent);
        const bar = $('#tour-bar').getBoundingClientRect();
        tourOk = tourOk && seen('.tour-focus') && bar.top > 0 && bar.bottom <= w.innerHeight && bar.right <= w.innerWidth;
        if (i < 4) d.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
      add('guided demo, 5 steps', tourOk && new Set(titles).size === 5, titles.join(' / '));
      add('dispute letter', $('.draft-panel textarea').value.includes('000900000006'));
      $('#tour-next').click();
      add('guided demo closes', !seen('#tour-bar') && !seen('#drawer-backdrop'));
      add('result', $('#result-title').textContent === '66 of 99 charges are fair', $('#result-title').textContent);
      for (const view of ['dashboard', 'shipments', 'import', 'disputes', 'calculator', 'settings']) {
        $(`[data-view=${view}]`).click();
        add(`${view} fits the width`, seen(`#view-${view}`) && fits(), `${d.documentElement.scrollWidth} of ${w.innerWidth}`);
      }
      $('[data-divisor="6000"]').click();
      add('trial divisor', $('#whatif-result').textContent.includes('56 of 99 fair'));

      for (const kind of ['csv', 'xlsx']) {
        $('[data-view=import]').click();
        const data = await (await fetch(`/own.${kind}`)).arrayBuffer();
        pick('#file-shipments', `own.${kind}`, data);
        const ready = await until(() => seen('#mapper-panel') && $('#pill-shipments').textContent === '0');
        $('#run-audit-btn').click();
        $('[data-view=dashboard]').click();
        add(`own ${kind.toUpperCase()} file`, ready && $('#result-title').textContent === '1 of 2 charges are fair', `${$('#result-title').textContent} ${$('#global-alert').textContent}`);
      }
      add('no errors', errors.length === 0, errors.join('; '));
      frame.remove();
    }
  } catch (err) {
    check('finished', false, err?.stack || err);
  }
  await fetch('/done', { method: 'POST', body: JSON.stringify({ agent: navigator.userAgent, results }) });
}

const OWN = [
  ['AWB', 'Courier', 'Dead Weight (g)', 'Charged Weight (g)', 'Length (cm)', 'Breadth (cm)', 'Height (cm)'],
  ['0012345671', 'Delhivery', '400', '1500', '30', '20', '10'],
  ['0012345672', 'Delhivery', '400', '3000', '30', '20', '10'],
];

function runBrowser(name, exe) {
  return new Promise((resolve) => {
    const profile = mkdtempSync(path.join(os.tmpdir(), 'wg-browser-'));
    const strange = [];
    let child;
    let timer;
    const server = createServer((req, res) => {
      const file = new URL(req.url, 'http://localhost').pathname.slice(1);
      const send = (type, data) => {
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        res.end(data);
      };
      if (TYPES[file]) send(`${TYPES[file]}; charset=utf-8`, readFileSync(path.join(DIST, file)));
      else if (file === 'walk') send('text/html; charset=utf-8', `<!doctype html><title>check</title><body><script>(${walk})()</script></body>`);
      else if (file === 'own.csv') send('text/csv', OWN.map((r) => r.join(',')).join('\n'));
      else if (file === 'own.xlsx') send('application/octet-stream', makeXlsx(OWN));
      else if (file === 'done') {
        let text = '';
        req.on('data', (c) => { text += c; });
        req.on('end', () => {
          res.end();
          finish(JSON.parse(text));
        });
      } else {
        if (file !== 'favicon.ico') strange.push(req.url);
        res.writeHead(404).end();
      }
    });
    const finish = (report) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      const gone = new Promise((r) => (child.exitCode === null ? child.once('exit', r) : r()));
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill();
      Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]).then(() => {
        try {
          rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch { /* a leftover temporary profile does not matter */ }
        const results = report?.results || [{ name: 'browser answered in 60 seconds', ok: false, info: '' }];
        results.push({ name: 'asked for no other files', ok: strange.length === 0, info: strange.join(', ') });
        resolve({ name, agent: report?.agent || '', results });
      });
    };
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}/walk`;
      const args = name === 'firefox'
        ? ['--headless', '--no-remote', '--profile', profile, url]
        : ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1400,1000', `--user-data-dir=${profile}`, ...(env.CI ? ['--no-sandbox'] : []), url];
      child = spawn(exe, args, { stdio: 'ignore' });
      child.on('error', () => finish(null));
      timer = setTimeout(() => finish(null), 60000);
    });
  });
}

const asked = process.argv.slice(2);
const names = asked.length ? asked : Object.keys(PLACES).filter(find);
let failed = names.length === 0;
if (failed) console.log('No browser found.');
for (const name of names) {
  const exe = find(name);
  if (!exe) {
    console.log(`${name}: not installed`);
    failed = true;
    continue;
  }
  const { agent, results } = await runBrowser(name, exe);
  const bad = results.filter((r) => !r.ok);
  console.log(`${name}: ${results.length - bad.length} of ${results.length} checks passed  (${agent.split(' ').slice(-2).join(' ')})`);
  for (const r of bad) console.log(`  FAILED ${r.name}: ${r.info}`);
  if (bad.length) failed = true;
}
process.exitCode = failed ? 1 : 0;
