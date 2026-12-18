/* building.js – page controller: floors, zones, toolbar, inspector, summaries */
(function () {
  'use strict';
  const SHC = window.SHC, app = SHC.app, { $, $$, h } = SHC;
  const building = (SHC.building = {});

  building.selected = () => {
    const s = app.state.selection, f = app.floor();
    if (!s) return null;
    return (s.type === 'item' ? f.items : f.zones).find(o => o.id === s.id) || null;
  };

  /* ---------- Floors ---------- */
  function addFloor() {
    const floors = app.project.building.floors;
    const name = window.prompt('Floor name', 'Floorplan ' + (floors.length + 1));
    if (name === null) return;
    const f = app.createFloor(name.trim() || 'Floorplan ' + (floors.length + 1));
    floors.push(f);
    app.state.floorId = f.id;
    app.state.selection = null;
    app.changed();
  }
  function renameFloor(f) {
    const name = window.prompt('Rename floor', f.name);
    if (name === null || !name.trim()) return;
    f.name = name.trim();
    app.changed();
  }
  function deleteFloor(f) {
    const floors = app.project.building.floors;
    if (floors.length < 2) return SHC.toast('A building needs at least one floor');
    if (!window.confirm(`Delete "${f.name}" and everything on it?`)) return;
    app.project.building.floors = floors.filter(x => x.id !== f.id);
    app.project.building.levels.forEach(l => { l.units = l.units.filter(u => u.floorId !== f.id); });
    app.state.floorId = app.project.building.floors[0].id;
    app.state.selection = null;
    app.changed();
  }

    /* ---------- Zones ---------- */
  function renameZone(z) {
    const name = window.prompt('Rename zone', z.name);
    if (name === null || !name.trim()) return;
    z.name = name.trim();
    app.changed();
  }

  /* ---------- Levels & units ---------- */
  const levels = () => app.project.building.levels;

  function addLevel() {
    const name = window.prompt('Level name', 'Level ' + (levels().length + 1));
    if (name === null || !name.trim()) return;
    levels().push({ id: SHC.uid('lvl'), name: name.trim(), units: [] });
    app.changed();
  }
  function renameLevel(l) {
    const name = window.prompt('Rename level', l.name);
    if (name === null || !name.trim()) return;
    l.name = name.trim();
    app.changed();
  }
  function deleteLevel(l) {
    if (!window.confirm(`Delete "${l.name}" and its ${l.units.length} unit(s)? The floor plans are kept.`)) return;
    app.project.building.levels = levels().filter(x => x.id !== l.id);
    app.changed();
  }
    const allUnits = () => levels().flatMap(l => l.units);
  // Unit names become the prefix of exported item IDs, so they must be unique.
  const unitNameTaken = (name, except) => allUnits().some(u => u !== except && u.name.toLowerCase() === name.toLowerCase());

  // Adds one or more units to a level. They all share the floor plan that is selected now.
  function addUnits(l) {
    const f = app.floor();
    const name = window.prompt(`Unit name (floor plan: ${f.name})`, 'Unit');
    if (name === null || !name.trim()) return;
    const q = window.prompt('How many identical units?', '1');
    if (q === null) return;
    const n = Math.min(500, Math.max(1, Math.round(Number(q)) || 1));
    const names = Array.from({ length: n }, (_, i) => (n > 1 ? `${name.trim()} ${i + 1}` : name.trim()));
    if (names.some(x => unitNameTaken(x))) return SHC.toast('A unit with that name already exists. Use a different name.');
    names.forEach(nm => l.units.push({ id: SHC.uid('unt'), name: nm, floorId: f.id }));
    app.changed();
  }
  function renameUnit(u) {
    const name = window.prompt('Rename unit', u.name);
    if (name === null || !name.trim()) return;
    if (unitNameTaken(name.trim(), u)) return SHC.toast('A unit with that name already exists');
    u.name = name.trim();
    app.changed();
  }
  function deleteUnit(l, u) {
    l.units = l.units.filter(x => x.id !== u.id);
    app.changed();
  }
  // Point a unit at the floor plan that is selected now.
  function useSelectedPlan(u) {
    u.floorId = app.floor().id;
    app.changed();
  }

  // Deep copy of a floor plan with new ids and new item IDs. Connections inside the plan are copied too.
  // Automations are not copied.
  function cloneFloor(f) {
    const b = app.project.building, S = app.project.solution;
    const copy = JSON.parse(JSON.stringify(f));
    copy.id = SHC.uid('flr');
    copy.name = f.name + ' (copy)';
    const zmap = {}, imap = {};
    copy.zones.forEach(z => { const old = z.id; z.id = SHC.uid('zon'); zmap[old] = z.id; });
    copy.items.forEach(it => { const old = it.id; it.id = SHC.uid('itm'); imap[old] = it.id; it.tag = ''; });
    copy.items.forEach(it => {
      it.zoneId = it.zoneId ? (zmap[it.zoneId] || null) : null;
      if (Array.isArray(it.links)) it.links = it.links.map(id => imap[id]).filter(Boolean);
    });
    b.floors.push(copy);
    copy.items.forEach(it => { it.tag = SHC.nextTag(app.project, it.kind); });
    S.connections.filter(c => imap[c.from] && imap[c.to]).forEach(c => {
      S.connections.push(Object.assign({}, c, { id: SHC.uid('con'), from: imap[c.from], to: imap[c.to] }));
    });
    return copy;
  }
  function duplicateFloor(f) {
    const copy = cloneFloor(f);
    app.state.floorId = copy.id;
    app.state.selection = null;
    app.changed();
  }
  // New unit in the same level, with its own copy of the floor plan.
  function duplicateUnit(l, u) {
    const f = app.project.building.floors.find(x => x.id === u.floorId);
    if (!f) return;
    const name = window.prompt('Name of the new unit (it gets its own copy of the floor plan)', u.name + ' (copy)');
    if (name === null || !name.trim()) return;
    if (unitNameTaken(name.trim())) return SHC.toast('A unit with that name already exists');
    const copy = cloneFloor(f);
    copy.name = name.trim();
    l.units.splice(l.units.indexOf(u) + 1, 0, { id: SHC.uid('unt'), name: name.trim(), floorId: copy.id });
    app.changed();
  }

  /* ---------- Floorplan image ---------- */
  function importImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return SHC.toast('Please use a JPG, PNG or WebP image');
    SHC.readAsDataURL(file).then(url => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));   // cap working size
        const f = app.floor();
        f.image = url;
        f.w = Math.round(img.naturalWidth * k);
        f.h = Math.round(img.naturalHeight * k);
        app.changed();
      };
      img.onerror = () => SHC.toast('Could not read that image');
      img.src = url;
    });
  }

  /* ---------- Selection actions ---------- */
  function deleteSelected() {
    const s = app.state.selection, f = app.floor();
    if (!s) return;
    if (s.type === 'item') f.items = f.items.filter(i => i.id !== s.id);
    else { f.zones = f.zones.filter(z => z.id !== s.id); SHC.assignZones(f); }
    app.state.selection = null;
    app.changed();
  }
  function rotateSelected() {
    const o = building.selected();
    if (!o || app.state.selection.type !== 'item') return;
    o.rot = ((o.rot || 0) + 15) % 360;
    app.changed();
  }
  function duplicateSelected() {
    const s = app.state.selection, f = app.floor();
    if (!s || s.type !== 'item') return SHC.toast('Select an item first');
    const src = f.items.find(i => i.id === s.id);
    if (!src) return;
    const copy = SHC.duplicateItem(f, src);
    app.state.selection = { type: 'item', id: copy.id };
    app.changed();
  }
  function onKey(e) {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.ctrlKey || e.metaKey) {
      // Ctrl+D = duplicate. Undo/redo (Ctrl+Z / Ctrl+Y) are handled in app.js.
      if (e.key === 'd' || e.key === 'D') { e.preventDefault(); duplicateSelected(); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelected(); e.preventDefault(); }
    else if (e.key === 'r' || e.key === 'R') rotateSelected();
    else if (e.key === 'Escape') app.setState({ tool: 'select', placeKind: null, selection: null });
  }

  /* ---------- Form helpers ---------- */
  function field(label, value, onChange, opts = {}) {
    const input = h('input', {
      class: 'input', type: opts.type || 'text', value, step: opts.step, list: opts.list, readonly: !!opts.readonly,
      onchange: (e) => {
        if (!onChange) return;
        if (opts.type === 'number') { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(n); }
        else onChange(e.target.value);
      }
    });
    return h('label', { class: 'field' }, [h('span', { class: 'field-label', text: label }), input]);
  }
  function selectField(label, value, options, onChange) {
    return h('label', { class: 'field' }, [
      h('span', { class: 'field-label', text: label }),
      h('select', { class: 'input', onchange: e => onChange(e.target.value) },
        options.map(o => h('option', { value: o, selected: o === value, text: o })))
    ]);
  }

  /* ---------- Rendering ---------- */
  function renderStructure() {
    const b = app.project.building, cur = app.floor(), sel = app.state.selection;
    $('#building-name').value = b.name;

    const fl = $('#floor-list'); fl.replaceChildren();
    b.floors.forEach(f => fl.append(h('li', { class: 'list-row' + (f.id === cur.id ? ' is-active' : '') }, [
      h('button', { class: 'list-main', type: 'button', text: f.name, onclick: () => app.setState({ floorId: f.id, selection: null }) }),
      h('span', { class: 'badge', title: 'Items × units using this floor plan', text: SHC.fmtMul(f.items.length, SHC.floorQty(app.project, f)) }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Rename floor', title: 'Rename', text: '✎', onclick: () => renameFloor(f) }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Duplicate floor', title: 'Duplicate floor plan', text: '⧉', onclick: () => duplicateFloor(f) }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete floor', title: 'Delete', text: '✕', onclick: () => deleteFloor(f) })
    ])));

    const zl = $('#zone-list'); zl.replaceChildren();
    if (!cur.zones.length) zl.append(h('li', { class: 'empty', text: 'No zones yet' }));
    cur.zones.forEach(z => zl.append(h('li', { class: 'list-row' + (sel && sel.id === z.id ? ' is-active' : '') }, [
      h('button', { class: 'list-main', type: 'button', text: z.name, onclick: () => app.setState({ selection: { type: 'zone', id: z.id } }) }),
      h('span', { class: 'badge', text: z.type }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Rename zone', title: 'Rename', text: '✎', onclick: () => renameZone(z) })
    ])));
    const lv = $('#level-list'); lv.replaceChildren();
    if (!b.levels.length) lv.append(h('p', { class: 'empty', text: 'No levels yet' }));
    b.levels.forEach(l => {
      const rows = l.units.map(u => {
        const pl = b.floors.find(x => x.id === u.floorId);
        return h('li', { class: 'list-row' + (pl && pl.id === cur.id ? ' is-active' : '') }, [
          h('button', {
            class: 'list-main', type: 'button', text: `${u.name} · ${pl ? pl.name : '?'}`,
            onclick: () => app.setState({ floorId: u.floorId, selection: null })
          }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Use selected floor plan', title: 'Use selected floor plan', text: '⇄', onclick: () => useSelectedPlan(u) }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Rename unit', title: 'Rename', text: '✎', onclick: () => renameUnit(u) }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Copy unit with its own floor plan', title: 'Copy unit (own floor plan)', text: '⧉', onclick: () => duplicateUnit(l, u) }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete unit', title: 'Delete', text: '✕', onclick: () => deleteUnit(l, u) })
        ]);
      });
      lv.append(h('div', { style: 'margin-bottom:14px' }, [
        h('div', { class: 'panel-head', style: 'margin-bottom:6px' }, [
          h('h3', { class: 'subsection-title', style: 'margin:0', text: `${l.name} (${l.units.length})` }),
          h('div', { class: 'toolbar-group' }, [
            h('button', { class: 'btn btn-sm', type: 'button', text: 'Add unit', onclick: () => addUnits(l) }),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Rename level', title: 'Rename level', text: '✎', onclick: () => renameLevel(l) }),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete level', title: 'Delete level', text: '✕', onclick: () => deleteLevel(l) })
          ])
        ]),
        rows.length ? h('ul', { class: 'list' }, rows) : h('p', { class: 'empty', text: 'No units yet' })
      ]));
    });
  }

  function renderSummary() {
    const f = app.floor(), m = SHC.floorQty(app.project, f);
    [['appliance', '#summary-appliances'], ['device', '#summary-devices']].forEach(([group, sel]) => {
      const ul = $(sel); ul.replaceChildren();
      const counts = {};
      f.items.forEach(it => { if (SHC.catalog[it.kind].group === group) counts[it.kind] = (counts[it.kind] || 0) + 1; });
      const kinds = Object.keys(counts);
      if (!kinds.length) return ul.append(h('li', { class: 'empty', text: 'None yet' }));
      kinds.forEach(k => ul.append(h('li', { class: 'summary-row' }, [
        h('span', { text: SHC.catalog[k].label }), h('strong', { text: SHC.fmtMul(counts[k], m) })
      ])));
    });
  }

  function renderInspector() {
    const box = $('#inspector'); box.replaceChildren();
    const o = building.selected(), s = app.state.selection;
    if (!o) return box.append(h('p', { class: 'hint', text: 'Select an item or zone to edit it.' }));

    const f = app.floor();
    const set = (key, v) => {
      o[key] = (key === 'w' || key === 'h') ? Math.max(20, v) : v;
      if (['x', 'y', 'w', 'h'].includes(key)) SHC.assignZones(f);
      app.changed();
    };
    const num = (label, key, step) => field(label, o[key], v => set(key, v), { type: 'number', step });

    if (s.type === 'item') {
      const zone = f.zones.find(z => z.id === o.zoneId);
      const ctl = SHC.isController(app.project, o.kind);
      const cfg = SHC.getKindConfig(app.project, o.kind);
      box.append(
        field('Type', SHC.catalog[o.kind].label, null, { readonly: true }),
        field('ID', o.tag, v => {
          const t = v.trim();
          const taken = app.project.building.floors.some(fl => fl.items.some(i => i !== o && i.tag === t));
          if (!t) { SHC.toast('ID is required'); return building.render(); }
          if (taken) { SHC.toast('That ID is already used'); return building.render(); }
          set('tag', t);
        }),
        field('Category', cfg.category, null, { readonly: true }),
        field('Subcategory', cfg.sub, null, { readonly: true }),
        field('Label', o.label, v => set('label', v.trim() || o.label)),
        // Circuit names come from project.circuits (managed on the Configuration page).
        field('Circuit', o.circuit, v => set('circuit', v.trim()), { list: 'circuit-options' }),
        field('Also on circuits (comma separated)', (o.extraCircuits || []).join(', '), v => {
          const list = v.split(',').map(x => x.trim()).filter((x, i, a) => x && a.indexOf(x) === i && x !== o.circuit);
          if (list.length) o.extraCircuits = list; else delete o.extraCircuits;
          app.changed();
        }),
        h('datalist', { id: 'circuit-options' }, (app.project.circuits || []).map(c => h('option', { value: c.name || c.id }))),
        (ctl ? [
          field('Platform', o.platform || '', v => set('platform', v.trim()), { list: 'platform-options' }),
          h('datalist', { id: 'platform-options' }, SHC.platformNames(app.project).map(n => h('option', { value: n })))
        ] : []),
        num('Rotation (°)', 'rot', 15), num('X', 'x', 10), num('Y', 'y', 10),
        field('Zone', zone ? zone.name : 'None', null, { readonly: true })
      );
    } else {
      box.append(
        field('Name', o.name, v => set('name', v.trim() || o.name)),
        selectField('Type', o.type, ['room', 'area', 'custom'], v => set('type', v)),
        field('Points', o.pts.length, null, { readonly: true }),
        h('p', { class: 'hint', text: 'Drag the shape to move it, drag a dot to reshape it, double-click a dot to remove it.' })
      );
    }
  }

  function renderToolbar() {
    const st = app.state;
    $$('[data-view]').forEach(b => b.classList.toggle('is-active', b.dataset.view === st.view));
    $$('[data-tool]').forEach(b => b.classList.toggle('is-active', b.dataset.tool === st.tool));
    $$('[data-kind]').forEach(b => b.classList.toggle('is-active', st.tool === 'place' && b.dataset.kind === st.placeKind));
    // Add `[hidden]{display:none!important}` in CSS so flex/grid groups hide correctly.
    $$('[data-only="floorplan"]').forEach(el => { el.hidden = st.view !== 'floorplan'; });
    $$('[data-only="electrical"]').forEach(el => { el.hidden = st.view !== 'electrical'; });
    const fl = app.floor();
    $('#symbol-scale').value = String(fl.symbolScale || 1);
    $('#btn-labels').classList.toggle('is-active', fl.showLabels !== false);
  }

  function renderStage() {
    const svg = $('#stage-svg'), st = app.state, f = app.floor();
    svg.dataset.view = st.view;
    svg.dataset.tool = st.tool;
    if (st.view === 'floorplan') {
      svg.style.width = '';    // floorplan fits the canvas; the Electrical view sets its own size
      svg.style.height = '';
      SHC.floorplan.render(svg, f, app);
    } else SHC.electrical.render(svg, f, app.project, app);
  }

  building.render = () => { renderStructure(); renderSummary(); renderInspector(); renderToolbar(); renderStage(); };

    function buildPalette() {
    const box = $('#palette');
    box.replaceChildren();
    // Floorplan shows appliances only; devices appear in the Electrical and Solutions views.
    const tree = {};   // { category: { sub: [kind, ...] } }
    Object.keys(SHC.catalog).filter(k => SHC.catalog[k].group === 'appliance').forEach(k => {
      const c = SHC.getKindConfig(app.project, k);
      const cat = (tree[c.category] = tree[c.category] || {});
      (cat[c.sub] = cat[c.sub] || []).push(k);
    });

    Object.keys(tree).sort().forEach(category => {
      const row = h('div', { class: 'palette-group', role: 'group', 'aria-label': category }, [
        h('span', { class: 'palette-title', text: category })
      ]);
      Object.keys(tree[category]).sort().forEach(sub => {
        row.append(h('span', {
          class: 'palette-title', style: 'margin-left:6px;opacity:.6;font-weight:500;text-transform:none', text: sub
        }));
        tree[category][sub].forEach(k => {
          row.append(h('button', {
            class: 'palette-btn', type: 'button', 'data-kind': k,
            title: `Place ${SHC.catalog[k].label} (${category} › ${sub})`,
            onclick: () => app.setState({ tool: 'place', placeKind: k })
          }, [
            SHC.s('svg', { viewBox: '-16 -16 32 32', width: 24, height: 24, 'aria-hidden': 'true' }, [SHC.symbol(k)]),
            h('span', { text: SHC.catalog[k].label })
          ]));
        });
      });
      box.append(row);
    });
  }

  building.init = () => {
    buildPalette();
    $$('[data-view]').forEach(b => b.addEventListener('click', () => app.setState({ view: b.dataset.view })));
    $$('[data-tool]').forEach(b => b.addEventListener('click', () => app.setState({ tool: b.dataset.tool, placeKind: null })));

    $('#btn-add-floor').addEventListener('click', addFloor);
    $('#btn-add-level').addEventListener('click', addLevel);
    $('#btn-rotate').addEventListener('click', rotateSelected);
    $('#btn-delete').addEventListener('click', deleteSelected);
    const dup = $('#btn-duplicate');
    if (dup) dup.addEventListener('click', duplicateSelected);
    $('#btn-clear-image').addEventListener('click', () => { app.floor().image = null; app.changed(); });
    $('#symbol-scale').addEventListener('change', e => {
  app.floor().symbolScale = Number(e.target.value);
  app.changed();
});
$('#btn-labels').addEventListener('click', () => {
  const f = app.floor();
  f.showLabels = f.showLabels === false;   // false -> true, anything else -> false
  app.changed();
});
    $('#building-name').addEventListener('change', e => {
      app.project.building.name = e.target.value.trim() || 'Building';
      app.changed();
    });
    $('#floorplan-file').addEventListener('change', e => {
      const file = e.target.files[0];
      if (file) importImage(file);
      e.target.value = '';
    });
    document.addEventListener('keydown', onKey);

    SHC.floorplan.mount($('#stage-svg'), app);
    // Floorplan zoom control (the Electrical view keeps its own one below).
const fz = SHC.zoomControl(1, z => SHC.floorplan.setZoom($('#stage-svg'), app.floor(), z));
fz.dataset.only = 'floorplan';
$('.toolbar').append(fz);
    const zc = SHC.zoomControl(SHC.electrical.getZoom(), z => SHC.electrical.setZoom($('#stage-svg'), z));
    zc.dataset.only = 'electrical';
    SHC.electrical.onZoom = z => { zc.querySelector('select').value = String(z); };
    $('.toolbar').append(zc);
    SHC.electrical.mount($('#stage-svg'), app);
    app.on('state', building.render);
    app.on('changed', building.render);
    building.render();
  };

  document.addEventListener('DOMContentLoaded', () => app.init().then(building.init));
})();