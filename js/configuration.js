/* configuration.js – Configuration page: appliance/device types + instances, and circuits */
(function () {
  'use strict';
  const SHC = window.SHC, app = SHC.app, { $, $$, h } = SHC;

  const TABS = ['appliances', 'circuits', 'devices'];
  const GROUPS = {
    appliance: { tab: 'appliances', title: 'Appliance' },
    device:    { tab: 'devices',    title: 'Device' }
  };
  const WIRES = { L: 'Line (L)', N: 'Neutral (N)', PE: 'Earth (PE)' };
  const COMMS = ['Ethernet', 'DALI', 'Signal', 'KNX', 'Modbus', 'Zigbee', 'Wi-Fi', '0-10V'];
  const PROTECTION = ['MCB', 'RCBO', 'RCD + MCB', 'Fuse', 'None'];
  const RCD_MA = [10, 30, 100, 300];
  const CABLE_SIZES = [1, 1.5, 2.5, 4, 6, 10, 16, 25];
  const BASE_CATS = {
    appliance: ['Lighting', 'HVAC', 'Blinds', 'Security', 'Energy', 'Other'],
    device: ['Actuators', 'Sensors', 'Controllers', 'Other']
  };

  const NEW_SUB = '__new__';
  const CTL_TYPES = ['switching', 'dimming', 'heating', 'climate', 'motor', 'signal', '*'];
  // Reuse the existing spelling of a value (case-insensitive) so "dimming" and "Dimming" never become two entries.
  const canon = (v, list) => { const t = String(v).trim(); return list.find(x => x.toLowerCase() === t.toLowerCase()) || t; };
  const csv = (arr) => arr.join(', ');
  const parseCsv = (v) => v.split(',').map(x => x.trim()).filter(Boolean);

  // UI-only state (not saved with the project)
  const ui = {
    tab: 'appliances', floorId: null, circuitId: null, addKind: {}, open: {}, openItems: {},
    addCat: { appliance: 'Other', device: 'Other' },
    search: { appliance: '', device: '' },
    filter: { appliance: { category: '', sub: '' }, device: { category: '', sub: '' } },
    sort: { appliance: { key: 'type', dir: 1 }, device: { key: 'type', dir: 1 } }
  };

  /* ---------- Data helpers ---------- */
  const floors = () => app.project.building.floors;
  const circuits = () => app.project.circuits;
  const kindsOf = (group) => Object.keys(SHC.catalog).filter(k => SHC.catalog[k].group === group);
  const kindLabel = (k) => (SHC.catalog[k] ? SHC.catalog[k].label : k);

  function allItems() {
    const out = [];
    floors().forEach(f => f.items.forEach(it => out.push({ item: it, floor: f })));
    return out;
  }
  // An item's own override wins over the default load of its kind.
  const loadOf = (it) => (Number.isFinite(it.loadW) ? it.loadW : SHC.getKindConfig(app.project, it.kind).loadW);
  const fmtW = (w) => (w >= 1000 ? (w / 1000).toFixed(2) + ' kW' : Math.round(w) + ' W');

  function normalizeCircuit(c) {
    if (!c.id) c.id = SHC.uid('cir');
    if (!c.name) c.name = c.id;
    if (!Number.isFinite(c.voltage)) c.voltage = 230;
    if (!Number.isFinite(c.frequency)) c.frequency = 50;
    c.conductors = Object.assign({ L: true, N: true, PE: true }, c.conductors);
    c.protection = Object.assign({ type: 'MCB', rating: 16, rcdMa: 30 }, c.protection);
    c.cable = Object.assign({ type: '', size: 1.5, length: 0 }, c.cable);
    c.notes = c.notes || '';
  }

  /* ---------- Form controls ---------- */
  // Every control carries data-fk so focus can be restored after a re-render.
  function field(label, value, onChange, o = {}) {
    const input = h('input', {
      class: 'input', type: o.type || 'text', value: value == null ? '' : value,
      step: o.step, min: o.min, max: o.max, placeholder: o.placeholder, list: o.list,
      readonly: !!o.readonly, 'data-fk': o.key, 'aria-label': o.bare ? label : null,
      onchange: (e) => {
        if (!onChange) return;
        if (o.type === 'number') {
          const raw = e.target.value;
          if (raw === '' && o.optional) return onChange(null);
          let n = Number(raw);
          if (o.int) n = Math.round(n);
          if (raw === '' || !Number.isFinite(n) || (o.min != null && n < o.min) || (o.max != null && n > o.max)) {
            SHC.toast('Invalid value');
            return schedule();
          }
          onChange(n);
        } else onChange(e.target.value);
      }
    });
    return o.bare ? input : h('label', { class: 'field' }, [h('span', { class: 'field-label', text: label }), input]);
  }

  function selectField(label, value, options, onChange, o = {}) {
    const sel = h('select', {
      class: 'input', 'data-fk': o.key, 'aria-label': o.bare ? label : null,
      onchange: (e) => onChange(e.target.value)
    }, options.map(op => {
      const v = typeof op === 'object' ? op.value : op;
      const t = typeof op === 'object' ? op.label : op;
      return h('option', { value: v, selected: String(v) === String(value), text: t });
    }));
    return o.bare ? sel : h('label', { class: 'field' }, [h('span', { class: 'field-label', text: label }), sel]);
  }

  function checkbox(label, checked, onChange, key) {
    return h('label', { class: 'check' }, [
      h('input', { type: 'checkbox', checked: !!checked, 'data-fk': key, onchange: e => onChange(e.target.checked) }),
      h('span', { text: label })
    ]);
  }

  const fieldset = (legend, kids) => h('fieldset', { class: 'fieldset' }, [h('legend', { text: legend })].concat(kids));

  /* ---------- Types (kinds) ---------- */
  function patchKind(kind, patch) {
    const p = app.project;
    p.kindConfig = p.kindConfig || {};
    p.kindConfig[kind] = Object.assign(SHC.getKindConfig(p, kind), patch);
    app.changed();
  }

  function addCustomKind(group, raw, category) {
    const name = raw.trim();
    if (!name) return SHC.toast('Enter a name first');
    if (kindsOf(group).some(k => kindLabel(k).toLowerCase() === name.toLowerCase())) return SHC.toast('That type already exists');
    const id = SHC.uid('knd');
    app.project.customKinds.push({ id, group, label: name });
    SHC.registerCustomKinds(app.project);
    // The category decides the default symbol (see SHC.symbol). Sub stays "General" until edited.
    if (category && category !== 'Other') app.project.kindConfig[id] = { category };
    ui.open[id] = true;
    app.changed();
  }

  function renameKind(kind, raw) {
    const name = raw.trim(), meta = SHC.catalog[kind];
    if (!name) { SHC.toast('Name is required'); return schedule(); }
    if (kindsOf(meta.group).some(k => k !== kind && kindLabel(k).toLowerCase() === name.toLowerCase())) {
      SHC.toast('That type already exists');
      return schedule();
    }
    app.project.customKinds.find(k => k.id === kind).label = name;
    SHC.registerCustomKinds(app.project);
    app.changed();
  }

  function deleteKind(kind) {
    const count = allItems().filter(x => x.item.kind === kind).length;
    const msg = count ? `Delete "${kindLabel(kind)}" and its ${count} item(s) on the floorplans?` : `Delete "${kindLabel(kind)}"?`;
    if (!window.confirm(msg)) return;
    floors().forEach(f => { f.items = f.items.filter(i => i.kind !== kind); });
    app.project.customKinds = app.project.customKinds.filter(k => k.id !== kind);
    delete app.project.kindConfig[kind];
    SHC.registerCustomKinds(app.project);
    app.changed();
  }

  function renderKindCard(kind) {
    const p = app.project, meta = SHC.catalog[kind], cfg = SHC.getKindConfig(p, kind);
    const count = allItems().filter(x => x.item.kind === kind).length;
    const k = 'kind:' + kind + ':';
    const catOptions = Array.from(new Set(BASE_CATS[meta.group].concat(kindsOf(meta.group).map(x => SHC.getKindConfig(p, x).category))));
    const subOpts = SHC.subOptions(p, cfg.category);

    // Connection settings are defined per type and shared by every item of that type.
    const wireBoxes = Object.keys(WIRES).map(w => checkbox(WIRES[w], cfg.electrical[w], on =>
      patchKind(kind, { electrical: Object.assign({}, SHC.getKindConfig(p, kind).electrical, { [w]: on }) }), k + w));

    const ioFields = ['inputs', 'outputs'].map(io => field(io === 'inputs' ? 'Inputs' : 'Outputs', cfg.control[io], v =>
      patchKind(kind, { control: Object.assign({}, SHC.getKindConfig(p, kind).control, { [io]: v }) }),
      { type: 'number', min: 0, max: 64, step: 1, int: true, key: k + io }));

    const commOpts = COMMS.concat(cfg.comms.filter(c => !COMMS.includes(c)));
    const commBoxes = commOpts.map(c => checkbox(c, cfg.comms.includes(c), on => {
      const list = SHC.getKindConfig(p, kind).comms.filter(x => x !== c);
      if (on) list.push(c);
      patchKind(kind, { comms: list });
    }, k + 'c:' + c));

    const protoInput = h('input', { class: 'input', type: 'text', placeholder: 'Other protocol', 'data-fk': k + 'newproto' });
    const addProto = () => {
      const v = protoInput.value.trim();
      if (!v) return;
      const list = SHC.getKindConfig(p, kind).comms;
      if (list.some(x => x.toLowerCase() === v.toLowerCase())) return SHC.toast('Already added');
      list.push(v);
      patchKind(kind, { comms: list });
    };
    protoInput.addEventListener('keydown', e => { if (e.key === 'Enter') addProto(); });

    const symInput = h('textarea', {
      class: 'input', rows: 3, spellcheck: 'false', 'data-fk': k + 'sym',
      placeholder: '<circle r="10"/><path d="M-6 0H6"/>', text: cfg.symbol || '',
      onchange: (e) => {
        const raw = e.target.value.trim();
        if (!raw) return patchKind(kind, { symbol: '' });
        const clean = SHC.sanitizeSymbol(raw);
        if (!clean) { SHC.toast('Invalid symbol markup'); return schedule(); }
        patchKind(kind, { symbol: clean });
      }
    });

    // Sub-category is picked from a list so spelling stays consistent. "+ New" adds one.
    const subField = selectField('Subcategory', cfg.sub, subOpts.concat([{ value: NEW_SUB, label: '+ New subcategory…' }]), v => {
      if (v !== NEW_SUB) return patchKind(kind, { sub: v });
      const name = window.prompt('New subcategory name', '');
      if (name === null || !name.trim()) return schedule();
      patchKind(kind, { sub: canon(name, subOpts) });
    }, { key: k + 'sub' });

    const behaviour = fieldset('Behaviour (used by Solutions)', [
      h('div', { class: 'form-grid' }, [
        meta.group === 'appliance'
          ? field('Needs control type', cfg.needs, v => patchKind(kind, { needs: v.trim().toLowerCase() }),
              { key: k + 'needs', list: 'ctl-appliance', placeholder: 'e.g. dimming (empty = any)' })
          : field('Provides control types', csv(cfg.provides), v => patchKind(kind, { provides: parseCsv(v).map(x => x.toLowerCase()) }),
              { key: k + 'prov', placeholder: 'e.g. dimming, switching, * (empty = any)' }),
        meta.group === 'device'
          ? field('Events (comma separated)', csv(cfg.triggers), v => patchKind(kind, { triggers: parseCsv(v) }),
              { key: k + 'trg', placeholder: 'pressed, released' })
          : null,
        field('Actions (comma separated)', csv(cfg.actions), v => patchKind(kind, { actions: parseCsv(v) }),
          { key: k + 'act', placeholder: 'turn on, turn off' })
      ]),
      h('p', { class: 'hint', text: 'A device can only drive an appliance whose "needs" it "provides" (a dimmable light needs dimming, a plain switch only provides switching). Use * to allow anything.' })
    ]);

    const body = h('div', { class: 'kind-body' }, [
      meta.custom ? field('Name', meta.label, v => renameKind(kind, v), { key: k + 'name' }) : null,
      h('div', { class: 'form-grid' }, [
        field('Category', cfg.category, v => patchKind(kind, { category: canon(v, catOptions) || 'Other' }), { list: 'cat-' + meta.group, key: k + 'cat' }),
        subField
      ]),
      h('div', { class: 'form-grid' }, [
        field('Brand', cfg.brand, v => patchKind(kind, { brand: v.trim() }), { key: k + 'brand', placeholder: 'Optional' }),
        field('Code', cfg.code, v => patchKind(kind, { code: v.trim() }), { key: k + 'code', placeholder: 'Product / model code' })
      ]),
      field('Default load (W)', cfg.loadW, v => patchKind(kind, { loadW: v }), { type: 'number', min: 0, step: 10, key: k + 'load' }),
      fieldset('Electrical connections', wireBoxes),
      fieldset('Smart control', ioFields),
      fieldset('Communication', [
        h('div', { class: 'check-grid' }, commBoxes),
        h('div', { class: 'inline' }, [protoInput, h('button', { class: 'btn btn-sm', type: 'button', text: 'Add', onclick: addProto })])
      ]),
      behaviour,
      fieldset('Symbol (SVG shapes, 32 x 32 box centred on 0,0)', [
        h('div', { class: 'inline' }, [
          SHC.s('svg', { viewBox: '-16 -16 32 32', width: 48, height: 48, 'aria-hidden': 'true' }, [SHC.symbol(kind)])
        ]),
        h('label', { class: 'field' }, [h('span', { class: 'field-label', text: 'Markup' }), symInput]),
        h('p', { class: 'hint', text: 'Allowed: g, circle, ellipse, rect, line, polyline, polygon, path. Leave empty for the default symbol.' })
      ]),
      h('div', { class: 'row-actions' }, [
        meta.custom
          ? h('button', { class: 'btn btn-sm', type: 'button', text: 'Delete type', onclick: () => deleteKind(kind) })
          : h('button', { class: 'btn btn-sm', type: 'button', text: 'Reset to defaults', onclick: () => { delete p.kindConfig[kind]; app.changed(); } })
      ])
    ]);

    return h('details', {
      class: 'kind-card', open: !!ui.open[kind],
      ontoggle: (e) => { ui.open[kind] = e.target.open; }
    }, [
      h('summary', { class: 'kind-summary' }, [
        SHC.s('svg', { viewBox: '-16 -16 32 32', width: 28, height: 28, 'aria-hidden': 'true' }, [SHC.symbol(kind)]),
        h('span', { class: 'kind-name', text: meta.label }),
        meta.custom ? h('span', { class: 'badge', text: 'Custom' }) : null,
        h('span', { class: 'badge', text: cfg.category + ' › ' + cfg.sub }),
        cfg.code ? h('span', { class: 'badge', text: cfg.code }) : null,
        h('span', { class: 'badge', title: 'Items in this project', text: String(count) })
      ]),
      body
    ]);
  }

  // Kind cards grouped by category, then sorted by subcategory.
  function renderKindGroups(group) {
    const byCat = {};
    kindsOf(group).forEach(k => {
      const c = SHC.getKindConfig(app.project, k);
      (byCat[c.category] = byCat[c.category] || []).push({ k, sub: c.sub });
    });
    const out = [];
    Object.keys(byCat).sort().forEach(cat => {
      out.push(h('h3', { class: 'subsection-title', text: cat }));
      byCat[cat].sort((a, b) => a.sub.localeCompare(b.sub)).forEach(x => out.push(renderKindCard(x.k)));
    });
    return out;
  }

  function renderTypes(group) {
    const cats = Array.from(new Set(BASE_CATS[group].concat(kindsOf(group).map(k => SHC.getKindConfig(app.project, k).category))));
    if (!cats.includes(ui.addCat[group])) ui.addCat[group] = 'Other';
    const input = h('input', { class: 'input', type: 'text', placeholder: 'Custom ' + group + ' name', 'data-fk': 'newkind:' + group });
    const catSel = selectField('Category', ui.addCat[group], cats, v => { ui.addCat[group] = v; }, { bare: true, key: 'newcat:' + group });
    const add = () => addCustomKind(group, input.value, ui.addCat[group]);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    return h('section', { class: 'config-section' }, [
      h('div', { class: 'section-head' }, [
        h('h2', { class: 'section-title', text: GROUPS[group].title + ' types' }),
        h('div', { class: 'inline' }, [input, catSel, h('button', { class: 'btn', type: 'button', text: 'Add custom type', onclick: add })])
      ]),
      h('p', { class: 'hint', text: 'Connection settings apply to every item of that type. A custom type gets a symbol based on its category.' }),
      h('datalist', { id: 'cat-' + group }, cats.map(c => h('option', { value: c }))),
      h('datalist', { id: 'ctl-' + group }, CTL_TYPES.map(c => h('option', { value: c }))),
      h('div', { class: 'kind-list' }, renderKindGroups(group))
    ]);
  }

  /* ---------- Instances ---------- */
  function addItem(group) {
    const kinds = kindsOf(group);
    if (!kinds.length) return;
    const fl = floors().find(f => f.id === ui.floorId) || floors()[0];
    const kind = kinds.includes(ui.addKind[group]) ? ui.addKind[group] : kinds[0];
    const n = fl.items.filter(i => i.kind === kind).length + 1;
    const idx = fl.items.length;
    const cols = Math.max(1, Math.floor((fl.w - 100) / 100));
    // Auto-place on a simple grid; the user can reposition on the Building page.
    const item = {
      id: SHC.uid('itm'), tag: SHC.nextTag(app.project, kind), kind, label: `${kindLabel(kind)} ${n}`,
      x: 100 + (idx % cols) * 100, y: SHC.snap(Math.min(100 + Math.floor(idx / cols) * 100, fl.h - 50)),
      rot: 0, circuit: '', zoneId: null
    };
    fl.items.push(item);
    SHC.assignZones(fl);
    app.changed();
  }

  function deleteItem(floor, it) {
    floor.items = floor.items.filter(i => i.id !== it.id);
    allItems().forEach(x => { if (x.item.links) x.item.links = x.item.links.filter(id => id !== it.id); });
    app.changed();
  }

  /* ---------- Instances: search, sort, manual zone for devices, duplicate ---------- */
const SORT_COLS = [
  { key: 'tag', title: 'ID' }, { key: 'label', title: 'Label' }, { key: 'type', title: 'Type' },
  { key: 'category', title: 'Category' }, { key: 'sub', title: 'Subcategory' },
  { key: 'floor', title: 'Floor' }, { key: 'zone', title: 'Zone' }, { key: 'circuit', title: 'Circuit' }, { key: 'load', title: 'Load (W)' }
];
const zoneOf = (x) => x.floor.zones.find(z => z.id === x.item.zoneId) || null;
const cfgOf = (x) => SHC.getKindConfig(app.project, x.item.kind);
const SORT_VAL = {
  tag: x => x.item.tag || '',
  label: x => x.item.label,
  type: x => kindLabel(x.item.kind),
  category: x => cfgOf(x).category,
  sub: x => cfgOf(x).sub,
  floor: x => x.floor.name,
  zone: x => (zoneOf(x) ? zoneOf(x).name : ''),
  circuit: x => x.item.circuit || '',
  load: x => loadOf(x.item)
};
const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number'
  ? a - b
  : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }));

