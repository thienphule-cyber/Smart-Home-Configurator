/* electrical.js – schematic Electrical View: supply, distribution board, protection devices, L/N/PE wires */
(function () {
  'use strict';
  const SHC = window.SHC, s = SHC.s;
  const ROW_H = 130, COL_W = 120, LEFT = 260, TOP = 110;
  // Zoom = pixels per drawing unit. The canvas scrolls when the drawing is larger than the view.
  let zoom = 1.5, dim = { W: 900, H: 300 };
  const applyZoom = (svg) => {
    svg.style.width = Math.round(dim.W * zoom) + 'px';
    svg.style.height = Math.round(dim.H * zoom) + 'px';
  };
  const fit = (svg, W, H) => {
    dim = { W, H };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    applyZoom(svg);
  };

  const fmtW = (w) => (w >= 1000 ? (w / 1000).toFixed(2) + ' kW' : Math.round(w) + ' W');

  // Load of one circuit over the whole project (all floors). Indicative only.
  function circuitStats(project, c) {
    let watts = 0;
    project.building.floors.forEach(f => f.items.forEach(it => {
      if (it.circuit === c.name) watts += Number.isFinite(it.loadW) ? it.loadW : SHC.getKindConfig(project, it.kind).loadW;
    }));
    const prot = c.protection || {};
    const rating = prot.type && prot.type !== 'None' && Number.isFinite(prot.rating) ? prot.rating : 0;
    return { watts, amps: watts / (c.voltage > 0 ? c.voltage : 230), rating };
  }

  function render(svg, floor, project, app) {
    const sel = app.state.selection;
    svg.replaceChildren();

    // Group items by main circuit name ("" = unassigned, listed last).
    // An item with extra circuits is also drawn (faded) in the row of each extra circuit.
    const groups = {}, ghosts = {};
    floor.items.forEach(it => {
      (groups[it.circuit || ''] = groups[it.circuit || ''] || []).push(it);
      (it.extraCircuits || []).forEach(n => { if (n && n !== it.circuit) (ghosts[n] = ghosts[n] || []).push(it); });
    });
    Object.keys(ghosts).forEach(n => { if (!groups[n]) groups[n] = []; });
    const keys = Object.keys(groups).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
    const rowLen = (k) => groups[k].length + (ghosts[k] || []).length;

    if (!keys.length) {
      fit(svg, 900, 300);
      svg.append(s('text', { x: 450, y: 150, 'text-anchor': 'middle', fill: 'currentColor', 'fill-opacity': 0.6, text: 'No appliances or devices on this floor yet.' }));
      return;
    }

    const maxCols = Math.max(...keys.map(rowLen));
    const W = Math.max(900, LEFT + maxCols * COL_W + 60);
    const H = Math.max(300, TOP + keys.length * ROW_H);
    fit(svg, W, H);

    // Item positions (used for wires and control links)
    const pos = {};
    keys.forEach((k, i) => groups[k].forEach((it, j) => { pos[it.id] = { x: LEFT + j * COL_W, y: TOP + i * ROW_H }; }));

    // Supply source, main switch and distribution board
    const ref = project.circuits[0] || {};
    svg.append(
      s('circle', { cx: 85, cy: 24, r: 12, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
      s('path', { d: 'M78 24q3.5-7 7 0t7 0', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
      s('line', { x1: 85, y1: 36, x2: 85, y2: 50, stroke: 'currentColor', 'stroke-width': 1.5 }),
      s('text', { x: 104, y: 28, 'font-size': 11, fill: 'currentColor', text: 'Supply ' + (ref.voltage || 230) + ' V · ' + (ref.frequency || 50) + ' Hz' }),
      s('rect', { x: 30, y: 50, width: 110, height: H - 80, rx: 4, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
      s('text', { x: 85, y: 70, 'text-anchor': 'middle', 'font-size': 13, fill: 'currentColor', text: 'Distribution board' }),
      s('rect', { x: 50, y: 80, width: 70, height: 22, rx: 3, fill: 'none', stroke: 'currentColor' }),
      s('text', { x: 85, y: 95, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', text: 'Main switch' })
    );

    // Legend
    [['L', 1, ''], ['N', 0.55, ''], ['PE', 0.8, '6 3'], ['Control link', 0.7, '4 4']].forEach(([t, op, dash], i) => {
      const x = W - 440 + i * 100;
      svg.append(
        s('line', { x1: x, y1: 24, x2: x + 22, y2: 24, stroke: 'currentColor', 'stroke-opacity': op, 'stroke-width': 1.5, 'stroke-dasharray': dash || null }),
        s('text', { x: x + 28, y: 28, 'font-size': 11, fill: 'currentColor', text: t })
      );
    });

    // Circuit rows: conductors, protection device, info text
    keys.forEach((k, i) => {
      const y = TOP + i * ROW_H;
      const circ = project.circuits.find(c => c.name === k) || null;
      const cond = (circ && circ.conductors) || {};
      const prot = (circ && circ.protection) || {};
      const cable = (circ && circ.cable) || {};
      const st = circ ? circuitStats(project, circ) : null;
      const level = st && st.rating ? (st.amps > st.rating ? 'over' : st.amps > st.rating * 0.8 ? 'warn' : '') : '';
      const x2 = LEFT + (Math.max(1, rowLen(k)) - 1) * COL_W + 40;

      // Three parallel conductors (L solid, N lighter, PE dashed). A conductor switched off in the circuit is not drawn.
      [['l', 'L', -5, 1, ''], ['n', 'N', 0, 0.55, ''], ['pe', 'PE', 5, 0.8, '6 3']].forEach(([w, key, dy, op, dash]) => {
        if (cond[key] === false) return;
        svg.append(s('line', {
          class: 'wire wire-' + w, x1: 140, y1: y + dy, x2, y2: y + dy,
          stroke: 'currentColor', 'stroke-opacity': op, 'stroke-width': 1.5, 'stroke-dasharray': dash || null
        }));
      });

      // Protection device in line with the wires (red when overloaded, amber above 80%)
      if (prot.type && prot.type !== 'None') {
        const color = level === 'over' ? 'var(--danger)' : level === 'warn' ? 'var(--warn)' : 'currentColor';
        svg.append(
          s('rect', { x: 150, y: y - 14, width: 80, height: 28, rx: 3, 'stroke-width': 1.5, style: `fill:var(--surface,Canvas);stroke:${color}` }),
          s('text', {
            x: 190, y: y + 4, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor',
            text: prot.type.replace(' + ', '+') + (prot.rating ? ' ' + prot.rating + 'A' : '')
          })
        );
        if (/RCD|RCBO/.test(prot.type) && prot.rcdMa) {
          svg.append(s('text', { x: 190, y: y + 27, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', 'fill-opacity': 0.7, text: prot.rcdMa + ' mA' }));
        }
      }

      // Info lines: name, load and current, then voltage and cable
      let line1 = (k || 'Unassigned') + ' (' + groups[k].length + ')';
      if (st) line1 += ' · ' + fmtW(st.watts) + ' · ' + st.amps.toFixed(1) + ' A' + (st.rating ? ' / ' + st.rating + ' A' : '');
      const parts = [];
      if (circ) parts.push((circ.voltage || 230) + ' V · ' + (circ.frequency || 50) + ' Hz');
      if (cable.size) parts.push((cable.type ? cable.type + ' ' : '') + cable.size + ' mm²' + (cable.length ? ' · ' + cable.length + ' m' : ''));
      svg.append(s('text', { class: 'circuit-label', x: 150, y: y - 40, 'font-size': 12, fill: 'currentColor', text: line1 }));
      if (parts.length) {
        svg.append(s('text', { x: 150, y: y - 27, 'font-size': 11, fill: 'currentColor', 'fill-opacity': 0.7, text: parts.join(' · ') }));
      }
    });

    // Control links as orthogonal lines: up to a lane above the row, across, then down.
let li = 0;
floor.items.forEach(it => (it.links || []).forEach(tid => {
  const a = pos[it.id], b = pos[tid];
  if (!a || !b) return;
  const lane = Math.min(a.y, b.y) - 50 - (li++ % 4) * 6;   // spread parallel links
  svg.append(s('path', {
    class: 'link', fill: 'none', stroke: 'currentColor', 'stroke-dasharray': '4 4', 'stroke-opacity': 0.7,
    'stroke-linejoin': 'round', d: `M${a.x} ${a.y - 20} V${lane} H${b.x} V${b.y - 20}`
  }));
}));

    // Items on top of wires, with their zone name underneath
    floor.items.forEach(it => {
      const p = pos[it.id], z = floor.zones.find(o => o.id === it.zoneId);
      const node = SHC.itemNode(it, !!(sel && sel.type === 'item' && sel.id === it.id), p.x, p.y, 0);
      if (z) node.append(s('text', { y: 50, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor', 'fill-opacity': 0.7, text: z.name }));
      svg.append(node);
    });

    keys.forEach((k, i) => (ghosts[k] || []).forEach((it, j) => {
      const x = LEFT + (groups[k].length + j) * COL_W, y = TOP + i * ROW_H;
      const z = floor.zones.find(o => o.id === it.zoneId);
      const node = SHC.itemNode(it, !!(sel && sel.type === 'item' && sel.id === it.id), x, y, 0);
      node.setAttribute('opacity', '0.55');
      if (z) node.append(s('text', { y: 50, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor', 'fill-opacity': 0.7, text: z.name }));
      node.append(s('text', { y: 63, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', 'fill-opacity': 0.7, text: 'shared · main ' + (it.circuit || 'none') }));
      svg.append(node);
    }));
  }

 function mount(svg, app) {
  const wrap = svg.parentElement;   // .canvas-wrap is the scrolling container
  const LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

  svg.addEventListener('click', (e) => {
    if (app.state.view !== 'electrical') return;
    const hit = e.target.closest('[data-id]');
    app.setState({ selection: hit ? { type: 'item', id: hit.dataset.id } : null });
  });

  // Wheel zoom (Electrical view only), keeping the point under the cursor fixed.
  wrap.addEventListener('wheel', (e) => {
    if (app.state.view !== 'electrical') return;
    e.preventDefault();
    const i = LEVELS.indexOf(zoom);
    const j = Math.min(LEVELS.length - 1, Math.max(0, (i < 0 ? 4 : i) + (e.deltaY < 0 ? 1 : -1)));
    if (LEVELS[j] === zoom) return;
    const r = wrap.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const ratio = LEVELS[j] / zoom, sx = wrap.scrollLeft, sy = wrap.scrollTop;
    zoom = LEVELS[j];
    applyZoom(svg);
    wrap.scrollLeft = (sx + px) * ratio - px;
    wrap.scrollTop = (sy + py) * ratio - py;
    if (SHC.electrical.onZoom) SHC.electrical.onZoom(zoom);   // keep the % list in sync
  }, { passive: false });

  // Drag to pan on empty space.
  let pan = null, moved = false;
  wrap.addEventListener('pointerdown', (e) => {
    if (app.state.view !== 'electrical' || e.button !== 0 || e.target.closest('[data-id]')) return;
    pan = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
    moved = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!pan) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    wrap.classList.add('is-panning');
    wrap.scrollLeft = pan.sl - dx;
    wrap.scrollTop = pan.st - dy;
  });
  window.addEventListener('pointerup', () => { pan = null; wrap.classList.remove('is-panning'); });

  // A drag ends with a click: swallow it so the selection is not cleared.
  svg.addEventListener('click', (e) => {
    if (moved) { e.stopImmediatePropagation(); moved = false; }
  }, true);
}

  SHC.electrical = {
  render, mount,
  onZoom: null,
  getZoom: () => zoom,
  setZoom: (svg, z) => { zoom = z; applyZoom(svg); }
};
})();