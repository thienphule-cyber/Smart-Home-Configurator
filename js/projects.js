/* projects.js – Projects page: list, open, create, edit, duplicate, delete, import/export, packages.
   Projects live in IndexedDB ('projects' store). Packages are shared templates stored under the
   'packages' key of the 'meta' store. Export files are JSON created by the user, not app data files. */
(function () {
  'use strict';
  const SHC = window.SHC, app = SHC.app, { $, h } = SHC;

  const FORMAT_VERSION = 1;
  const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
  const CATEGORIES = ['1-bedroom apartment', '2-bedroom apartment', '1-storey house', '2-storey house', 'Custom commercial building', 'Other'];
  const ui = { projects: [], packages: [] };

  /* ---------- Helpers ---------- */
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const str = (v, d) => (typeof v === 'string' ? v : d);
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const text = (v, d, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const fmtW = (w) => (w >= 1000 ? (w / 1000).toFixed(2) + ' kW' : Math.round(w) + ' W');
  const fmtDate = (ts) => (Number.isFinite(ts) ? new Date(ts).toLocaleString() : '—');
  const byRecent = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);
  const safeName = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'export';

  // Wrap async handlers so a failure shows a message instead of failing silently.
  const guard = (fn) => (...args) => Promise.resolve().then(() => fn(...args)).catch((err) => {
    console.error(err);
    SHC.toast('Something went wrong');
  });
  const btn = (label, fn, cls) => h('button', { class: 'btn btn-sm' + (cls ? ' ' + cls : ''), type: 'button', text: label, onclick: guard(fn) });

  const findProject = (id) => (id === app.project.id ? app.project : ui.projects.find(p => p.id === id));

  const loadPackages = () => SHC.storage.getMeta('packages')
    .then(v => (Array.isArray(v) ? v.filter(x => x && x.id && x.data && x.data.building) : []))
    .then(list => list.map(x => { SHC.migrateProject(x.data); return x; }));
  const savePackages = (list) => SHC.storage.setMeta('packages', list);

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function download(filename, obj) {
    downloadBlob(filename, new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  }

  /* ---------- Summary ---------- */
  const groupOf = (p, kind) => {
    const k = p.customKinds.find(x => x.id === kind);
    if (k) return k.group;
    return SHC.catalog[kind] ? SHC.catalog[kind].group : 'device';
  };
  const itemWatts = (p, it) => (Number.isFinite(it.loadW) ? it.loadW : SHC.getKindConfig(p, it.kind).loadW);

  // Works for any project-shaped object, including a package's data.
  // Counts and loads are multiplied by the number of units that use each floor plan.
  function summarize(p) {
    const s = {
      floors: p.building.floors.length, zones: 0, appliances: 0, devices: 0, watts: 0, noCircuit: 0,
      circuits: p.circuits.length, connections: p.solution.connections.length, automations: p.solution.automations.length, perFloor: []
    };
    p.building.floors.forEach(f => {
      const m = SHC.floorQty(p, f);
      const row = { name: f.name, zones: f.zones.length, appliances: 0, devices: 0, watts: 0, qty: m };
      f.items.forEach(it => {
        const cfg = SHC.getKindConfig(p, it.kind);
        if (groupOf(p, it.kind) === 'appliance') row.appliances++; else row.devices++;
        row.watts += itemWatts(p, it);
        if (!it.circuit && (cfg.electrical.L || cfg.electrical.N)) s.noCircuit += m;
      });
      s.zones += row.zones;
      s.appliances += row.appliances * m; s.devices += row.devices * m; s.watts += row.watts * m;
      s.perFloor.push(row);
    });
    return s;
  }

  // Overload checks use one unit's load (watts, amps). units and totalWatts show how often the circuit is repeated.
  function circuitRows(p) {
    return p.circuits.map(c => {
      let watts = 0, count = 0, shared = 0, units = 0, totalWatts = 0;
      p.building.floors.forEach(f => {
        const m = SHC.floorQty(p, f);
        let used = false;
        f.items.forEach(it => {
          if (it.circuit === c.name) { count++; watts += itemWatts(p, it); totalWatts += itemWatts(p, it) * m; used = true; }
          else if (Array.isArray(it.extraCircuits) && it.extraCircuits.includes(c.name)) shared++;
        });
        if (used) units += m;
      });
      const volt = c.voltage > 0 ? c.voltage : 230, prot = c.protection || {};
      const rating = prot.type && prot.type !== 'None' ? prot.rating : 0;
      return { name: c.name, count, shared, countText: count + (shared ? ` (+${shared} shared)` : ''), watts, amps: watts / volt, rating, units, totalWatts };
    });
  }

// Items with a specific product code come from company stock (the provider).
// Items without a code have to be bought from an outside supplier.
const PROVIDER = 'Ivory Egg';
const STOCK_LABEL = 'From company stock (' + PROVIDER + ')';
const BUY_LABEL = 'To buy externally';
const providerOf = (cfg) => (cfg.code ? PROVIDER : '');

// Set to false if the CSV is opened in tools other than Excel (Google Sheets shows the "sep=," line as a row).
const EXCEL_SEP_HINT = true;

  /* ---------- BOM (CSV) and printable report (PDF via browser print) ---------- */
  const typeName = (p, kind) => {
    const ck = p.customKinds.find(k => k.id === kind);
    return ck ? ck.label : (SHC.catalog[kind] ? SHC.catalog[kind].label : kind);
  };

  // Quote a value only when needed (comma, quote or line break).
  const csvQuote = (s) => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

  // Generic cell. Numbers are written as-is (so negative numbers stay numbers).
  // Text that could run as a formula gets a leading ' (= + @ tab CR, or "-" followed by a letter).
  const csvCell = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    let s = v == null ? '' : String(v);
    if (/^([=+@\t\r]|-[^\d.\s])/.test(s)) s = "'" + s;
    return csvQuote(s);
  };

  // Text that Excel would convert: leading zeros (0012), date-like (1-3, 3/4), 12+ digit numbers, 1E5, TRUE/FALSE.
  const RISKY_TEXT = /^(0\d+|\d+[-\/.]\d+([-\/.]\d+)?|\d{12,}|[+-]?\d+(\.\d+)?e[+-]?\d+|true|false)$/i;

  // Cell for ID / code / name columns: risky values are written as ="value" so Excel keeps them as text.
  const csvTextCell = (v) => {
    const s = v == null ? '' : String(v).trim();
    if (s && RISKY_TEXT.test(s)) return csvQuote('="' + s.replace(/"/g, '""') + '"');
    return csvCell(s);
  };

  // Build and download one CSV. textCols = indexes of columns written with csvTextCell.
  function exportCsv(filename, head, rows, textCols) {
    const lines = [head.map(csvCell).join(',')].concat(rows.map(r =>
      r.map((v, i) => (textCols.includes(i) ? csvTextCell(v) : csvCell(v))).join(',')));
    // UTF-8 BOM so Excel reads Vietnamese text correctly; "sep=," so Excel splits columns in any regional setting.
    const body = (EXCEL_SEP_HINT ? 'sep=,\r\n' : '') + lines.join('\r\n');
    downloadBlob(filename, new Blob(['\uFEFF' + body], { type: 'text/csv;charset=utf-8' }));
  }

  const floorQty = (p, f) => SHC.floorQty(p, f);

    // Every place a floor plan is built: one entry per unit that uses it (one empty entry when no unit uses it).
  const placements = (p, f) => {
    const list = [];
    p.building.levels.forEach(l => l.units.forEach(u => { if (u.floorId === f.id) list.push({ level: l.name, unit: u.name }); }));
    return list.length ? list : [{ level: '', unit: '' }];
  };
  // Item ID that is unique across units, e.g. "Studio 1-LDM-001".
  const fullId = (pl, tag) => (pl.unit ? pl.unit + '-' + tag : tag);

  // Bill of materials: items grouped by type + brand + code (per-item overrides included).
  function bomRows(p) {
    const map = new Map();
    p.building.floors.forEach(f => f.items.forEach(it => {
      const cfg = SHC.getItemConfig(p, it);
      const key = [it.kind, cfg.brand, cfg.code].join('|');
      let r = map.get(key);
      if (!r) {
        r = {
  group: groupOf(p, it.kind), category: cfg.category, sub: cfg.sub,
  type: typeName(p, it.kind), brand: cfg.brand, code: cfg.code,
  provider: providerOf(cfg), qty: 0, watts: 0
};
        map.set(key, r);
      }
      const m = floorQty(p, f);
      r.qty += m;
      r.watts += itemWatts(p, it) * m;
    }));
    // Items to buy externally (no provider) come first, then company stock.
    const key = (r) => [r.provider ? '1' : '0', r.type, r.brand, r.code, r.group, r.category, r.sub].join('|');
    return Array.from(map.values()).sort((a, b) => key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: 'base' }));
  }

  // Purchase list: one row per type + brand + code. "Source" tells what to buy and what comes from stock.
  function exportBom() {
    const p = app.project, rows = bomRows(p);
    if (!rows.length) return SHC.toast('No items to export');
    const head = ['No.', 'Source', 'Provider', 'Type', 'Brand', 'Code', 'Quantity', 'Unit', 'Group', 'Category', 'Subcategory', 'Total load (W)'];
    const data = rows.map((r, i) => [
      i + 1, r.provider ? STOCK_LABEL : BUY_LABEL, r.provider, r.type, r.brand, r.code,
      r.qty, 'pcs', r.group, r.category, r.sub, Math.round(r.watts)
    ]);
    exportCsv(`${safeName(p.name)}.bom.csv`, head, data, [3, 4, 5]);   // Type, Brand, Code as text
    SHC.toast('BOM exported');
  }

  // One CSV row per item per unit, identified by a unit-specific ID.
  function exportItems() {
    const p = app.project, rows = [];
    p.building.floors.forEach(f => f.items.forEach(it => {
      const cfg = SHC.getItemConfig(p, it), z = f.zones.find(o => o.id === it.zoneId);
      placements(p, f).forEach(pl => rows.push([
        fullId(pl, it.tag), it.label, groupOf(p, it.kind), cfg.category, cfg.sub, typeName(p, it.kind), cfg.brand, cfg.code, providerOf(cfg),
        pl.level, pl.unit, f.name, z ? z.name : '', it.circuit || '', Math.round(itemWatts(p, it))
      ]));
    }));
    if (!rows.length) return SHC.toast('No items to export');
    const head = ['ID', 'Label', 'Group', 'Category', 'Subcategory', 'Type', 'Brand', 'Code', 'Provider', 'Level', 'Unit', 'Floor plan', 'Zone', 'Circuit', 'Load (W)'];
    // Text columns: ID, Label, Brand, Code, Level, Unit, Floor plan, Zone, Circuit.
    exportCsv(`${safeName(p.name)}.items.csv`, head, rows, [0, 1, 6, 7, 9, 10, 11, 12, 13]);
    SHC.toast('Items exported');
  }

    // "Levels and units" table for the report. Empty when there are no units.
  function levelNodes(p) {
    const rows = [];
    p.building.levels.forEach(l => l.units.forEach(u => {
      const f = p.building.floors.find(x => x.id === u.floorId);
      const w = f ? f.items.reduce((a, it) => a + itemWatts(p, it), 0) : 0;
      rows.push({ cells: [l.name, u.name, f ? f.name : '—', f ? f.items.length : 0, fmtW(w)] });
    }));
    return rows.length ? [h('h2', { text: 'Levels and units' }), table(['Level', 'Unit', 'Floor plan', 'Items', 'Load'], rows)] : [];
  }

  // Builds a hidden report, opens the print dialog (choose "Save as PDF"), then removes it.
  // Structure: summary, purchase list (buy first, then company stock), technical appendix.
  function printReport() {
    const p = app.project, st = summarize(p), circuits = circuitRows(p), bom = bomRows(p);
    const stat = (t, v) => h('div', {}, [h('dt', { text: t }), h('dd', { text: String(v) })]);

    // Purchase list: short columns only, with a subtotal and a running number across both groups.
    const groups = [
      { title: BUY_LABEL, list: bom.filter(r => !r.provider), hint: 'No product code: order these from an outside supplier.' },
      { title: STOCK_LABEL, list: bom.filter(r => r.provider), hint: 'Has a product code: take these from company stock.' }
    ];
    let no = 0;
    const purchaseNodes = [];
    groups.forEach(g => {
      purchaseNodes.push(h('h3', { text: g.title }), h('p', { class: 'hint', text: g.hint }));
      if (!g.list.length) { purchaseNodes.push(h('p', { text: 'None.' })); return; }
      const rows = g.list.map(r => ({ cells: [++no, r.type, r.brand || '—', r.code || '—', r.qty, 'pcs'] }));
      rows.push({ cls: 'is-total', cells: ['', 'Subtotal', '', '', g.list.reduce((a, r) => a + r.qty, 0), 'pcs'] });
      purchaseNodes.push(table(['No.', 'Type', 'Brand', 'Code', 'Qty', 'Unit'], rows));
    });

    // Technical appendix tables.
    const techRows = bom.map(r => ({ cells: [r.type, r.code || '—', r.qty, r.group, r.category, r.sub, fmtW(r.watts)] }));
    const items = [];
    p.building.floors.forEach(f => f.items.forEach(it => {
      const z = f.zones.find(o => o.id === it.zoneId);
      const cfg = SHC.getItemConfig(p, it);
      placements(p, f).forEach(pl => items.push({ cells: [
        fullId(pl, it.tag) || '—', pl.level || '—', pl.unit || '—', f.name, it.label, typeName(p, it.kind),
        cfg.code || '—', z ? z.name : '—', it.circuit || '—', fmtW(itemWatts(p, it))
      ] }));
    }));

    const old = document.getElementById('print-report');
    if (old) old.remove();

    const box = h('div', { id: 'print-report' }, [
      h('h1', { text: p.name }),
      p.description ? h('p', { text: p.description }) : null,
      h('p', { class: 'hint', text: `Building: ${p.building.name} · Generated ${fmtDate(Date.now())}` }),
      h('dl', { class: 'totals' }, [
        stat('Floorplans', st.floors), stat('Zones', st.zones), stat('Appliances', st.appliances), stat('Devices', st.devices),
        stat('Circuits', st.circuits), stat('Connections', st.connections), stat('Automations', st.automations),
        stat('Connected load', fmtW(st.watts))
      ]),
      ...levelNodes(p),
      h('h2', { text: 'Purchase list' }),
      p.building.levels.some(l => l.units.length) ? h('p', { class: 'hint', text: 'Quantities are multiplied by the number of units that use each floor plan.' }) : null,
      ...(bom.length ? purchaseNodes : [h('p', { text: 'No items.' })]),
      h('h2', { class: 'page-break', text: 'Technical appendix' }),
      h('h3', { text: 'Bill of materials (technical details)' }),
      techRows.length ? table(['Type', 'Code', 'Qty', 'Group', 'Category', 'Subcategory', 'Load'], techRows) : h('p', { text: 'No items.' }),
      h('h3', { text: 'Floorplans' }),
      floorTable(st),
      h('h3', { text: 'Circuit schedule' }),
      circuits.length ? circuitTable(circuits) : h('p', { text: 'No circuits defined.' }),
      h('h3', { text: 'Item schedule' }),
      items.length ? table(['ID', 'Level', 'Unit', 'Floor plan', 'Label', 'Type', 'Code', 'Zone', 'Circuit', 'Load'], items) : h('p', { text: 'No items.' }),
      h('p', { class: 'hint', text: 'Indicative only (single-phase, unity power factor). Cable ratings, diversity and compliance with AS/NZS 3000 must be verified by a licensed electrician.' })
    ]);

    document.body.append(box);
    document.body.classList.add('is-printing-report');
    window.addEventListener('afterprint', () => {
      box.remove();
      document.body.classList.remove('is-printing-report');
    }, { once: true });
    window.print();
  }

  /* ---------- Dialog ---------- */
  // Opens a modal form. Resolves with { key: value } on submit, or null when cancelled.
  function openForm(title, fields, submitText) {
    return new Promise((resolve) => {
      const controls = {};
      const titleId = SHC.uid('dlg');
      let result = null;

      const rows = fields.map(f => {
        let ctl;
        if (f.type === 'textarea') {
          ctl = h('textarea', { class: 'input', rows: 3, maxlength: f.maxLength, text: f.value || '' });
        } else if (f.type === 'select') {
          ctl = h('select', { class: 'input' }, f.options.map(o => h('option', { value: o.value, selected: o.value === f.value, text: o.label })));
        } else if (f.type === 'checkbox') {
          ctl = h('input', { type: 'checkbox', checked: !!f.value });
        } else {
          ctl = h('input', { class: 'input', type: 'text', value: f.value || '', maxlength: f.maxLength || 80, required: !!f.required });
        }
        controls[f.key] = ctl;
        return f.type === 'checkbox'
          ? h('label', { class: 'check' }, [ctl, h('span', { text: f.label })])
          : h('label', { class: 'field' }, [h('span', { class: 'field-label', text: f.label }), ctl]);
      });

      // Toasts would sit behind a modal dialog, so errors are shown inside it.
      const error = h('p', { class: 'hint field-error', role: 'alert' });
      const form = h('form', { class: 'form-stack' }, rows.concat([
        error,
        h('div', { class: 'row-actions' }, [
          h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => dlg.close('cancel') }),
          h('button', { class: 'btn btn-primary', type: 'submit', text: submitText })
        ])
      ]));
      const dlg = h('dialog', { class: 'dialog', 'aria-labelledby': titleId }, [
        h('h2', { class: 'section-title', id: titleId, text: title }), form
      ]);

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const out = {};
        for (const f of fields) {
          const c = controls[f.key];
          const v = f.type === 'checkbox' ? c.checked : c.value;
          if (f.required && !String(v).trim()) { error.textContent = f.label + ' is required.'; c.focus(); return; }
          out[f.key] = typeof v === 'string' ? v.trim() : v;
        }
        result = out;
        dlg.close('ok');
      });
      dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ok' ? result : null); });

      document.body.append(dlg);
      dlg.showModal();
    });
  }

  /* ---------- Import validation ---------- */
  const hasBuilding = (o) => !!o && typeof o === 'object' && !!o.building && Array.isArray(o.building.floors) && o.building.floors.length > 0;

  // Cleans an imported project (or package data) in place. Call app.normalize() first.
  // Returns false when nothing usable remains. Unknown or malformed pieces are dropped.
  function sanitize(p) {
    const builtin = Object.keys(SHC.catalog).filter(SHC.isBuiltinKind);

    p.customKinds = p.customKinds
      .filter(k => typeof k.id === 'string' && /^knd_[a-z0-9]+$/i.test(k.id) && typeof k.label === 'string' && k.label.trim() &&
        (k.group === 'appliance' || k.group === 'device'))
      .map(k => ({ id: k.id, group: k.group, label: k.label.trim().slice(0, 60) }));
    const known = new Set(builtin.concat(p.customKinds.map(k => k.id)));

    p.building.name = text(p.building.name, 'My Building', 80);
    const floors = p.building.floors;
    floors.forEach(f => {
      f.id = str(f.id, '') || SHC.uid('flr');
      f.name = text(f.name, 'Floor', 80);
      f.w = Math.min(10000, Math.max(100, num(f.w, 1200)));
      f.h = Math.min(10000, Math.max(100, num(f.h, 800)));
      f.symbolScale = Math.min(3, Math.max(0.25, num(f.symbolScale, 1)));
f.showLabels = f.showLabels !== false;
      // Only embedded raster images are accepted: no external URLs.
      f.image = /^data:image\/(png|jpe?g|webp);base64,/i.test(f.image || '') ? f.image : null;
      f.zones = f.zones.map(z => ({
        id: str(z.id, '') || SHC.uid('zon'), name: text(z.name, 'Zone', 80),
        type: ['room', 'area', 'custom'].includes(z.type) ? z.type : 'room',
        pts: (Array.isArray(z.pts) ? z.pts : []).slice(0, 200)
          .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
          .map(p => [p[0], p[1]])
      })).filter(z => z.pts.length >= 3);
      f.items = f.items.filter(it => typeof it.kind === 'string' && known.has(it.kind)).map(it => {
        const o = {
          id: str(it.id, '') || SHC.uid('itm'), tag: str(it.tag, '').trim().slice(0, 40),
          kind: it.kind, label: text(it.label, 'Item', 80),
          x: num(it.x, 0), y: num(it.y, 0), rot: num(it.rot, 0), circuit: str(it.circuit, ''), zoneId: str(it.zoneId, '') || null
        };
        if (Number.isFinite(it.loadW) && it.loadW >= 0) o.loadW = it.loadW;
        if (typeof it.platform === 'string' && it.platform.trim()) o.platform = it.platform.trim().slice(0, 60);
        if (Array.isArray(it.extraCircuits)) {
          const ex = it.extraCircuits.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 60))
            .filter((x, i, a) => a.indexOf(x) === i && x !== o.circuit).slice(0, 20);
          if (ex.length) o.extraCircuits = ex;
        }
        if (typeof it.brand === 'string' && it.brand.trim()) o.brand = it.brand.trim().slice(0, 60);
        if (typeof it.code === 'string' && it.code.trim()) o.code = it.code.trim().slice(0, 60);
        if (it.control && typeof it.control === 'object') {
          const c = {};
          ['inputs', 'outputs'].forEach(w => { if (Number.isInteger(it.control[w]) && it.control[w] >= 0 && it.control[w] <= 64) c[w] = it.control[w]; });
          if (Object.keys(c).length) o.control = c;
        }
        if (Array.isArray(it.comms)) {
          o.comms = it.comms.filter(x => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
        }
        return o;
      });
      SHC.assignZones(f);
    });

    const fids = new Set(floors.map(f => f.id));
    p.building.levels = (Array.isArray(p.building.levels) ? p.building.levels : [])
      .filter(l => l && typeof l === 'object')
      .map(l => ({
        id: str(l.id, '') || SHC.uid('lvl'), name: text(l.name, 'Level', 80),
        units: (Array.isArray(l.units) ? l.units : []).slice(0, 500)
          .filter(u => u && fids.has(u.floorId))
          .map(u => ({ id: str(u.id, '') || SHC.uid('unt'), name: text(u.name, 'Unit', 80), floorId: u.floorId }))
      }));

    p.circuits = p.circuits.filter(c => typeof c.name === 'string' && c.name.trim()).map(c => {
      c.id = str(c.id, '') || SHC.uid('cir');
      ['conductors', 'protection', 'cable'].forEach(k => { if (c[k] && (typeof c[k] !== 'object' || Array.isArray(c[k]))) delete c[k]; });
      return c;   // remaining fields are normalised by configuration.js when the page loads
    });

    const kc = {};
    Object.keys(p.kindConfig).forEach(k => {
      const o = p.kindConfig[k];
      if (!known.has(k) || !o || typeof o !== 'object') return;
      const c = {};
      if (Number.isFinite(o.loadW) && o.loadW >= 0) c.loadW = o.loadW;
      if (o.electrical && typeof o.electrical === 'object') {
        c.electrical = {};
        ['L', 'N', 'PE'].forEach(w => { if (typeof o.electrical[w] === 'boolean') c.electrical[w] = o.electrical[w]; });
      }
      if (o.control && typeof o.control === 'object') {
        c.control = {};
        ['inputs', 'outputs'].forEach(w => { if (Number.isInteger(o.control[w]) && o.control[w] >= 0 && o.control[w] <= 64) c.control[w] = o.control[w]; });
      }
      if (Array.isArray(o.comms)) c.comms = o.comms.filter(x => typeof x === 'string').slice(0, 20);
      if (typeof o.category === 'string' && o.category.trim()) c.category = o.category.trim().slice(0, 60);
      if (typeof o.sub === 'string' && o.sub.trim()) c.sub = o.sub.trim().slice(0, 60);
      if (typeof o.symbol === 'string') { const sym = SHC.sanitizeSymbol(o.symbol); if (sym) c.symbol = sym; }
      if (typeof o.brand === 'string' && o.brand.trim()) c.brand = o.brand.trim().slice(0, 60);
      if (typeof o.code === 'string' && o.code.trim()) c.code = o.code.trim().slice(0, 60);
      ['triggers', 'actions', 'provides'].forEach(w => {
        if (Array.isArray(o[w])) {
          c[w] = o[w].filter(x => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
        }
      });
      if (typeof o.needs === 'string') c.needs = o.needs.trim().slice(0, 40);
      kc[k] = c;
    });
    p.kindConfig = kc;

    // Solution: keep only references to items that exist.
    const items = new Map();
    floors.forEach(f => f.items.forEach(it => { it.links = []; items.set(it.id, it); }));
    const port = (v) => (Number.isInteger(v) && v >= 1 && v <= 64 ? v : undefined);
    p.solution.connections = p.solution.connections
      .filter(c => ['load', 'signal', 'comm'].includes(c.type) && items.has(c.from) && items.has(c.to))
      .map(c => {
        const o = { id: str(c.id, '') || SHC.uid('con'), type: c.type, from: c.from, to: c.to };
        if (c.type !== 'comm') o.fromPort = port(c.fromPort);
        if (c.type === 'signal') o.toPort = port(c.toPort);
        if (c.type === 'comm') o.protocol = str(c.protocol, '').slice(0, 40);
        return o;
      });
    p.solution.automations = p.solution.automations
      .filter(r => items.has(r.sourceId) && items.has(r.targetId))
      .map(r => ({
        id: str(r.id, '') || SHC.uid('aut'), name: text(r.name, '', 120), enabled: r.enabled !== false,
        sourceId: r.sourceId, event: str(r.event, ''), targetId: r.targetId, action: str(r.action, ''),
        delay: Math.max(0, num(r.delay, 0))
      }));
    // item.links mirrors connections (read by the Electrical View).
    p.solution.connections.forEach(c => { const a = items.get(c.from); if (!a.links.includes(c.to)) a.links.push(c.to); });
    return true;
  }

  /* ---------- Project actions ---------- */
  function emptyProject(name, description) {
    const p = app.createProject(name);
    p.description = description;
    return p;
  }

  function projectFromPackage(pkg, name, description) {
    const d = clone(pkg.data), p = app.createProject(name);
    p.description = description;
    p.building = d.building;
    p.building.name = name;
    p.circuits = d.circuits;
    p.customKinds = d.customKinds;
    p.kindConfig = d.kindConfig;
    p.solution = d.solution;
    return app.normalize(p);
  }

  // Saves the current project, stores p, makes it current and switches the page to it.
  async function addAndOpen(p) {
    if (!(await app.saveNow())) { SHC.toast('Could not save the current project, so nothing was changed'); return false; }
    try {
      await SHC.storage.saveProject(p);
      await SHC.storage.setMeta('currentProjectId', p.id);
    } catch (e) {
      console.error(e);
      SHC.toast('Storage error: the project was not created');
      return false;
    }
    app.useProject(p);
    await refresh();
    return true;
  }

  async function newProject(presetPackageId = '') {
    const fields = [
      { key: 'name', label: 'Project name', value: 'New project', required: true, maxLength: 80 },
      { key: 'description', label: 'Description', type: 'textarea', maxLength: 300 }
    ];
    if (ui.packages.length) {
      fields.push({
        key: 'pkg', label: 'Start from', type: 'select', value: presetPackageId,
        options: [{ value: '', label: 'Empty project' }].concat(ui.packages.map(p => ({ value: p.id, label: 'Package: ' + p.name })))
      });
    }
    const v = await openForm('New project', fields, 'Create');
    if (!v) return;
    const pkg = ui.packages.find(x => x.id === v.pkg);
    const p = pkg ? projectFromPackage(pkg, v.name, v.description) : emptyProject(v.name, v.description);
    if (await addAndOpen(p)) location.href = 'building.html';
  }

  async function openProject(id) {
    if (id === app.project.id) return;
    if (!(await app.saveNow())) return SHC.toast('Could not save the current project, so nothing was changed');
    const p = await SHC.storage.getProject(id);
    if (!p) { SHC.toast('Project not found'); return refresh(); }
    await SHC.storage.setMeta('currentProjectId', id);
    app.useProject(p);
    location.href = 'building.html';
  }

  async function editProject(id) {
    const p = findProject(id);
    if (!p) return;
    const v = await openForm('Project details', [
      { key: 'name', label: 'Project name', value: p.name, required: true, maxLength: 80 },
      { key: 'description', label: 'Description', type: 'textarea', value: p.description, maxLength: 300 }
    ], 'Save');
    if (!v) return;
    if (p.building.name === p.name) p.building.name = v.name;   // keep building name in sync unless customised
    p.name = v.name;
    p.description = v.description;
    if (p.id === app.project.id) {
      app.changed();
      if (!(await app.saveNow())) SHC.toast('Could not save the project');
    } else {
      p.updatedAt = Date.now();
      await SHC.storage.saveProject(p);
    }
    await refresh();
  }

  async function saveCurrent() {
    const ok = await app.saveNow();
    SHC.toast(ok ? 'Project saved' : 'Could not save the project');
    await refresh();
  }

  async function duplicateProject(id) {
    const src = findProject(id);
    if (!src) return;
    const copy = clone(src);
    copy.id = SHC.uid('prj');
    copy.name = (src.name + ' (copy)').slice(0, 80);
    copy.createdAt = copy.updatedAt = Date.now();
    await SHC.storage.saveProject(copy);
    SHC.toast(`Created "${copy.name}"`);
    await refresh();
  }

  async function deleteProject(id) {
    const p = findProject(id);
    if (!p) return;
    if (!window.confirm(`Delete "${p.name}"? This cannot be undone. Export it first if you may need it again.`)) return;

    if (id === app.project.id) {
      // Switch to another project first so a pending autosave cannot bring the deleted one back.
      const others = ui.projects.filter(x => x.id !== id).sort(byRecent);
      const next = others[0] || emptyProject('My Project', '');
      if (!others.length) await SHC.storage.saveProject(next);
      await SHC.storage.setMeta('currentProjectId', next.id);
      app.useProject(next);
    }
    await SHC.storage.deleteProject(id);
    SHC.toast('Project deleted');
    await refresh();
  }

  function exportProject(id) {
    const p = findProject(id);
    if (!p) return;
    download(`${safeName(p.name)}.shc-project.json`, { format: 'shc-project', version: FORMAT_VERSION, exportedAt: new Date().toISOString(), project: p });
    SHC.toast('Project exported');
  }

  /* ---------- Package actions ---------- */
  async function createPackage() {
    const p = app.project, hasImages = p.building.floors.some(f => f.image);
    const v = await openForm('Create package', [
      { key: 'name', label: 'Package name', value: p.name, required: true, maxLength: 80 },
      { key: 'category', label: 'Category', type: 'select', value: 'Other', options: CATEGORIES.map(c => ({ value: c, label: c })) },
      { key: 'description', label: 'Description', type: 'textarea', maxLength: 300 },
      hasImages ? { key: 'images', label: 'Include floorplan images (makes the package larger)', type: 'checkbox', value: true } : null
    ].filter(Boolean), 'Create package');
    if (!v) return;

    const data = clone({ building: p.building, circuits: p.circuits, customKinds: p.customKinds, kindConfig: p.kindConfig, solution: p.solution });
    if (hasImages && !v.images) data.building.floors.forEach(f => { f.image = null; });
    const pkg = { id: SHC.uid('pkg'), name: v.name, category: v.category, description: v.description, createdAt: Date.now(), data };
    const next = ui.packages.concat(pkg);
    try { await savePackages(next); } catch (e) { console.error(e); return SHC.toast('Could not save the package (storage full?)'); }
    ui.packages = next;
    SHC.toast(`Package "${pkg.name}" created`);
    render();
  }

  async function editPackage(id) {
    const pkg = ui.packages.find(x => x.id === id);
    if (!pkg) return;
    const cats = CATEGORIES.includes(pkg.category) ? CATEGORIES : CATEGORIES.concat(pkg.category);
    const v = await openForm('Package details', [
      { key: 'name', label: 'Package name', value: pkg.name, required: true, maxLength: 80 },
      { key: 'category', label: 'Category', type: 'select', value: pkg.category, options: cats.map(c => ({ value: c, label: c })) },
      { key: 'description', label: 'Description', type: 'textarea', value: pkg.description, maxLength: 300 }
    ], 'Save');
    if (!v) return;
    const next = ui.packages.map(x => (x.id === id ? Object.assign({}, x, { name: v.name, category: v.category, description: v.description }) : x));
    await savePackages(next);
    ui.packages = next;
    render();
  }

  async function deletePackage(id) {
    const pkg = ui.packages.find(x => x.id === id);
    if (!pkg || !window.confirm(`Delete package "${pkg.name}"? Projects created from it are not affected.`)) return;
    const next = ui.packages.filter(x => x.id !== id);
    await savePackages(next);
    ui.packages = next;
    render();
  }

  function exportPackage(id) {
    const pkg = ui.packages.find(x => x.id === id);
    if (!pkg) return;
    download(`${safeName(pkg.name)}.shc-package.json`, { format: 'shc-package', version: FORMAT_VERSION, exportedAt: new Date().toISOString(), package: pkg });
    SHC.toast('Package exported');
  }

  /* ---------- Add packages to the current project ---------- */

  // Short prefix from a package name, e.g. "1-bedroom apartment" -> "1BA", "2-bedroom" -> "2B", "Studio" -> "STUD".
  const pkgPrefix = (name) => {
    const w = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
    const s = w.length > 1 ? w.map(x => (/^\d+$/.test(x) ? x : x[0])).join('') : (w[0] || 'PKG').slice(0, 4);
    return s.toUpperCase();
  };

  // Merge the floor plans of one package into project p. Levels and units are NOT imported.
  // Every id is regenerated so the same package (or packages made from the same project) never collide.
  // Returns { floors, conflicts }.
  function mergePackage(p, pkg) {
    const d = clone(pkg.data), pre = pkgPrefix(pkg.name);

    // Custom types: add the ones the project does not have yet.
    const haveKinds = new Set(p.customKinds.map(k => k.id));
    d.customKinds.forEach(k => { if (!haveKinds.has(k.id)) { p.customKinds.push(k); haveKinds.add(k.id); } });

    // Type settings: the current project wins. A package setting is only adopted for types not used yet.
    const used = new Set();
    p.building.floors.forEach(f => f.items.forEach(it => used.add(it.kind)));
    let conflicts = 0;
    Object.keys(d.kindConfig).forEach(k => {
      const mine = p.kindConfig[k];
      if (!mine && !used.has(k)) p.kindConfig[k] = d.kindConfig[k];
      else if (JSON.stringify(mine || {}) !== JSON.stringify(d.kindConfig[k])) conflicts++;
    });
    SHC.registerCustomKinds(p);

    // Circuits are linked by name, so give them a package prefix (C1 -> 2B-C1) and keep names unique.
    const taken = new Set(p.circuits.map(c => c.name.toLowerCase()));
    const cmap = {};
    d.circuits.forEach(c => {
      let name = `${pre}-${c.name}`, n = 2;
      while (taken.has(name.toLowerCase())) name = `${pre}-${c.name}-${n++}`;
      taken.add(name.toLowerCase());
      cmap[c.name] = name;
      c.name = name;
      c.id = SHC.uid('cir');
      p.circuits.push(c);
    });

    // Floor plans, zones and items with new ids.
    const imap = {}, floorNames = new Set(p.building.floors.map(f => f.name.toLowerCase()));
    const single = d.building.floors.length === 1;
    d.building.floors.forEach(f => {
      f.id = SHC.uid('flr');
      let name = single ? pkg.name : `${pkg.name} · ${f.name}`, n = 2;
      const base = name;
      while (floorNames.has(name.toLowerCase())) name = `${base} (${n++})`;
      floorNames.add(name.toLowerCase());
      f.name = name;

      const zmap = {};
      f.zones.forEach(z => { const old = z.id; z.id = SHC.uid('zon'); zmap[old] = z.id; });
      f.items.forEach(it => {
        const old = it.id;
        it.id = SHC.uid('itm');
        imap[old] = it.id;
        it.tag = '';   // assigned below, once the floor is in the project
        it.zoneId = it.zoneId ? (zmap[it.zoneId] || null) : null;
        it.circuit = cmap[it.circuit] || it.circuit;
        if (Array.isArray(it.extraCircuits)) it.extraCircuits = it.extraCircuits.map(c => cmap[c] || c);
      });
    });
    // Control links need the full id map, so they are remapped after all items are renamed.
    d.building.floors.forEach(f => f.items.forEach(it => {
      if (Array.isArray(it.links)) it.links = it.links.map(id => imap[id]).filter(Boolean);
    }));
    p.building.floors.push(...d.building.floors);
    d.building.floors.forEach(f => f.items.forEach(it => { it.tag = SHC.nextTag(p, it.kind); }));

    // Connections and automations between the imported items.
    d.solution.connections.filter(c => imap[c.from] && imap[c.to]).forEach(c => {
      p.solution.connections.push(Object.assign({}, c, { id: SHC.uid('con'), from: imap[c.from], to: imap[c.to] }));
    });
    d.solution.automations.filter(r => imap[r.sourceId] && imap[r.targetId]).forEach(r => {
      p.solution.automations.push(Object.assign({}, r, { id: SHC.uid('aut'), sourceId: imap[r.sourceId], targetId: imap[r.targetId] }));
    });

    return { floors: d.building.floors.length, conflicts };
  }

  // Dialog: tick one or more packages and add their floor plans to the current project.
  async function addPackagesToProject(presetId) {
    if (!ui.packages.length) return SHC.toast('No packages yet');
    const fields = ui.packages.map(pkg => ({
      key: pkg.id, type: 'checkbox', value: pkg.id === presetId,
      label: `${pkg.name} (${plural(summarize(pkg.data).floors, 'floor plan')})`
    }));
    const v = await openForm('Add packages to current project', fields, 'Add');
    if (!v) return;
    const chosen = ui.packages.filter(pkg => v[pkg.id]);
    if (!chosen.length) return SHC.toast('No package selected');

    const p = app.project;
    const dup = chosen.filter(pkg => p.building.floors.some(f => f.name === pkg.name || f.name.startsWith(pkg.name + ' · ')));
    if (dup.length && !window.confirm(`Already added: ${dup.map(x => x.name).join(', ')}. Add again?`)) return;

    let floors = 0, conflicts = 0;
    chosen.forEach(pkg => { const r = mergePackage(p, pkg); floors += r.floors; conflicts += r.conflicts; });
    app.changed();
    if (!(await app.saveNow())) SHC.toast('Could not save the project');
    else SHC.toast(`Added ${plural(floors, 'floor plan')}` + (conflicts ? `. ${plural(conflicts, 'type')} kept the current settings.` : ''));
    await refresh();
  }

  /* ---------- Import ---------- */
  async function importProject(raw) {
    if (!hasBuilding(raw)) return SHC.toast('This file is not a Smart Home Configurator project');
    const p = app.normalize(raw);
    sanitize(p);
    p.id = SHC.uid('prj');   // always a new project: never overwrites an existing one
    p.name = text(p.name, 'Imported project', 80);
    p.description = text(p.description, '', 300);
    p.createdAt = num(p.createdAt, Date.now());
    p.updatedAt = Date.now();
    delete p.packages;
    try { await SHC.storage.saveProject(p); } catch (e) { console.error(e); return SHC.toast('Could not store the project (storage full?)'); }
    SHC.toast(`Imported "${p.name}". Use Open to switch to it.`);
    await refresh();
  }

  async function importPackage(raw) {
    if (!raw || typeof raw !== 'object' || !hasBuilding(raw.data)) return SHC.toast('This file is not a valid package');
    const tmp = app.normalize(Object.assign({}, raw.data));
    sanitize(tmp);
    const pkg = {
      id: SHC.uid('pkg'), name: text(raw.name, 'Imported package', 80), category: text(raw.category, 'Other', 60),
      description: text(raw.description, '', 300), createdAt: num(raw.createdAt, Date.now()),
      data: { building: tmp.building, circuits: tmp.circuits, customKinds: tmp.customKinds, kindConfig: tmp.kindConfig, solution: tmp.solution }
    };
    const next = ui.packages.concat(pkg);
    try { await savePackages(next); } catch (e) { console.error(e); return SHC.toast('Could not store the package (storage full?)'); }
    ui.packages = next;
    SHC.toast(`Imported package "${pkg.name}"`);
    render();
  }

  async function importFile(file) {
    if (file.size > MAX_IMPORT_BYTES) return SHC.toast('File is too large (100 MB max)');
    let data;
    try { data = JSON.parse(await file.text()); } catch (e) { return SHC.toast('That file is not valid JSON'); }
    if (data && Number(data.version) > FORMAT_VERSION) return SHC.toast('This file was created by a newer version of the app');
    if (data && data.format === 'shc-package') return importPackage(data.package);
    return importProject(data && data.format === 'shc-project' ? data.project : data);
  }

  /* ---------- Rendering ---------- */
  const table = (heads, rows) => h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
    h('thead', {}, [h('tr', {}, heads.map(t => h('th', { scope: 'col', text: t })))]),
    h('tbody', {}, rows.map(r => h('tr', { class: r.cls }, r.cells.map(c => h('td', { text: String(c) })))))
  ])]);

    const floorTable = (st) => table(
    ['Floor plan', 'Units', 'Zones', 'Appliances', 'Devices', 'Load (1 unit)', 'Load (total)'],
    st.perFloor.map(r => ({ cells: [r.name, r.qty, r.zones, SHC.fmtMul(r.appliances, r.qty), SHC.fmtMul(r.devices, r.qty), fmtW(r.watts), fmtW(r.watts * r.qty)] }))
  );
  const circuitTable = (circuits) => table(
    ['Circuit', 'Items', 'Load (1 unit)', 'Current', 'Protection', 'Units', 'Total load'],
    circuits.map(c => ({
      cls: c.rating && c.amps > c.rating ? 'is-over' : null,
      cells: [c.name, c.countText, fmtW(c.watts), c.amps.toFixed(1) + ' A', c.rating ? c.rating + ' A' : '—', c.units, fmtW(c.totalWatts)]
    }))
  );

  function renderCurrent() {
    const p = app.project, st = summarize(p), id = p.id;
    const stat = (t, v) => h('div', {}, [h('dt', { text: t }), h('dd', { text: String(v) })]);
    const circuits = circuitRows(p);

    $('#current').replaceChildren(
      h('div', { class: 'current-head' }, [
        h('div', {}, [
          h('h3', { class: 'conn-title', text: p.name }),
          h('p', { class: 'hint', text: p.description || 'No description.' }),
          h('p', { class: 'hint', text: `Building: ${p.building.name} · Created ${fmtDate(p.createdAt)} · Updated ${fmtDate(p.updatedAt)}` })
        ]),
        h('div', { class: 'toolbar-group' }, [
          btn('Edit details', () => editProject(id)),
          btn('Save now', saveCurrent),
          btn('Export', () => exportProject(id)),
          btn('Export BOM (CSV)', exportBom),
          btn('Export items (CSV)', exportItems),
          btn('Report (PDF)', printReport)
        ])
      ]),
      h('dl', { class: 'totals' }, [
        stat('Floorplans', st.floors), stat('Zones', st.zones), stat('Appliances', st.appliances), stat('Devices', st.devices),
        stat('Circuits', st.circuits), stat('Connections', st.connections), stat('Automations', st.automations),
        stat('Connected load', fmtW(st.watts)), stat('Powered items without circuit', st.noCircuit)
      ]),
      h('h3', { class: 'subsection-title', text: 'Floorplans' }),
      floorTable(st),
      h('h3', { class: 'subsection-title', text: 'Circuits' }),
      circuits.length
        ? table(['Circuit', 'Items', 'Load', 'Current', 'Protection'], circuits.map(c => ({
            cls: c.rating && c.amps > c.rating ? 'is-over' : null,
            cells: [c.name, c.countText, fmtW(c.watts), c.amps.toFixed(1) + ' A', c.rating ? c.rating + ' A' : '—']
          })))
        : h('p', { class: 'empty', text: 'No circuits defined.' }),
      h('p', { class: 'hint', text: 'Load figures are indicative (single-phase, unity power factor).' })
    );
  }

  function renderProjects() {
    const list = ui.projects.slice().sort(byRecent);
    $('#project-list').replaceChildren(...list.map(p => {
      const cur = p.id === app.project.id, st = summarize(p), id = p.id;
      return h('article', { class: 'card' + (cur ? ' is-current' : '') }, [
        h('div', { class: 'card-head' }, [
          h('h3', { class: 'card-title', text: p.name }),
          cur ? h('span', { class: 'badge', text: 'Current' }) : null
        ]),
        p.description ? h('p', { class: 'hint', text: p.description }) : null,
        h('p', { class: 'card-meta', text: `${plural(st.floors, 'floor')} · ${plural(st.appliances + st.devices, 'item')} · ${plural(st.circuits, 'circuit')} · Updated ${fmtDate(p.updatedAt)}` }),
        h('div', { class: 'row-actions' }, [
          cur ? null : btn('Open', () => openProject(id), 'btn-primary'),
          btn('Edit', () => editProject(id)),
          btn('Duplicate', () => duplicateProject(id)),
          btn('Export', () => exportProject(id)),
          btn('Delete', () => deleteProject(id))
        ])
      ]);
    }));
  }

  function renderPackages() {
    const box = $('#package-list');
    if (!ui.packages.length) {
      return box.replaceChildren(h('p', { class: 'empty', text: 'No packages yet. Configure a building, then create a package from it, for example a 1-bedroom apartment.' }));
    }
    box.replaceChildren(...ui.packages.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(pkg => {
      const st = summarize(pkg.data), id = pkg.id;
      return h('article', { class: 'card' }, [
        h('div', { class: 'card-head' }, [
          h('h3', { class: 'card-title', text: pkg.name }),
          h('span', { class: 'badge', text: pkg.category || 'Other' })
        ]),
        pkg.description ? h('p', { class: 'hint', text: pkg.description }) : null,
        h('p', { class: 'card-meta', text: `${plural(st.floors, 'floor')} · ${plural(st.zones, 'zone')} · ${plural(st.appliances + st.devices, 'item')} · ${plural(st.circuits, 'circuit')} · Created ${fmtDate(pkg.createdAt)}` }),
        h('div', { class: 'row-actions' }, [
          btn('Use', () => newProject(id), 'btn-primary'),
          btn('Add to project', () => addPackagesToProject(id)),
          btn('Edit', () => editPackage(id)),
          btn('Export', () => exportPackage(id)),
          btn('Delete', () => deletePackage(id))
        ])
      ]);
    }));
  }

  function render() { renderCurrent(); renderProjects(); renderPackages(); }

  async function refresh() {
    try {
      const [list, pkgs] = await Promise.all([SHC.storage.listProjects(), loadPackages()]);
      // The in-memory current project may be newer than the stored copy.
      ui.projects = list.filter(p => p && p.id !== app.project.id).map(p => app.normalize(p)).concat(app.project);
      ui.packages = pkgs;
    } catch (e) {
      console.error(e);
      ui.projects = [app.project];
      ui.packages = [];
      SHC.toast('Storage unavailable: only the current project is shown');
    }
    render();
  }

  function showStorage() {
    const el = $('#storage-info');
    if (!navigator.storage || !navigator.storage.estimate) return;
    navigator.storage.estimate().then(e => {
      if (!Number.isFinite(e.usage)) return;
      const used = (e.usage / 1048576).toFixed(1);
      el.textContent = Number.isFinite(e.quota) ? `Browser storage used: ${used} MB of about ${Math.round(e.quota / 1048576)} MB.` : `Browser storage used: ${used} MB.`;
    }).catch(() => {});
  }

  document.addEventListener('DOMContentLoaded', () => {
    app.init().then(() => {
      const file = $('#import-file');
      $('#btn-new-project').addEventListener('click', guard(() => newProject()));
      $('#btn-new-package').addEventListener('click', guard(() => createPackage()));
      $('#btn-import').addEventListener('click', () => file.click());
      file.addEventListener('change', guard(async (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) await importFile(f);
      }));
      refresh().then(showStorage);
    });
  });
})();