function visibleRows(group) {
  const kinds = kindsOf(group);
  const q = ui.search[group].trim().toLowerCase();
  const fl = ui.filter[group];
  const { key, dir } = ui.sort[group];
  return allItems()
    .filter(x => kinds.includes(x.item.kind))
    .filter(x => !fl.category || cfgOf(x).category === fl.category)
    .filter(x => !fl.sub || cfgOf(x).sub === fl.sub)
    .filter(x => !q || ['tag', 'label', 'type', 'category', 'sub', 'floor', 'zone', 'circuit'].some(c => String(SORT_VAL[c](x)).toLowerCase().includes(q)))
    .sort((a, b) => dir * cmp(SORT_VAL[key](a), SORT_VAL[key](b)));
}

function duplicateItem(floor, it) {
  SHC.duplicateItem(floor, it);
  app.changed();
}

function sortTh(group, c) {
  const s = ui.sort[group], on = s.key === c.key;
  return h('th', { scope: 'col', 'aria-sort': on ? (s.dir > 0 ? 'ascending' : 'descending') : 'none' }, [
    h('button', {
      class: 'sort-btn', type: 'button', text: c.title + (on ? (s.dir > 0 ? ' ▲' : ' ▼') : ''),
      onclick: () => { ui.sort[group] = { key: c.key, dir: on ? -s.dir : 1 }; render(); }
    })
  ]);
}

