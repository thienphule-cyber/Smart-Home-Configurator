/* solutions.js – Solutions page: connections, automations, circuit assignment and validation.
   Data lives in project.solution = { connections: [], automations: [] }.
   Connections are mirrored into item.links so the Electrical View can draw them. */
(function () {
  'use strict';
  const SHC = window.SHC, app = SHC.app, { $, $$, h, s } = SHC;

  const TYPES = {
    load:   { label: 'Load',   hint: 'device output → appliance' },
    signal: { label: 'Signal', hint: 'output port → input port' },
    comm:   { label: 'Comm',   hint: 'shared protocol' }
  };
  const DASH = { load: null, signal: '7 4', comm: '2 4' };
 // Single-line layout: one column per circuit, busbar on top.
const COL_W = 200, LEFT = 30, ROW_H = 120, TOP = 190, BUS_Y = 60, PROT_Y = 92;
let W = 820;   // total width, recalculated in renderStage()

  // Events and actions come from the kind configuration (Configuration page), not from hard-coded kind names.
  const DEFAULT_TRIGGERS = ['activates', 'deactivates'], DEFAULT_ACTIONS = ['activate', 'deactivate', 'toggle'];
  const eventsFor = (it) => { const t = ports(it).triggers; return t.length ? t : DEFAULT_TRIGGERS; };
  const actionsFor = (it) => { const a = ports(it).actions; return a.length ? a : DEFAULT_ACTIONS; };

  // UI-only state (not saved with the project)
  const ui = {
    tab: 'connections', tool: 'select', floorId: 'all', circuitFilter: 'all',
    zoom: 1.5, H: 260,
    sel: null,       // { type: 'item' | 'connection', id }
    pending: null,   // source item id while the Connect tool is waiting for a target
    form: { type: 'auto', from: '', to: '' },
    issues: []
  };
  const idx = { list: [], byId: new Map() };

  /* ---------- Data helpers ---------- */
  const sol = () => app.project.solution;
  const get = (id) => idx.byId.get(id);
  const group = (it) => (SHC.catalog[it.kind] ? SHC.catalog[it.kind].group : 'device');
  const kindLabel = (k) => (SHC.catalog[k] ? SHC.catalog[k].label : k);
  const label = (id) => { const x = get(id); return x ? x.item.label : '(missing)'; };
  const zoneName = (x) => { const z = x.floor.zones.find(o => o.id === x.item.zoneId); return z ? z.name : 'No zone'; };
  const where = (id) => { const x = get(id); return x ? x.floor.name + ' · ' + zoneName(x) : ''; };
  function applyZoom() {
    const svg = $('#stage-svg');
    svg.style.width = Math.round(W * ui.zoom) + 'px';
    svg.style.height = Math.round(ui.H * ui.zoom) + 'px';
  }
  const fmtW = (w) => (w >= 1000 ? (w / 1000).toFixed(2) + ' kW' : Math.round(w) + ' W');
  const inRange = (p, n) => Number.isInteger(p) && p >= 1 && p <= n;
  const autoName = (r) => `${label(r.sourceId)} ${r.event} → ${label(r.targetId)} ${r.action}`;

  function ports(it) {
    const c = SHC.getItemConfig(app.project, it);
    return {
      inputs: c.control.inputs, outputs: c.control.outputs, comms: c.comms, electrical: c.electrical, loadW: c.loadW,
      needs: c.needs, provides: c.provides, triggers: c.triggers, actions: c.actions, category: c.category, sub: c.sub
    };
  }

  // Can a device drive an appliance? Unspecified (empty) on either side means "allowed"; '*' means anything.
  function canDrive(pa, pb) {
    if (!pb.needs || !pa.provides.length) return true;
    return pa.provides.includes('*') || pa.provides.includes(pb.needs);
  }
  function noDriveMsg(A, B) {
    const pa = ports(A), pb = ports(B);
    return `${A.label} (${pa.sub}) cannot drive ${B.label} (${pb.sub}): it needs ${pb.needs} control.`;
  }
  const loadOf = (it) => (Number.isFinite(it.loadW) ? it.loadW : ports(it).loadW);

  function index() {
    const list = [];
    app.project.building.floors.forEach(f => f.items.forEach(it => list.push({ item: it, floor: f })));
    idx.list = list;
    idx.byId = new Map(list.map(x => [x.item.id, x]));
  }

  // Drop connections/automations whose items were deleted on other pages.
  function prune() {
    const S = sol(), before = S.connections.length + S.automations.length;
    S.connections = S.connections.filter(c => idx.byId.has(c.from) && idx.byId.has(c.to));
    S.automations = S.automations.filter(r => idx.byId.has(r.sourceId) && idx.byId.has(r.targetId));
    return before - (S.connections.length + S.automations.length);
  }

  // Mirror connections into item.links (read by electrical.js). Returns true if anything changed.
  function syncLinks() {
    const next = new Map(idx.list.map(x => [x.item.id, []]));
    sol().connections.forEach(c => { const a = next.get(c.from); if (a && !a.includes(c.to)) a.push(c.to); });
    let changed = false;
    idx.list.forEach(({ item }) => {
      const n = next.get(item.id), o = item.links || [];
      if (n.length !== o.length || n.some((v, i) => v !== o[i])) { item.links = n; changed = true; }
    });
    return changed;
  }

  function commit() { syncLinks(); app.changed(); }

  function circuitInfo(c) {
    const items = idx.list.filter(x => x.item.circuit === c.name);
    const watts = items.reduce((a, x) => a + loadOf(x.item), 0);
    const volt = c.voltage > 0 ? c.voltage : 230;
    const prot = c.protection || {};
    const rating = prot.type && prot.type !== 'None' ? prot.rating : 0;
    return { count: items.length, watts, amps: watts / volt, rating, hasProtection: !!rating };
  }

  /* ---------- Connections ---------- */
  function pickOutput(A) {
    const n = ports(A).outputs;
    if (n < 1) return 0;
    const use = {};
    sol().connections.forEach(c => { if (c.from === A.id && c.type !== 'comm') use[c.fromPort] = (use[c.fromPort] || 0) + 1; });
    let best = 1;
    for (let p = 2; p <= n; p++) if ((use[p] || 0) < (use[best] || 0)) best = p;
    return best;
  }
  function freeInput(B) {
    const used = new Set(sol().connections.filter(c => c.type === 'signal' && c.to === B.id).map(c => c.toPort));
    for (let p = 1; p <= ports(B).inputs; p++) if (!used.has(p)) return p;
    return 0;
  }

  function autoType(A, B) {
    const pa = ports(A), pb = ports(B);
    if (group(A) === 'device' && group(B) === 'appliance' && pa.outputs > 0 && canDrive(pa, pb)) return 'load';
    if (pa.outputs > 0 && pb.inputs > 0) return 'signal';
    if (pa.comms.some(c => pb.comms.includes(c))) return 'comm';
    return null;
  }

  function makeSpec(type, A, B) {
    const t = type === 'auto' ? autoType(A, B) : type;
    if (!t) {
      if (group(A) === 'device' && group(B) === 'appliance' && !canDrive(ports(A), ports(B))) return { error: noDriveMsg(A, B) };
      return { error: `No compatible connection between ${A.label} and ${B.label}.` };
    }
    const spec = { id: SHC.uid('con'), type: t, from: A.id, to: B.id };
    if (t === 'load' || t === 'signal') spec.fromPort = pickOutput(A);
    if (t === 'signal') {
      spec.toPort = freeInput(B);
      if (!spec.toPort) return { error: ports(B).inputs ? `All inputs of ${B.label} are in use.` : `${B.label} has no inputs.` };
    }
    if (t === 'comm') spec.protocol = ports(A).comms.find(c => ports(B).comms.includes(c)) || '';
    return { spec };
  }

  // Rules that depend only on the connection and its two endpoints.
  function connectionProblems(c) {
    const a = get(c.from), b = get(c.to), out = [];
    if (!a || !b) return ['An endpoint no longer exists.'];
    const A = a.item, B = b.item, pa = ports(A), pb = ports(B);
    if (A.id === B.id) out.push('An item cannot connect to itself.');
    if (c.type === 'load') {
      if (group(A) !== 'device') out.push('Load connections must start at a device.');
      if (group(B) !== 'appliance') out.push('Load connections must end at an appliance.');
      if (!inRange(c.fromPort, pa.outputs)) out.push(`${A.label} has no output O${c.fromPort || '?'}.`);
      if (group(A) === 'device' && group(B) === 'appliance' && !canDrive(pa, pb)) out.push(noDriveMsg(A, B));
    } else if (c.type === 'signal') {
      if (!inRange(c.fromPort, pa.outputs)) out.push(`${A.label} has no output O${c.fromPort || '?'}.`);
      if (!inRange(c.toPort, pb.inputs)) out.push(`${B.label} has no input I${c.toPort || '?'}.`);
    } else if (c.type === 'comm') {
      if (!c.protocol) out.push('Choose a protocol.');
      else [A, B].forEach(it => { if (!ports(it).comms.includes(c.protocol)) out.push(`${it.label} does not support ${c.protocol}.`); });
    } else out.push('Unknown connection type.');
    return out;
  }

  function isDuplicate(c) {
    return sol().connections.some(o => o.id !== c.id && o.type === c.type && (
      (o.from === c.from && o.to === c.to && o.fromPort === c.fromPort && o.toPort === c.toPort && o.protocol === c.protocol) ||
      (c.type === 'comm' && o.from === c.to && o.to === c.from && o.protocol === c.protocol)));
  }

  // Returns true on success; shows a toast and returns false otherwise.
  function connect(type, fromId, toId) {
    const a = get(fromId), b = get(toId);
    if (!a || !b) { SHC.toast('Choose both items'); return false; }
    const r = makeSpec(type, a.item, b.item);
    if (r.error) { SHC.toast(r.error); return false; }
    const probs = connectionProblems(r.spec);
    if (probs.length) { SHC.toast(probs[0]); return false; }
    if (isDuplicate(r.spec)) { SHC.toast('That connection already exists'); return false; }
    sol().connections.push(r.spec);
    ui.sel = { type: 'connection', id: r.spec.id };
    commit();
    return true;
  }

  function removeConnection(id) {
    sol().connections = sol().connections.filter(c => c.id !== id);
    if (ui.sel && ui.sel.id === id) ui.sel = null;
    commit();
  }

  const portText = (c) => (c.type === 'signal' ? `O${c.fromPort} → I${c.toPort}` : c.type === 'load' ? 'O' + c.fromPort : c.protocol || '—');

  /* ---------- Automations ---------- */
  function addAutomation() {
    const devices = idx.list.filter(x => group(x.item) === 'device');
    const selDevice = ui.sel && ui.sel.type === 'item' ? devices.find(x => x.item.id === ui.sel.id) : null;
    const src = selDevice || devices[0];
    const tgt = src && (idx.list.find(x => x.item.id !== src.item.id && group(x.item) === 'appliance') || idx.list.find(x => x.item.id !== src.item.id));
    if (!src || !tgt) return SHC.toast('Add at least one device and one other item first');
    sol().automations.push({
      id: SHC.uid('aut'), name: '', enabled: true,
      sourceId: src.item.id, event: eventsFor(src.item)[0],
      targetId: tgt.item.id, action: actionsFor(tgt.item)[0], delay: 0
    });
    commit();
  }
  function removeAutomation(id) {
    sol().automations = sol().automations.filter(r => r.id !== id);
    commit();
  }

  /* ---------- Validation ---------- */
  // Connected components over all connection types, used to check automation reachability.
  function components() {
    const adj = new Map(idx.list.map(x => [x.item.id, []]));
    sol().connections.forEach(c => {
      if (adj.has(c.from) && adj.has(c.to)) { adj.get(c.from).push(c.to); adj.get(c.to).push(c.from); }
    });
    const comp = new Map();
    let n = 0;
    adj.forEach((_, start) => {
      if (comp.has(start)) return;
      n++;
      comp.set(start, n);
      const stack = [start];
      while (stack.length) adj.get(stack.pop()).forEach(nx => { if (!comp.has(nx)) { comp.set(nx, n); stack.push(nx); } });
    });
    return comp;
  }

  // Structural checks only. Does not verify wiring, cable sizing or AS/NZS 3000 compliance.
  function validate() {
    const out = [], S = sol();
    const add = (level, msg, ref) => out.push({ level, msg, ref });

    const inputUse = {};
    S.connections.forEach(c => {
      const ref = { type: 'connection', id: c.id }, name = `${label(c.from)} → ${label(c.to)}`;
      connectionProblems(c).forEach(m => add('error', `${name}: ${m}`, ref));
      if (isDuplicate(c)) add('warn', `${name}: duplicate connection.`, ref);
      if (c.type === 'comm') {
        const pa = get(c.from), pb = get(c.to);
        if (pa && pb && pa.item.platform && pb.item.platform && pa.item.platform !== pb.item.platform) {
          add('warn', `${name}: platforms differ (${pa.item.platform} / ${pb.item.platform}); a gateway may be needed.`, ref);
        }
      }
      if (c.type === 'signal') (inputUse[c.to + ':' + c.toPort] = inputUse[c.to + ':' + c.toPort] || []).push(c);
      if (c.type === 'load') {
        const a = get(c.from), b = get(c.to);
        if (a && b && a.floor.id !== b.floor.id) add('warn', `${name}: device and appliance are on different floors.`, ref);
      }
    });
    Object.keys(inputUse).forEach(k => {
      const list = inputUse[k];
      if (list.length > 1) add('error', `${label(list[0].to)}: input I${list[0].toPort} is driven by ${list.length} outputs.`, { type: 'connection', id: list[0].id });
    });

    const names = new Set(app.project.circuits.map(c => c.name));
    idx.list.forEach(({ item }) => {
      const e = ports(item).electrical, ref = { type: 'item', id: item.id };
      if (item.circuit && !names.has(item.circuit)) add('error', `${item.label}: circuit "${item.circuit}" is not defined.`, ref);
      else if (!item.circuit && (e.L || e.N)) add('warn', `${item.label}: not assigned to a circuit.`, ref);
      (item.extraCircuits || []).forEach(n => {
        if (!names.has(n)) add('error', `${item.label}: shared circuit "${n}" is not defined.`, ref);
      });
    });

    app.project.circuits.forEach(c => {
      const st = circuitInfo(c), ref = { type: 'circuit', id: c.id };
      if (!st.count) return;
      if (!st.hasProtection) add('warn', `Circuit ${c.name}: no protection device selected.`, ref);
      else if (st.amps > st.rating) add('error', `Circuit ${c.name}: load ${st.amps.toFixed(1)} A exceeds the ${st.rating} A protection rating.`, ref);
    });

    const comp = components();
    S.automations.forEach(r => {
      const ref = { type: 'automation', id: r.id }, a = get(r.sourceId), b = get(r.targetId), name = r.name || autoName(r);
      if (r.sourceId === r.targetId) add('error', `${name}: trigger and target are the same item.`, ref);
      if (a && !eventsFor(a.item).includes(r.event)) add('error', `${name}: "${r.event}" is not a valid event for ${a.item.label}.`, ref);
      if (b && !actionsFor(b.item).includes(r.action)) add('error', `${name}: "${r.action}" is not a valid action for ${b.item.label}.`, ref);
      if (a && b && r.sourceId !== r.targetId && comp.get(r.sourceId) !== comp.get(r.targetId)) {
        add('warn', `${name}: no connection path between ${a.item.label} and ${b.item.label}.`, ref);
      }
    });
    return out;
  }

  /* ---------- Form controls ---------- */
  // Every control carries data-fk so focus can be restored after a re-render.
  function selectField(text, value, options, onChange, o = {}) {
    const list = options.map(op => (typeof op === 'object' ? op : { value: op, label: String(op) }));
    if (value != null && value !== '' && !list.some(op => String(op.value) === String(value))) list.unshift({ value, label: value + ' (invalid)' });
    const sel = h('select', {
      class: 'input', 'data-fk': o.key, 'aria-label': o.bare ? text : null,
      onchange: (e) => onChange(e.target.value)
    }, list.map(op => h('option', { value: op.value, selected: String(op.value) === String(value), text: op.label })));
    return o.bare ? sel : h('label', { class: 'field' }, [h('span', { class: 'field-label', text }), sel]);
  }

  function textField(text, value, onChange, o = {}) {
    const input = h('input', {
      class: 'input', type: o.type || 'text', value: value == null ? '' : value,
      min: o.min, step: o.step, placeholder: o.placeholder, 'data-fk': o.key,
      onchange: (e) => {
        if (o.type !== 'number') return onChange(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value === '' || !Number.isFinite(n) || (o.min != null && n < o.min)) { SHC.toast('Invalid value'); return schedule(); }
        onChange(n);
      }
    });
    return h('label', { class: 'field' }, [h('span', { class: 'field-label', text }), input]);
  }

  function checkbox(text, checked, onChange, key) {
    return h('label', { class: 'check' }, [
      h('input', { type: 'checkbox', checked: !!checked, 'data-fk': key, onchange: (e) => onChange(e.target.checked) }),
      h('span', { text })
    ]);
  }

  const circuitOptions = () => [{ value: '', label: '— none —' }].concat(app.project.circuits.map(c => ({ value: c.name, label: c.name })));
  const itemOption = (x) => ({
    value: x.item.id,
    label: `${x.floor.name} · ${zoneName(x)} · ${x.item.tag} · ${x.item.label} (${kindLabel(x.item.kind)} · ${ports(x.item).sub})`
  });
  const deleteBtn = (text, fn) => h('button', { class: 'icon-btn', type: 'button', 'aria-label': text, title: 'Delete', text: '✕', onclick: fn });

  function selectConnection(id) { ui.sel = { type: 'connection', id }; render(); }

  function goTo(ref) {
    if (ref.type === 'connection') { ui.tab = 'connections'; ui.sel = { type: 'connection', id: ref.id }; }
    else if (ref.type === 'automation') ui.tab = 'automations';
    else if (ref.type === 'circuit') ui.tab = 'circuits';
    else { ui.tab = 'circuits'; ui.sel = { type: 'item', id: ref.id }; }
    render();
  }

  /* ---------- Left panel ---------- */
  function connectionEditor(c) {
    if (!c || !get(c.from) || !get(c.to)) return h('p', { class: 'hint', text: 'This connection no longer exists.' });
    const A = get(c.from).item, B = get(c.to).item, pa = ports(A), pb = ports(B), k = 'con:' + c.id + ':';
    const range = (n) => Array.from({ length: n }, (_, i) => ({ value: i + 1, label: String(i + 1) }));
    const set = (fn) => { fn(); commit(); };
    const kids = [
      h('p', { class: 'conn-title', text: `${A.label} → ${B.label}` }),
      h('p', { class: 'hint', text: `${pa.sub} (${where(c.from)}) → ${pb.sub} (${where(c.to)})` }),
    ];
    if (c.type === 'load' || c.type === 'signal') {
      kids.push(selectField('Output port', c.fromPort, range(pa.outputs).map(o => ({ value: o.value, label: 'O' + o.value })), v => set(() => { c.fromPort = Number(v); }), { key: k + 'fp' }));
    }
    if (c.type === 'signal') {
      kids.push(selectField('Input port', c.toPort, range(pb.inputs).map(o => ({ value: o.value, label: 'I' + o.value })), v => set(() => { c.toPort = Number(v); }), { key: k + 'tp' }));
    }
    if (c.type === 'comm') {
      const shared = pa.comms.filter(x => pb.comms.includes(x));
      kids.push(selectField('Protocol', c.protocol || '', shared.length ? shared : [''], v => set(() => { c.protocol = v; }), { key: k + 'pr' }));
    }
    kids.push(h('button', { class: 'btn btn-sm', type: 'button', text: 'Delete connection', onclick: () => removeConnection(c.id) }));
    return h('div', { class: 'form-stack' }, kids);
  }

  function renderSelection() {
    const box = $('#selection');
    box.replaceChildren();
    const sel = ui.sel;
    if (!sel) return box.append(h('p', { class: 'hint', text: 'Select an item or a connection in the diagram.' }));
    if (sel.type === 'connection') return box.append(connectionEditor(sol().connections.find(c => c.id === sel.id)));

    const x = get(sel.id), it = x.item, pt = ports(it), S = sol();
    const zone = x.floor.zones.find(z => z.id === it.zoneId);
    const link = (c, text) => h('button', { class: 'link-btn', type: 'button', text, onclick: () => selectConnection(c.id) });

    const inRows = [];
    for (let p = 1; p <= pt.inputs; p++) {
      const src = S.connections.filter(c => c.type === 'signal' && c.to === it.id && c.toPort === p);
      inRows.push(h('li', { class: 'summary-row' }, [
        h('span', { text: 'I' + p }),
        src.length ? h('span', {}, src.map(c => link(c, `${label(c.from)} O${c.fromPort}`))) : h('span', { class: 'hint', text: 'free' })
      ]));
    }
    const outRows = [];
    for (let p = 1; p <= pt.outputs; p++) {
      const dst = S.connections.filter(c => (c.type === 'load' || c.type === 'signal') && c.from === it.id && c.fromPort === p);
      outRows.push(h('li', { class: 'summary-row' }, [
        h('span', { text: 'O' + p }),
        dst.length ? h('span', {}, dst.map(c => link(c, label(c.to)))) : h('span', { class: 'hint', text: 'unused' })
      ]));
    }
    const commRows = pt.comms.map(proto => {
      const n = S.connections.filter(c => c.type === 'comm' && c.protocol === proto && (c.from === it.id || c.to === it.id)).length;
      return h('li', { class: 'summary-row' }, [h('span', { text: proto }), h('strong', { text: String(n) })]);
    });

    const kids = [
      h('p', { class: 'conn-title', text: it.label }),
      h('p', { class: 'hint', text: `${kindLabel(it.kind)} · ${x.floor.name}${zone ? ' · ' + zone.name : ''}` }),
      selectField('Circuit', it.circuit || '', circuitOptions(), v => { it.circuit = v; commit(); }, { key: 'sel:circuit' }),
      SHC.isController(app.project, it.kind)
        ? selectField('Platform', it.platform || '',
            [{ value: '', label: '— none —' }].concat(SHC.platformNames(app.project).map(n => ({ value: n, label: n }))),
            v => { it.platform = v; commit(); }, { key: 'sel:platform' })
        : null,
      pt.inputs ? h('h3', { class: 'subsection-title', text: 'Inputs' }) : null,
      pt.inputs ? h('ul', { class: 'summary' }, inRows) : null,
      pt.outputs ? h('h3', { class: 'subsection-title', text: 'Outputs' }) : null,
      pt.outputs ? h('ul', { class: 'summary' }, outRows) : null,
      pt.comms.length ? h('h3', { class: 'subsection-title', text: 'Communication' }) : null,
      pt.comms.length ? h('ul', { class: 'summary' }, commRows) : null,
      h('button', { class: 'btn btn-sm', type: 'button', text: 'Connect from here', onclick: () => { ui.tool = 'connect'; ui.pending = it.id; render(); } })
    ].filter(Boolean);
    box.append(...kids);
  }

  function renderOverview() {
    const S = sol(), n = (t) => S.connections.filter(c => c.type === t).length;
    const err = ui.issues.filter(i => i.level === 'error').length, warn = ui.issues.length - err;
    const rows = [
      ['Items', idx.list.length], ['Load connections', n('load')], ['Signal connections', n('signal')],
      ['Communication links', n('comm')], ['Automations', S.automations.length], ['Errors', err], ['Warnings', warn]
    ];
    $('#overview').replaceChildren(h('ul', { class: 'summary' }, rows.map(([t, v]) =>
      h('li', { class: 'summary-row' }, [h('span', { text: t }), h('strong', { text: String(v) })]))));
  }

  function renderLegend() {
    const sample = (type) => s('svg', { viewBox: '0 0 48 12', width: 48, height: 12, 'aria-hidden': 'true' }, [
      s('line', { x1: 2, y1: 6, x2: type === 'comm' ? 46 : 38, y2: 6, stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-dasharray': DASH[type] }),
      type === 'comm' ? null : s('path', { d: 'M38 2L46 6L38 10z', fill: 'currentColor' })
    ]);
    $('#legend').replaceChildren(h('ul', { class: 'summary' }, Object.keys(TYPES).map(t =>
      h('li', { class: 'summary-row' }, [sample(t), h('span', { text: `${TYPES[t].label}: ${TYPES[t].hint}` })]))));
  }

  /* ---------- Stage (diagram) ---------- */
  function layout(vis) {
  // Order inside a column: sensors/inputs first, then controllers, then appliances.
  const rank = (x) => (group(x.item) === 'appliance' ? 2 : ports(x.item).inputs > 0 ? 1 : 0);

  // Circuits in project order, then circuit names that are not defined, then '' = no circuit.
  const keys = app.project.circuits.map(c => c.name);
  vis.forEach(x => { const k = x.item.circuit || ''; if (k && !keys.includes(k)) keys.push(k); });
  keys.push('');

  const cols = keys.map(key => ({
    key,
    items: vis.filter(x => (x.item.circuit || '') === key)
      .sort((a, b) => rank(a) - rank(b) || a.item.label.localeCompare(b.item.label, undefined, { numeric: true }))
  })).filter(c => c.items.length);

  const pos = {};
  cols.forEach((col, ci) => col.items.forEach((x, ri) => {
    pos[x.item.id] = { x: LEFT + ci * COL_W + COL_W / 2, y: TOP + ri * ROW_H, col: ci, row: ri };
  }));
  return { cols, pos };
}

// Orthogonal routing: vertical lanes run in the gutters between columns,
// horizontal runs use the free channel below a row. i = connection index (spreads parallel lines).
function connectionNode(c, a, b, bad, i) {
  const on = !!(ui.sel && ui.sel.type === 'connection' && ui.sel.id === c.id);
  const off = ((i % 5) - 2) * 6;
  let d, lx, ly, anchor = 'middle';

  if (a.col === b.col) {
    // Same feeder: go out to the right of the column and back.
    const sx = a.x + 22, lane = a.x + 60 + (i % 5) * 6;
    d = `M${sx} ${a.y} H${lane} V${b.y} H${sx}`;
    lx = lane + 4; ly = (a.y + b.y) / 2; anchor = 'start';
  } else {
    const fwd = b.col > a.col;
    const sx = a.x + (fwd ? 22 : -22), ex = b.x + (fwd ? -22 : 22);
    const ga = LEFT + (fwd ? a.col + 1 : a.col) * COL_W + off;   // gutter next to the source column
    const gb = LEFT + (fwd ? b.col : b.col + 1) * COL_W + off;   // gutter next to the target column
    if (ga === gb) {
      d = `M${sx} ${a.y} H${ga} V${b.y} H${ex}`;                 // neighbouring columns
    } else {
      const cy = a.y + 76 + (i % 4) * 5;                         // free channel below the source row
      d = `M${sx} ${a.y} H${ga} V${cy} H${gb} V${b.y} H${ex}`;
    }
    lx = (gb + ex) / 2; ly = b.y - 5;
  }

  return s('g', {
    class: 'conn conn-' + c.type + (on ? ' is-selected' : '') + (bad ? ' is-invalid' : ''),
    'data-type': 'connection', 'data-id': c.id
  }, [
    s('path', { d, class: 'conn-hit', fill: 'none', stroke: 'transparent', 'stroke-width': 14, 'pointer-events': 'stroke' }),
    s('path', {
      d, class: 'conn-line', fill: 'none', stroke: 'currentColor', 'stroke-width': on ? 3 : bad ? 2.5 : 1.75,
      'stroke-linejoin': 'round', 'stroke-dasharray': DASH[c.type], 'marker-end': c.type === 'comm' ? null : 'url(#arrow)',
      style: bad ? 'stroke:var(--danger,currentColor)' : null, 'pointer-events': 'none'
    }),
    s('text', {
      x: lx, y: ly, 'text-anchor': anchor, 'font-size': 11, fill: 'currentColor', 'pointer-events': 'none',
      style: 'paint-order:stroke;stroke:var(--surface,Canvas);stroke-width:4px;stroke-linejoin:round', text: portText(c)
    })
  ]);
}

function renderStage() {
  const svg = $('#stage-svg');
  svg.replaceChildren();
  svg.dataset.tool = ui.tool;
  svg.append(s('defs', {}, [
    s('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      [s('path', { d: 'M0 0L10 5L0 10z', fill: 'currentColor' })])
  ]));

  const vis = idx.list.filter(x =>
    (ui.floorId === 'all' || x.floor.id === ui.floorId) &&
    (ui.circuitFilter === 'all' ||
    (ui.circuitFilter === '' ? !SHC.circuitsOf(x.item).length : SHC.circuitsOf(x.item).includes(ui.circuitFilter))));
  const { cols, pos } = layout(vis);

  const maxRows = Math.max(1, ...cols.map(c => c.items.length));
  W = Math.max(820, LEFT * 2 + cols.length * COL_W);
  const H = TOP + maxRows * ROW_H + 20;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  ui.H = H;
  applyZoom();

  if (!vis.length) {
    svg.append(s('text', { x: W / 2, y: 130, 'text-anchor': 'middle', fill: 'currentColor', 'fill-opacity': 0.6, text: 'Nothing to connect yet. Add appliances and devices on the Building or Configuration page.' }));
    return;
  }

  // Busbar
  const x0 = LEFT, x1 = LEFT + cols.length * COL_W;
  svg.append(
    s('line', { x1: x0, y1: BUS_Y, x2: x1, y2: BUS_Y, stroke: 'currentColor', 'stroke-width': 4, 'stroke-linecap': 'round' }),
    s('text', { x: x0, y: BUS_Y - 12, 'font-size': 12, fill: 'currentColor', text: 'Distribution board (busbar)' })
  );

  // Feeders: busbar -> protection device -> items of the circuit
  cols.forEach((col, ci) => {
    const cx = LEFT + ci * COL_W + COL_W / 2;
    const lastY = TOP + (col.items.length - 1) * ROW_H;
    const circ = app.project.circuits.find(c => c.name === col.key);

    if (!circ) {   // no circuit, or circuit not defined: dashed stub without protection device
      svg.append(
        s('line', { x1: cx, y1: 150, x2: cx, y2: lastY, stroke: 'currentColor', 'stroke-opacity': 0.35, 'stroke-dasharray': '4 4' }),
        s('text', {
          x: cx, y: 130, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', 'fill-opacity': 0.7,
          text: col.key ? col.key + ' (not defined)' : 'No circuit'
        })
      );
      return;
    }

    const st = circuitInfo(circ), prot = circ.protection || {};
    const hasProt = !!(prot.type && prot.type !== 'None');
    const over = st.hasProtection && st.amps > st.rating;
    const color = over ? 'var(--danger)' : 'currentColor';
    svg.append(
      s('line', { x1: cx, y1: BUS_Y, x2: cx, y2: lastY, stroke: 'currentColor', 'stroke-width': 1.5 }),
      hasProt ? s('rect', { x: cx - 40, y: PROT_Y - 12, width: 80, height: 24, rx: 3, 'stroke-width': 1.5, style: `fill:var(--surface,Canvas);stroke:${color}` }) : null,
      hasProt ? s('text', {
        x: cx, y: PROT_Y + 4, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor',
        text: prot.type.replace(' + ', '+') + (prot.rating ? ' ' + prot.rating + 'A' : '')
      }) : null,
      s('text', { x: cx, y: 128, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: 'currentColor', text: circ.name }),
      s('text', {
        x: cx, y: 143, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', 'fill-opacity': 0.7,
        text: fmtW(st.watts) + ' · ' + st.amps.toFixed(1) + ' A' + (st.hasProtection ? ' / ' + st.rating + ' A' : '')
      })
    );
  });

  // Connections (under the nodes)
  const bad = new Set(ui.issues.filter(i => i.level === 'error' && i.ref.type === 'connection').map(i => i.ref.id));
  sol().connections.forEach((c, i) => {
    const a = pos[c.from], b = pos[c.to];
    if (a && b) svg.append(connectionNode(c, a, b, bad.has(c.id), i));
  });

  // Items on top
  vis.forEach((x) => {
    const item = x.item, p = pos[item.id], pt = ports(item);
    const on = (ui.sel && ui.sel.type === 'item' && ui.sel.id === item.id) || ui.pending === item.id;
    const node = SHC.itemNode(item, !!on, p.x, p.y, 0);
    node.append(s('text', { y: 50, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor', 'fill-opacity': 0.7, text: zoneName(x) }));
    if (pt.inputs || pt.outputs) {
      node.append(s('text', { y: 64, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', 'fill-opacity': 0.6, text: `${pt.inputs} in · ${pt.outputs} out` }));
    }
    svg.append(node);
  });
}

  function onStageClick(e) {
    const hit = e.target.closest('[data-id]');
    if (!hit) { ui.pending = null; ui.sel = null; return render(); }
    const id = hit.dataset.id;
    if (hit.dataset.type === 'connection') { ui.sel = { type: 'connection', id }; return render(); }

    if (ui.tool === 'connect' && ui.pending && ui.pending !== id) {
      const from = ui.pending;
      ui.pending = null;
      if (!connect('auto', from, id)) render();   // on success the 'changed' event re-renders
      return;
    }
    ui.pending = ui.tool === 'connect' && ui.pending !== id ? id : null;
    ui.sel = { type: 'item', id };
    render();
  }

  /* ---------- Toolbar & tabs ---------- */
  function renderToolbar() {
    $$('[data-tool]').forEach(b => b.classList.toggle('is-active', b.dataset.tool === ui.tool));
    const sel = $('#floor-filter');
    sel.replaceChildren(h('option', { value: 'all', text: 'All floors' }),
      ...app.project.building.floors.map(f => h('option', { value: f.id, text: f.name })));
    sel.value = ui.floorId;
    const cs = $('#circuit-filter');
    if (cs) {
      const names = app.project.circuits.map(c => c.name);
      // Reset the filter if its circuit was deleted or renamed.
      if (ui.circuitFilter !== 'all' && ui.circuitFilter !== '' && !names.includes(ui.circuitFilter)) ui.circuitFilter = 'all';
      cs.replaceChildren(
        h('option', { value: 'all', text: 'All circuits' }),
        ...names.map(n => h('option', { value: n, text: n })),
        h('option', { value: '', text: 'Unassigned' }));
      cs.value = ui.circuitFilter;
    }
    $('#tool-hint').textContent = ui.tool === 'connect'
      ? (ui.pending ? `Now click the target for "${label(ui.pending)}" (Esc to cancel).` : 'Click a source item, then a target item.')
      : 'Click an item or a connection to inspect it.';
  }

  function setBadge(name, n, cls) {
    const el = $(`[data-badge="${name}"]`);
    if (!el) return;
    el.textContent = String(n);
    el.classList.toggle('is-error', cls === 'error');
    el.classList.toggle('is-warn', cls === 'warn');
  }

  function renderTabs() {
    $$('[data-tab]').forEach(b => {
      const on = b.dataset.tab === ui.tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    // Add `[hidden]{display:none!important}` in CSS so hidden panels really disappear.
    $$('.tab-panel').forEach(p => { p.hidden = p.id !== 'pane-' + ui.tab; });
    const err = ui.issues.filter(i => i.level === 'error').length;
    setBadge('connections', sol().connections.length);
    setBadge('automations', sol().automations.length);
    setBadge('checks', ui.issues.length, err ? 'error' : ui.issues.length ? 'warn' : '');
  }

  /* ---------- Right panel: tabs ---------- */
  function renderConnectionsTab() {
    const f = ui.form;
    const firstDevice = idx.list.find(x => group(x.item) === 'device') || idx.list[0];
    const firstTarget = idx.list.find(x => group(x.item) === 'appliance') || idx.list.find(x => firstDevice && x.item.id !== firstDevice.item.id);
    if (!get(f.from) && firstDevice) f.from = firstDevice.item.id;
    if (!get(f.to) && firstTarget) f.to = firstTarget.item.id;

    const opts = idx.list.map(itemOption);
    const typeOpts = [{ value: 'auto', label: 'Auto-detect' }].concat(Object.keys(TYPES).map(t => ({ value: t, label: `${TYPES[t].label} – ${TYPES[t].hint}` })));

    const form = h('div', { class: 'form-stack' }, [
      selectField('From', f.from, opts, v => { f.from = v; }, { key: 'cf:from' }),
      selectField('To', f.to, opts, v => { f.to = v; }, { key: 'cf:to' }),
      selectField('Type', f.type, typeOpts, v => { f.type = v; }, { key: 'cf:type' }),
      h('button', { class: 'btn', type: 'button', text: 'Add connection', onclick: () => connect(f.type, f.from, f.to) })
    ]);

    const bad = new Set(ui.issues.filter(i => i.level === 'error' && i.ref.type === 'connection').map(i => i.ref.id));
    const rows = sol().connections.map(c => h('tr', { class: ui.sel && ui.sel.id === c.id ? 'is-active' : null }, [
      h('td', {}, [h('button', { class: 'list-main', type: 'button', text: TYPES[c.type] ? TYPES[c.type].label : c.type, onclick: () => selectConnection(c.id) })]),
      h('td', {}, [h('div', { text: label(c.from) }), h('div', { class: 'hint', style: 'margin:0', text: where(c.from) })]),
      h('td', {}, [h('div', { text: label(c.to) }), h('div', { class: 'hint', style: 'margin:0', text: where(c.to) })]),
      h('td', { text: portText(c) }),
      h('td', {}, [
        bad.has(c.id) ? h('span', { class: 'badge is-error', text: 'Error' }) : null,
        deleteBtn('Delete connection', () => removeConnection(c.id))
      ])
    ]));

    $('#pane-connections').replaceChildren(
      h('section', { class: 'config-section' }, [h('h2', { class: 'section-title', text: 'New connection' }), form]),
      h('section', { class: 'config-section' }, [
        h('h2', { class: 'section-title', text: 'Connections (' + rows.length + ')' }),
        rows.length
          ? h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
              h('thead', {}, [h('tr', {}, ['Type', 'From', 'To', 'Ports', ''].map(t => h('th', { scope: 'col', text: t })))]),
              h('tbody', {}, rows)
            ])])
          : h('p', { class: 'empty', text: 'No connections yet. Use the form above or the Connect tool in the diagram.' })
      ])
    );
  }

  function renderAutomationsTab() {
    const devOpts = idx.list.filter(x => group(x.item) === 'device').map(itemOption);
    const allOpts = idx.list.map(itemOption);

    const cards = sol().automations.map(r => {
      const A = get(r.sourceId), B = get(r.targetId), k = 'aut:' + r.id + ':';
      const set = (fn) => { fn(); commit(); };
      const mine = ui.issues.filter(i => i.ref.type === 'automation' && i.ref.id === r.id);
      return h('article', { class: 'rule' + (r.enabled === false ? ' is-off' : '') }, [
        h('div', { class: 'rule-head' }, [
          checkbox('Enabled', r.enabled !== false, on => set(() => { r.enabled = on; }), k + 'en'),
          textField('Name', r.name, v => set(() => { r.name = v.trim(); }), { key: k + 'name', placeholder: autoName(r) }),
          deleteBtn('Delete automation', () => removeAutomation(r.id))
        ]),
        h('div', { class: 'form-grid' }, [
          selectField('When', r.sourceId, devOpts, v => set(() => {
            r.sourceId = v;
            const a = get(v);
            if (a && !eventsFor(a.item).includes(r.event)) r.event = eventsFor(a.item)[0];
          }), { key: k + 'src' }),
          selectField('Event', r.event, A ? eventsFor(A.item) : [r.event], v => set(() => { r.event = v; }), { key: k + 'evt' }),
          selectField('Then', r.targetId, allOpts, v => set(() => {
            r.targetId = v;
            const b = get(v);
            if (b && !actionsFor(b.item).includes(r.action)) r.action = actionsFor(b.item)[0];
          }), { key: k + 'tgt' }),
          selectField('Action', r.action, B ? actionsFor(B.item) : [r.action], v => set(() => { r.action = v; }), { key: k + 'act' }),
          textField('Delay (s)', r.delay || 0, v => set(() => { r.delay = v; }), { type: 'number', min: 0, step: 1, key: k + 'dly' })
        ]),
        mine.length ? h('ul', { class: 'issues' }, mine.map(i => h('li', { class: 'issue-' + i.level, text: i.msg }))) : null
      ]);
    });

    $('#pane-automations').replaceChildren(
      h('section', { class: 'config-section' }, [
        h('div', { class: 'section-head' }, [
          h('h2', { class: 'section-title', text: 'Automations (' + cards.length + ')' }),
          h('button', { class: 'btn btn-sm', type: 'button', text: 'Add rule', onclick: addAutomation })
        ]),
        cards.length ? h('div', { class: 'rule-list' }, cards) : h('p', { class: 'empty', text: 'No automations yet. A rule links a device event to an action on another item.' })
      ])
    );
  }

  function renderCircuitsTab() {
    const pane = $('#pane-circuits'), circuits = app.project.circuits;
    if (!circuits.length) {
      return pane.replaceChildren(h('section', { class: 'config-section' }, [
        h('p', { class: 'empty', text: 'No circuits defined yet. Create circuits first, then assign items to them here.' }),
        h('a', { class: 'btn', href: 'configuration.html#circuits', text: 'Open Configuration' })
      ]));
    }

    const rows = idx.list.map(({ item, floor }) => h('tr', { class: ui.sel && ui.sel.type === 'item' && ui.sel.id === item.id ? 'is-active' : null }, [
      h('td', { text: item.label }),
      h('td', { text: kindLabel(item.kind) }),
      h('td', { text: floor.name }),
      h('td', {}, [selectField('Circuit for ' + item.label, item.circuit || '', circuitOptions(), v => {
        item.circuit = v;
        if (item.extraCircuits) item.extraCircuits = item.extraCircuits.filter(n => n !== v);   // main circuit is not also an extra one
        commit();
      }, { bare: true, key: 'cir:' + item.id })]),
      h('td', {}, circuits.filter(c => c.name !== item.circuit).map(c =>
        checkbox(c.name, (item.extraCircuits || []).includes(c.name), on => {
          const list = (item.extraCircuits || []).filter(n => n !== c.name);
          if (on) list.push(c.name);
          if (list.length) item.extraCircuits = list; else delete item.extraCircuits;
          commit();
        }, 'cx:' + item.id + ':' + c.name))),
      h('td', { text: fmtW(loadOf(item)) })
    ]));

    const summary = circuits.map(c => {
      const st = circuitInfo(c), over = st.hasProtection && st.amps > st.rating;
      return h('li', { class: 'summary-row' + (over ? ' is-over' : '') }, [
        h('span', { text: `${c.name} (${st.count})` }),
        h('strong', { text: `${st.amps.toFixed(1)} A${st.hasProtection ? ' / ' + st.rating + ' A' : ''}` })
      ]);
    });

    pane.replaceChildren(
      h('section', { class: 'config-section' }, [
        h('h2', { class: 'section-title', text: 'Circuit assignment' }),
        rows.length
          ? h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
              h('thead', {}, [h('tr', {}, ['Label', 'Type', 'Floor', 'Circuit', 'Also on', 'Load'].map(t => h('th', { scope: 'col', text: t })))]),
              h('tbody', {}, rows)
            ])])
          : h('p', { class: 'empty', text: 'No items yet.' })
      ]),
      h('section', { class: 'config-section' }, [
        h('h2', { class: 'section-title', text: 'Circuit loads' }),
        h('ul', { class: 'summary' }, summary),
        h('p', { class: 'hint', text: 'Indicative only (single-phase, unity power factor).' })
      ])
    );
  }

  function renderChecksTab() {
    const sorted = ui.issues.slice().sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
    $('#pane-checks').replaceChildren(
      h('section', { class: 'config-section' }, [
        h('h2', { class: 'section-title', text: 'Checks' }),
        sorted.length
          ? h('ul', { class: 'issues' }, sorted.map(i => h('li', { class: 'issue issue-' + i.level }, [
              h('span', { class: 'badge ' + (i.level === 'error' ? 'is-error' : 'is-warn'), text: i.level === 'error' ? 'Error' : 'Warning' }),
              h('button', { class: 'list-main', type: 'button', text: i.msg, onclick: () => goTo(i.ref) })
            ])))
          : h('p', { class: 'ok', text: 'No issues found by the basic checks.' }),
        h('p', { class: 'hint', text: 'These checks cover structure only: ports, protocols, circuit assignment and automation paths. They do not verify wiring, cable sizing or compliance with AS/NZS 3000.' })
      ])
    );
  }

  /* ---------- Rendering ---------- */
  function render() {
    // Remember focus (by data-fk) so tabbing between fields survives the re-render.
    const active = document.activeElement;
    const fk = active && active.dataset ? active.dataset.fk : null;

    index();
    if (ui.sel && (ui.sel.type === 'item' ? !get(ui.sel.id) : !sol().connections.some(c => c.id === ui.sel.id))) ui.sel = null;
    if (ui.pending && !get(ui.pending)) ui.pending = null;
    if (ui.floorId !== 'all' && !app.project.building.floors.some(f => f.id === ui.floorId)) ui.floorId = 'all';
    ui.issues = validate();

    renderToolbar();
    renderSelection();
    renderOverview();
    renderStage();
    renderTabs();
    renderConnectionsTab();
    renderAutomationsTab();
    renderCircuitsTab();
    renderChecksTab();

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

  function onKey(e) {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === 'Escape') { ui.pending = null; ui.tool = 'select'; ui.sel = null; render(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ui.sel && ui.sel.type === 'connection') {
      removeConnection(ui.sel.id);
      e.preventDefault();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    app.init().then(() => {
      // Normalise projects saved before these fields existed.
      app.project.circuits = app.project.circuits || [];
      const S = (app.project.solution = app.project.solution || {});
      S.connections = S.connections || [];
      S.automations = S.automations || [];

      index();
      const removed = prune(), synced = syncLinks();
      if (removed) SHC.toast(`Removed ${removed} reference(s) to deleted items`);
      if (removed || synced) app.changed();
      app.resetHistory();

      const zc = SHC.zoomControl(ui.zoom, z => { ui.zoom = z; applyZoom(); });
$('#tool-hint').before(zc);

// Mouse wheel zoom: steps through the same levels as the zoom control, keeping the point under the cursor fixed.
const wrap = $('.canvas-wrap');
const LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
wrap.addEventListener('wheel', (e) => {
  // Uncomment to require Ctrl, so the plain wheel still scrolls the canvas:
  // if (!e.ctrlKey) return;
  e.preventDefault();
  const i = LEVELS.indexOf(ui.zoom);
  const j = Math.min(LEVELS.length - 1, Math.max(0, i + (e.deltaY < 0 ? 1 : -1)));
  if (j === i) return;
  const r = wrap.getBoundingClientRect();
  const px = e.clientX - r.left, py = e.clientY - r.top;
  const ratio = LEVELS[j] / ui.zoom;
  const sx = wrap.scrollLeft, sy = wrap.scrollTop;
  ui.zoom = LEVELS[j];
  applyZoom();
  zc.querySelector('select').value = String(ui.zoom);   // keep the % list in sync
  wrap.scrollLeft = (sx + px) * ratio - px;
  wrap.scrollTop = (sy + py) * ratio - py;
}, { passive: false });
// Drag-to-pan: hold the left mouse button on empty space and move.
// Dragging on an item or connection keeps its normal click behaviour.
let pan = null, panMoved = false;

wrap.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('[data-id]')) return;
  pan = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
  panMoved = false;
});

window.addEventListener('pointermove', (e) => {
  if (!pan) return;
  const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
  if (!panMoved && Math.hypot(dx, dy) < 4) return;   // small threshold so a plain click is not a drag
  panMoved = true;
  wrap.classList.add('is-panning');
  wrap.scrollLeft = pan.sl - dx;
  wrap.scrollTop = pan.st - dy;
});

window.addEventListener('pointerup', () => {
  pan = null;
  wrap.classList.remove('is-panning');
});

// A drag ends with a click event: swallow it so the selection is not cleared.
$('#stage-svg').addEventListener('click', (e) => {
  if (panMoved) { e.stopImmediatePropagation(); panMoved = false; }
}, true);
      const cf = h('select', { class: 'input', id: 'circuit-filter', 'data-fk': 'circuit-filter', 'aria-label': 'Circuit filter' });
      cf.addEventListener('change', e => { ui.circuitFilter = e.target.value; ui.pending = null; render(); });
      $('#floor-filter').parentElement.append(cf);
      $$('[data-tool]').forEach(b => b.addEventListener('click', () => { ui.tool = b.dataset.tool; ui.pending = null; render(); }));
      $$('[data-tab]').forEach(b => b.addEventListener('click', () => { ui.tab = b.dataset.tab; render(); }));
      $('#floor-filter').addEventListener('change', e => { ui.floorId = e.target.value; ui.pending = null; render(); });
      $('#stage-svg').addEventListener('click', onStageClick);
      document.addEventListener('keydown', onKey);

      app.on('changed', schedule);
      renderLegend();
      render();
    });
  });
})();