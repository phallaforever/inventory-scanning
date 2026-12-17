const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');
const CSV_FILE = path.join(ROOT, 'items.csv');
const OUT_FILE = path.join(ROOT, 'items.config.js');

function fail(message) {
  console.error('generate-items: ' + message);
  process.exit(1);
}

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value.replace(/\\n/g, '\n');
  }
  return out;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

const itemUom = value => value && typeof value === 'object' && !Array.isArray(value)
  ? (value.uom ?? value.unit ?? value.units ?? value.unitOfMeasure ?? value.unit_of_measure ?? value.measure)
  : undefined;

function addItem(out, code, description, uom, label) {
  const c = String(code == null ? '' : code).trim().toUpperCase();
  const d = String(description == null ? '' : description).trim();
  const u = String(uom == null ? '' : uom).trim().toUpperCase();
  if (!c || ['__PROTO__', 'PROTOTYPE', 'CONSTRUCTOR'].includes(c)) fail(label + ' needs an item code.');
  if (!d) fail(label + ' needs a description.');
  if (Object.prototype.hasOwnProperty.call(out, c)) fail('Duplicate item code: ' + c);
  out[c] = { description: d, uom: u };
}

function collect(src) {
  const out = {};
  if (Array.isArray(src)) {
    src.forEach((entry, index) => {
      const label = 'Item #' + (index + 1);
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(label + ' must be a JSON object.');
      addItem(
        out,
        entry.code ?? entry.item ?? entry.itemCode ?? entry.sku ?? entry.barcode ?? entry.id,
        entry.description ?? entry.desc ?? entry.name ?? entry.title ?? entry.detail,
        itemUom(entry),
        label
      );
    });
  } else if (src && typeof src === 'object') {
    Object.keys(src).forEach((key) => {
      const value = src[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        addItem(out, key, value.description ?? value.desc ?? value.name ?? value.title ?? value.detail, itemUom(value), 'Item ' + key);
      } else {
        addItem(out, key, value, '', 'Item ' + key);
      }
    });
  } else {
    fail('Item list must be a JSON object or array.');
  }
  if (!Object.keys(out).length) fail('The item list is empty.');
  return out;
}

let items = null;
let source = '';

let raw = String(process.env.PALLETTRACK_ITEMS || '').trim();
if (!raw && fs.existsSync(ENV_FILE)) {
  raw = String(parseEnv(fs.readFileSync(ENV_FILE, 'utf8')).PALLETTRACK_ITEMS || '').trim();
}
if (raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail('PALLETTRACK_ITEMS is not valid JSON: ' + error.message);
  }
  items = collect(parsed);
  source = 'PALLETTRACK_ITEMS in .env (or the environment)';
} else if (fs.existsSync(CSV_FILE)) {
  const rows = parseCsv(fs.readFileSync(CSV_FILE, 'utf8'));
  if (!rows.length) fail('items.csv is empty.');
  const head = rows[0].map(x => x.trim().toLowerCase());
  const find = names => head.findIndex(h => names.includes(h));
  let ci = find(['item', 'code', 'item code', 'item_code', 'itemcode', 'sku', 'barcode']);
  let di = find(['description', 'desc', 'item description', 'item_description', 'itemdescription', 'name', 'detail']);
  let ui = find(['uom', 'unit', 'units', 'unit of measure', 'unit_of_measure', 'unitofmeasure', 'measure']);
  let start = 1;
  if (ci < 0 || di < 0) {
    ci = 0;
    di = 1;
    ui = rows[0] && rows[0].length > 2 ? 2 : -1;
    start = 0;
  }
  const out = {};
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    const c = String(r[ci] == null ? '' : r[ci]).trim();
    const d = String(r[di] == null ? '' : r[di]).trim();
    const u = ui >= 0 ? String(r[ui] == null ? '' : r[ui]).trim() : '';
    if (!c && !d) continue;
    addItem(out, c, d, u, 'items.csv row ' + (i + 1));
  }
  if (!Object.keys(out).length) fail('No item codes and descriptions found in items.csv.');
  items = out;
  source = 'items.csv';
} else {
  fail('Set PALLETTRACK_ITEMS (JSON map or array) in .env, or create items.csv with code and description columns.');
}

const sorted = Object.keys(items).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const map = {};
sorted.forEach(code => { map[code] = items[code]; });

const output = [
  '// Item master list: item code -> {description, uom}.',
  '// Generated by scripts/generate-items.js from ' + source + '.',
  'window.PALLETTRACK_ITEMS = ' + JSON.stringify(map) + ';',
  ''
].join('\n');

fs.writeFileSync(OUT_FILE, output);
console.log('items.config.js written with ' + sorted.length + ' item(s).');