// Per-item overrides. Empty fields fall back to the defaults of the type.
function detailRow(it) {
  const base = SHC.getKindConfig(app.project, it.kind), k = 'itemx:' + it.id + ':';
  const setText = (key) => (v) => { const t = v.trim(); if (t) it[key] = t; else delete it[key]; app.changed(); };
  const setIo = (key) => (v) => {
    const ctl = Object.assign({}, it.control);
    if (v === null) delete ctl[key]; else ctl[key] = v;
    if (Object.keys(ctl).length) it.control = ctl; else delete it.control;
    app.changed();
  };
  const ioVal = (key) => (it.control && Number.isFinite(it.control[key]) ? it.control[key] : '');
  const ioOpts = (key) => ({ type: 'number', min: 0, max: 64, step: 1, int: true, optional: true, placeholder: String(base.control[key]), key: k + key });

  return h('tr', { class: 'item-detail' }, [
    h('td', { colspan: 10 }, [
      h('div', { class: 'form-grid' }, [
        field('Brand', it.brand || '', setText('brand'), { key: k + 'brand', placeholder: base.brand || 'Same as type' }),
        field('Code', it.code || '', setText('code'), { key: k + 'code', placeholder: base.code || 'Same as type' }),
        field('Inputs', ioVal('inputs'), setIo('inputs'), ioOpts('inputs')),
        field('Outputs', ioVal('outputs'), setIo('outputs'), ioOpts('outputs')),
        field('Protocols (comma separated)', Array.isArray(it.comms) ? it.comms.join(', ') : '', (v) => {
          const list = v.split(',').map(s => s.trim()).filter(Boolean);
          if (list.length) it.comms = list; else delete it.comms;
          app.changed();
        }, { key: k + 'comms', placeholder: base.comms.join(', ') || 'Same as type' })
      ]),
      circuits().filter(c => c.name !== it.circuit).length
        ? fieldset('Also connected to circuits (load is not counted)', circuits().filter(c => c.name !== it.circuit).map(c =>
            checkbox(c.name, (it.extraCircuits || []).includes(c.name), on => {
              const list = (it.extraCircuits || []).filter(n => n !== c.name);
              if (on) list.push(c.name);
              if (list.length) it.extraCircuits = list; else delete it.extraCircuits;
              app.changed();
            }, k + 'xc:' + c.name)))
        : null,
      h('div', { class: 'row-actions' }, [
        h('button', {
          class: 'btn btn-sm', type: 'button', text: 'Reset to type defaults',
                    onclick: () => { ['brand', 'code', 'loadW', 'control', 'comms', 'extraCircuits'].forEach(p => { delete it[p]; }); app.changed(); }
        })
      ])
    ])
  ]);
}

