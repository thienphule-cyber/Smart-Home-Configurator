/* navigation.js – highlights the current page in the main nav */
document.addEventListener('DOMContentLoaded', () => {
  const page = location.pathname.split('/').pop() || 'index.html';
  window.SHC.$$('[data-nav]').forEach(a => {
    const active = a.getAttribute('data-nav') === page;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
});

/* Show the current project name in the header on every page. */
(function () {
  const SHC = window.SHC, app = SHC.app;
  function show() {
    const status = SHC.$('#save-status'), nav = SHC.$('[data-nav="projects.html"]');
    if (!status || !nav || !app.project) return;
    let el = SHC.$('#project-name');
    if (!el) {
      el = SHC.h('a', { id: 'project-name', class: 'save-status', title: 'Switch project' });
      el.style.marginLeft = 'auto';
      el.style.marginRight = '12px';
      status.style.marginLeft = '0';
      status.before(el);
    }
    el.href = nav.getAttribute('href');
    el.textContent = 'Project: ' + app.project.name;
  }
  app.on('project', show);
  app.on('changed', show);
})();

/* Undo / redo buttons in the header (editor pages only). */
(function () {
  const SHC = window.SHC, app = SHC.app, h = SHC.h;
  const pages = ['page-building', 'page-solutions', 'page-configuration'];
  if (!pages.some(c => document.body.classList.contains(c))) return;

  const undo = h('button', { class: 'btn btn-sm', type: 'button', title: 'Undo (Ctrl+Z)', text: '↶ Undo', onclick: () => app.undo() });
  const redo = h('button', { class: 'btn btn-sm', type: 'button', title: 'Redo (Ctrl+Y)', text: '↷ Redo', onclick: () => app.redo() });
  const refresh = () => { undo.disabled = !app.canUndo(); redo.disabled = !app.canRedo(); };

  app.on('project', () => {
    const status = SHC.$('#save-status');
    if (status) status.before(undo, redo);
    refresh();
  });
  app.on('changed', refresh);
})();

/* Collapsible panels for Building and Solutions.
   Collapsed left panel = appliance list, collapsed right panel = device list, collapsed bar = toolbar hidden. */
(function () {
  const SHC = window.SHC, app = SHC.app, h = SHC.h, s = SHC.s;
  const cls = document.body.classList;
  if (!cls.contains('page-building') && !cls.contains('page-solutions')) return;

  const KEY = 'shc-panels';
  let st = { left: false, right: false, bar: false };
  try { st = Object.assign(st, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { /* storage unavailable */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* ignore */ } };

  // Item counts per kind over the whole project (multiplied by the units of each floor plan), for one group.
  function counts(group) {
    const n = {};
    app.project.building.floors.forEach(f => {
      const m = SHC.floorQty(app.project, f);
      f.items.forEach(it => {
        const meta = SHC.catalog[it.kind];
        if (meta && meta.group === group) n[it.kind] = (n[it.kind] || 0) + m;
      });
    });
    return n;
  }

  const symbol = (kind) => s('svg', { viewBox: '-16 -16 32 32', width: 24, height: 24, 'aria-hidden': 'true' }, [SHC.symbol(kind)]);

  // One summary line: code (or type name when no code), symbol, extra info and count.
  function row(kind, count, note) {
    const c = SHC.getKindConfig(app.project, kind);
    const name = c.code || SHC.catalog[kind].label;
    const extra = [c.code ? SHC.catalog[kind].label : '', c.brand, note].filter(Boolean).join(' · ');
    return h('li', { class: 'summary-row' }, [
      h('span', { class: 'sum-name' }, [
        symbol(kind),
        h('span', { text: name }),
        extra ? h('span', { class: 'hint', text: extra }) : null
      ]),
      h('strong', { text: String(count) })
    ]);
  }

  // Appliances grouped by category; the subcategory is shown next to each type.
  function applianceList() {
    const n = counts('appliance'), byCat = {};
    Object.keys(n).forEach(k => {
      const c = SHC.getKindConfig(app.project, k);
      (byCat[c.category] = byCat[c.category] || []).push({ k, sub: c.sub });
    });
    const cats = Object.keys(byCat).sort();
    if (!cats.length) return [h('p', { class: 'empty', text: 'No appliances yet.' })];
    return cats.map(cat => h('div', {}, [
      h('h3', { class: 'subsection-title', text: cat }),
      h('ul', { class: 'summary' }, byCat[cat]
        .sort((a, b) => a.sub.localeCompare(b.sub))
        .map(x => row(x.k, n[x.k], x.sub)))
    ]));
  }

  // Devices: type name (used as the device code), symbol and count.
  function deviceList() {
    const n = counts('device');
    const kinds = Object.keys(n).sort((a, b) => SHC.catalog[a].label.localeCompare(SHC.catalog[b].label));
    if (!kinds.length) return [h('p', { class: 'empty', text: 'No devices yet.' })];
    return [h('ul', { class: 'summary' }, kinds.map(k => row(k, n[k], '')))];
  }

  // Adds the arrow bar and the summary box to a side panel. Returns a function that redraws it.
  function setupPanel(panel, side) {
    const title = side === 'left' ? 'Appliances' : 'Devices';
    const btn = h('button', { class: 'icon-btn panel-toggle', type: 'button' });
    const label = h('span', { class: 'panel-title' });
    const bar = h('div', { class: 'panel-bar' }, side === 'left' ? [label, btn] : [btn, label]);
    const summary = h('div', { class: 'panel-summary' });
    panel.prepend(bar);
    panel.append(summary);

    const apply = () => {
      const on = st[side];
      panel.classList.toggle('is-collapsed', on);
      btn.textContent = (side === 'left') === on ? '▶' : '◀';
      btn.setAttribute('aria-expanded', String(!on));
      btn.setAttribute('aria-label', (on ? 'Show' : 'Hide') + ' editing panel');
      label.textContent = on ? title : 'Edit panel';
      if (on) summary.replaceChildren(...(side === 'left' ? applianceList() : deviceList()));
    };
    btn.addEventListener('click', () => { st[side] = !st[side]; save(); apply(); });
    return apply;
  }

  // Arrow button that hides the toolbar (and the palette on Building).
  function setupStage(stage) {
    const btn = h('button', { class: 'btn btn-sm', type: 'button' });
    stage.prepend(h('div', { class: 'stage-bar' }, [btn]));
    const apply = () => {
      stage.classList.toggle('is-collapsed', st.bar);
      btn.textContent = (st.bar ? '▼' : '▲') + ' Toolbar';
      btn.setAttribute('aria-expanded', String(!st.bar));
    };
    btn.addEventListener('click', () => { st.bar = !st.bar; save(); apply(); });
    return apply;
  }

  let started = false, refresh = () => {};
  app.on('project', () => {
    if (started) return;
    started = true;
    const left = setupPanel(SHC.$('.panel-left'), 'left');
    const right = setupPanel(SHC.$('.panel-right'), 'right');
    const bar = setupStage(SHC.$('.stage'));
    refresh = () => { left(); right(); };
    left(); right(); bar();
  });
  app.on('changed', () => refresh());   // keep the lists up to date while collapsed
})();