// One item = one row (plus an optional details row).
function itemRows(group, x, names) {
  const it = x.item, f = x.floor, k = 'item:' + it.id + ':', zone = zoneOf(x), open = !!ui.openItems[it.id];
  const cfg = SHC.getKindConfig(app.project, it.kind);
  const circuitOpts = [{ value: '', label: '— none —' }].concat(names.map(n => ({ value: n, label: n })));
  if (it.circuit && !names.includes(it.circuit)) circuitOpts.push({ value: it.circuit, label: it.circuit + ' (not defined)' });
  const zoneOpts = [{ value: '', label: '— none —' }].concat(f.zones.map(z => ({ value: z.id, label: z.name })));

  const main = h('tr', {}, [
    h('td', { class: 'tag-cell' }, [field('ID', it.tag, v => {
      const t = v.trim();
      if (!t) { SHC.toast('ID is required'); return schedule(); }
      if (allItems().some(y => y.item !== it && y.item.tag === t)) { SHC.toast('That ID is already used'); return schedule(); }
      it.tag = t;
      app.changed();
    }, { key: k + 'tag', bare: true })]),
    h('td', {}, [field('Label', it.label, v => { it.label = v.trim() || it.label; app.changed(); }, { key: k + 'label', bare: true })]),
    h('td', { text: kindLabel(it.kind) }),
    h('td', { text: cfg.category }),
    h('td', { text: cfg.sub }),
    h('td', { text: f.name }),
    // Devices: zone is picked by hand. Appliances: zone comes from their position on the floorplan.
    group === 'device'
      ? h('td', {}, [selectField('Zone', it.zoneId || '', zoneOpts, v => { it.zoneId = v || null; app.changed(); }, { key: k + 'zone', bare: true })])
      : h('td', { text: zone ? zone.name : '—' }),
    h('td', {}, [selectField('Circuit', it.circuit || '', circuitOpts, v => { it.circuit = v; app.changed(); }, { key: k + 'circuit', bare: true })]),
    h('td', {}, [field('Load (W)', Number.isFinite(it.loadW) ? it.loadW : '', v => {
      if (v === null) delete it.loadW; else it.loadW = v;
      app.changed();
    }, { type: 'number', min: 0, step: 10, optional: true, bare: true, key: k + 'load', placeholder: String(cfg.loadW) })]),
    h('td', { class: 'cell-actions' }, [
      h('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'Details of ' + it.label, 'aria-expanded': String(open),
        title: 'Details', text: open ? '▴' : '▾', onclick: () => { ui.openItems[it.id] = !open; render(); }
      }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Duplicate ' + it.label, title: 'Duplicate', text: '⧉', onclick: () => duplicateItem(f, it) }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete ' + it.label, title: 'Delete', text: '✕', onclick: () => deleteItem(f, it) })
    ])
  ]);
  return open ? [main, detailRow(it)] : [main];
}

function renderInstances(group) {
  const kinds = kindsOf(group);
  if (!floors().some(f => f.id === ui.floorId)) ui.floorId = floors()[0].id;
  if (!kinds.includes(ui.addKind[group])) ui.addKind[group] = kinds[0];

  const names = circuits().map(c => c.name);
  const hasItems = allItems().some(x => kinds.includes(x.item.kind));

  const kindOpt = (kd) => ({ value: kd, label: `${kindLabel(kd)} · ${SHC.getKindConfig(app.project, kd).sub}` });
  const addBar = h('div', { class: 'toolbar-group add-bar' }, [
    selectField('Floor', ui.floorId, floors().map(f => ({ value: f.id, label: f.name })), v => { ui.floorId = v; }, { key: 'add:floor:' + group }),
    selectField('Type', ui.addKind[group], kinds.map(kindOpt), v => { ui.addKind[group] = v; }, { key: 'add:kind:' + group }),
    h('button', { class: 'btn', type: 'button', text: 'Add ' + group, onclick: () => addItem(group) })
  ]);

  // Category / subcategory filters (the sub list follows the chosen category).
  const fl = ui.filter[group];
  const cfgs = kinds.map(kd => SHC.getKindConfig(app.project, kd));
  const cats = Array.from(new Set(cfgs.map(c => c.category))).sort();
  if (fl.category && !cats.includes(fl.category)) fl.category = '';
  const subs = Array.from(new Set(cfgs.filter(c => !fl.category || c.category === fl.category).map(c => c.sub))).sort();
  if (fl.sub && !subs.includes(fl.sub)) fl.sub = '';
  const catFilter = selectField('Filter by category', fl.category, [{ value: '', label: 'All categories' }].concat(cats),
    v => { fl.category = v; fl.sub = ''; render(); }, { bare: true, key: 'flt:cat:' + group });
  const subFilter = selectField('Filter by subcategory', fl.sub, [{ value: '', label: 'All subcategories' }].concat(subs),
    v => { fl.sub = v; render(); }, { bare: true, key: 'flt:sub:' + group });

  // Only the table body is rebuilt while typing, so the search box keeps focus and caret.
  const buildRows = () => {
    const rows = visibleRows(group);
    if (!rows.length) return [h('tr', {}, [h('td', { colspan: 10, class: 'empty', text: 'No matching items' })])];
    return rows.flatMap(x => itemRows(group, x, names));
  };
  const tbody = h('tbody', {}, buildRows());

  const search = h('input', {
    class: 'input', type: 'search', value: ui.search[group],
    placeholder: 'Search label, type, category, floor, zone, circuit', 'aria-label': 'Search ' + group + ' items',
    'data-fk': 'search:' + group,
    oninput: (e) => { ui.search[group] = e.target.value; tbody.replaceChildren(...buildRows()); }
  });

  return h('section', { class: 'config-section' }, [
    h('div', { class: 'section-head' }, [h('h2', { class: 'section-title', text: GROUPS[group].title + ' items' }), addBar]),
    hasItems ? h('div', { class: 'inst-tools', style: 'gap:8px;flex-wrap:wrap' }, [search, catFilter, subFilter]) : null,
    hasItems
      ? h('div', { class: 'table-wrap' }, [
          h('table', { class: 'table' }, [
            h('thead', {}, [h('tr', {}, SORT_COLS.map(c => sortTh(group, c)).concat([h('th', { scope: 'col' })]))]),
            tbody
          ])
        ])
      : h('p', { class: 'empty', text: 'No items yet. Add one above or place them on the Building page.' })
  ]);
}

  function renderGroup(group) {
    $('#tab-' + GROUPS[group].tab).replaceChildren(renderTypes(group), renderInstances(group));
  }

  /* ---------- Circuits ---------- */
  function circuitStats(c) {
    const items = allItems().filter(x => x.item.circuit === c.name);   // main circuit: counted in the load
    const shared = allItems().filter(x => x.item.circuit !== c.name && (x.item.extraCircuits || []).includes(c.name));
    const watts = items.reduce((a, x) => a + loadOf(x.item), 0);
    const amps = c.voltage > 0 ? watts / c.voltage : 0;   // single-phase, unity power factor
    const rating = c.protection.type === 'None' ? 0 : c.protection.rating;
    // Overload checks use one unit. units / totalWatts show how often this circuit is repeated.
    const used = new Set(items.map(x => x.floor.id));
    const units = floors().filter(f => used.has(f.id)).reduce((a, f) => a + SHC.floorQty(app.project, f), 0);
    const totalWatts = items.reduce((a, x) => a + loadOf(x.item) * SHC.floorQty(app.project, x.floor), 0);
    return { items, shared, watts, amps, rating, util: rating > 0 ? amps / rating : null, units, totalWatts };
  }

  // Basic sanity checks only. Not a substitute for a compliance review (AS/NZS 3000).
  function circuitIssues(c, st) {
    const out = [];
    Object.keys(WIRES).forEach(w => { if (!c.conductors[w]) out.push(WIRES[w] + ' conductor is not enabled.'); });
    if (c.protection.type === 'None') out.push('No protection device selected.');
    else if (st.util > 1) out.push(`Connected load (${st.amps.toFixed(1)} A) exceeds the protection rating (${st.rating} A).`);
    else if (st.util > 0.8) out.push('Connected load is above 80% of the protection rating.');
    return out;
  }

  function addCircuit() {
    let n = circuits().length + 1;
    while (circuits().some(c => c.name.toLowerCase() === 'c' + n)) n++;
    const c = { id: SHC.uid('cir'), name: 'C' + n };
    normalizeCircuit(c);
    circuits().push(c);
    ui.circuitId = c.id;
    app.changed();
  }

  function renameCircuit(c, raw) {
    const name = raw.trim();
    if (!name) { SHC.toast('Circuit ID is required'); return schedule(); }
    if (circuits().some(x => x !== c && x.name.toLowerCase() === name.toLowerCase())) {
      SHC.toast('That ID is already used');
      return schedule();
    }
    const old = c.name;
    c.name = name;
    allItems().forEach(x => {   // items reference circuits by name
      if (x.item.circuit === old) x.item.circuit = name;
      if (Array.isArray(x.item.extraCircuits)) x.item.extraCircuits = x.item.extraCircuits.map(n => (n === old ? name : n));
    });
    app.changed();
  }

  function deleteCircuit(c) {
    const n = circuitStats(c).items.length;
    if (!window.confirm(n ? `Delete "${c.name}"? ${n} item(s) will become unassigned.` : `Delete "${c.name}"?`)) return;
    allItems().forEach(x => {
      if (x.item.circuit === c.name) x.item.circuit = '';
      if (Array.isArray(x.item.extraCircuits)) {
        x.item.extraCircuits = x.item.extraCircuits.filter(n => n !== c.name);
        if (!x.item.extraCircuits.length) delete x.item.extraCircuits;
      }
    });
    app.project.circuits = circuits().filter(x => x.id !== c.id);
    ui.circuitId = null;
    app.changed();
  }

  function renderCircuitList(sel) {
    return h('div', { class: 'circuit-list-wrap' }, [
      h('div', { class: 'section-head' }, [
        h('h2', { class: 'section-title', text: 'Circuits' }),
        h('button', { class: 'btn btn-sm', type: 'button', text: 'Add circuit', onclick: addCircuit })
      ]),
      circuits().length
        ? h('ul', { class: 'list' }, circuits().map(c => {
            const st = circuitStats(c), issues = circuitIssues(c, st);
            const cls = 'list-row' + (sel && sel.id === c.id ? ' is-active' : '') + (st.util > 1 ? ' is-over' : issues.length ? ' is-warn' : '');
            return h('li', { class: cls }, [
              h('button', { class: 'list-main', type: 'button', text: c.name, onclick: () => { ui.circuitId = c.id; render(); } }),
              h('span', { class: 'badge', text: fmtW(st.watts) })
            ]);
          }))
        : h('p', { class: 'empty', text: 'No circuits yet.' })
    ]);
  }

  function renderCircuitEditor(c) {
    const st = circuitStats(c), issues = circuitIssues(c, st), k = 'circ:' + c.id + ':';
    const set = (fn) => { fn(); app.changed(); };
    const p = c.protection;

    const loadRows = st.items.map(({ item: it, floor: f }) => h('tr', {}, [
      h('td', { text: it.label }), h('td', { text: kindLabel(it.kind) }), h('td', { text: f.name }), h('td', { text: fmtW(loadOf(it)) })
    ])).concat(st.shared.map(({ item: it, floor: f }) => h('tr', {}, [
      h('td', { text: it.label + ' (shared, main: ' + (it.circuit || 'none') + ')' }), h('td', { text: kindLabel(it.kind) }),
      h('td', { text: f.name }), h('td', { class: 'hint', text: 'not counted' })
    ])));
    const util = st.util == null ? 0 : st.util;

    return h('div', { class: 'circuit-editor' }, [
      h('div', { class: 'section-head' }, [
        h('h2', { class: 'section-title', text: 'Circuit ' + c.name }),
        h('button', { class: 'btn btn-sm', type: 'button', text: 'Delete circuit', onclick: () => deleteCircuit(c) })
      ]),
      h('div', { class: 'form-grid' }, [
        field('Circuit ID', c.name, v => renameCircuit(c, v), { key: k + 'name' }),
        field('Voltage (V)', c.voltage, v => set(() => { c.voltage = v; }), { type: 'number', min: 1, step: 1, key: k + 'v' }),
        field('Frequency (Hz)', c.frequency, v => set(() => { c.frequency = v; }), { type: 'number', min: 1, step: 1, key: k + 'hz' })
      ]),
      fieldset('Conductors', Object.keys(WIRES).map(w => checkbox(WIRES[w], c.conductors[w], on => set(() => { c.conductors[w] = on; }), k + w))),
      fieldset('Protection', [
        h('div', { class: 'form-grid' }, [
          selectField('Type', p.type, PROTECTION, v => set(() => { p.type = v; }), { key: k + 'ptype' }),
          p.type !== 'None' ? field('Rating (A)', p.rating, v => set(() => { p.rating = v; }), { type: 'number', min: 1, step: 1, key: k + 'prate' }) : null,
          /RCD|RCBO/.test(p.type) ? selectField('RCD sensitivity (mA)', p.rcdMa, RCD_MA, v => set(() => { p.rcdMa = Number(v); }), { key: k + 'rcd' }) : null
        ])
      ]),
      fieldset('Cable', [
        h('div', { class: 'form-grid' }, [
          field('Type', c.cable.type, v => set(() => { c.cable.type = v.trim(); }), { list: 'cable-types', key: k + 'ctype' }),
          selectField('Size', c.cable.size, CABLE_SIZES.map(n => ({ value: n, label: n + ' mm²' })), v => set(() => { c.cable.size = Number(v); }), { key: k + 'csize' }),
          field('Length (m)', c.cable.length, v => set(() => { c.cable.length = v; }), { type: 'number', min: 0, step: 1, key: k + 'clen' })
        ])
      ]),
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', text: 'Notes' }),
        h('textarea', { class: 'input', rows: 2, 'data-fk': k + 'notes', text: c.notes, onchange: e => set(() => { c.notes = e.target.value; }) })
      ]),

      h('h3', { class: 'subsection-title', text: 'Connected loads' }),
      loadRows.length
        ? h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
            h('thead', {}, [h('tr', {}, ['Label', 'Type', 'Floor', 'Load'].map(t => h('th', { scope: 'col', text: t })))]),
            h('tbody', {}, loadRows)
          ])])
        : h('p', { class: 'empty', text: 'No loads connected. Assign this circuit to items in the tables above.' }),
            h('dl', { class: 'totals' }, [
        h('div', {}, [h('dt', { text: 'Load (1 unit)' }), h('dd', { text: fmtW(st.watts) })]),
        h('div', {}, [h('dt', { text: 'Current' }), h('dd', { text: st.amps.toFixed(1) + ' A' })]),
        h('div', {}, [h('dt', { text: 'Protection' }), h('dd', { text: st.rating ? st.rating + ' A' : '—' })]),
        h('div', {}, [h('dt', { text: 'Units using this circuit' }), h('dd', { text: String(st.units) })]),
        h('div', {}, [h('dt', { text: 'Total load (all units)' }), h('dd', { text: fmtW(st.totalWatts) })])
      ]),
      h('p', { class: 'hint', text: 'Overload checks use the load of one unit. Total load = load × number of units.' }),
      st.rating
        ? h('div', { class: 'meter' + (util > 1 ? ' is-over' : util > 0.8 ? ' is-warn' : ''), role: 'img', 'aria-label': 'Load ' + Math.round(util * 100) + '% of protection rating' }, [
            h('div', { class: 'meter-bar', style: `width:${Math.min(100, util * 100)}%` })
          ])
        : null,
      issues.length
        ? h('ul', { class: 'issues' }, issues.map(t => h('li', { text: t })))
        : h('p', { class: 'ok', text: 'No issues found by the basic checks.' }),
      h('p', { class: 'hint', text: 'Indicative only (single-phase, unity power factor). Cable ratings, diversity and compliance with AS/NZS 3000 must be verified by a licensed electrician.' })
    ]);
  }

  function renderCircuits() {
    if (!circuits().some(c => c.id === ui.circuitId)) ui.circuitId = circuits().length ? circuits()[0].id : null;
    const sel = circuits().find(c => c.id === ui.circuitId) || null;
    $('#tab-circuits').replaceChildren(h('div', { class: 'circuits-layout' }, [
      renderCircuitList(sel),
      sel ? renderCircuitEditor(sel) : h('p', { class: 'empty', text: 'Add a circuit to start configuring it.' })
    ]));
  }

  /* ---------- Rendering ---------- */
  function renderTabs() {
    $$('[data-tab]').forEach(b => {
      const on = b.dataset.tab === ui.tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    // Add `[hidden]{display:none!important}` in CSS so hidden panels really disappear.
    $$('.tab-panel').forEach(p => { p.hidden = p.id !== 'tab-' + ui.tab; });
  }

  function render() {
    // Remember focus (by data-fk) so tabbing between fields survives the re-render.
    const active = document.activeElement;
    const fk = active && active.dataset ? active.dataset.fk : null;
    renderTabs();
    renderGroup('appliance');
    renderGroup('device');
    renderCircuits();
    if (fk) {
      const el = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  // Deferred so the browser finishes moving focus before the DOM is rebuilt.
  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; render(); }, 0);
  }

  function readHash() {
    const t = location.hash.slice(1);
    if (TABS.includes(t)) ui.tab = t;
  }

  document.addEventListener('DOMContentLoaded', () => {
    app.init().then(() => {
      circuits().forEach(normalizeCircuit);
      app.resetHistory();
      readHash();
      $$('[data-tab]').forEach(b => b.addEventListener('click', () => { location.hash = b.dataset.tab; }));
      window.addEventListener('hashchange', () => { readHash(); render(); });
      app.on('changed', schedule);
      render();
    });
  });
})();