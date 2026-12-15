/* floorplan.js – SVG floorplan editor: image, polygon zones, appliances, rotate/vertex handles, zoom & pan */
(function () {
  'use strict';
  const SHC = window.SHC, s = SHC.s;

  // Floorplan shows appliances only; devices appear in the Electrical and Solutions views.
  const isAppliance = (it) => !!SHC.catalog[it.kind] && SHC.catalog[it.kind].group === 'appliance';

  // Per-floor view (zoom + pan), kept in memory only.
  const views = {};
  const viewOf = (f) => views[f.id] || (views[f.id] = { x: 0, y: 0, k: 1 });
  const applyView = (svg, f) => {
    const v = viewOf(f);
    svg.setAttribute('viewBox', `${v.x} ${v.y} ${f.w / v.k} ${f.h / v.k}`);
  };

  // Zone being drawn: { floorId, pts: [[x, y], ...], cur: [x, y] | null }. Kept in memory only.
  let draft = null;
  const toStr = (pts) => pts.map(p => p[0] + ',' + p[1]).join(' ');
  const center = (pts) => [
    pts.reduce((a, p) => a + p[0], 0) / pts.length,
    pts.reduce((a, p) => a + p[1], 0) / pts.length
  ];

  // Draws (or clears) the zone being drawn, including a line that follows the cursor.
  function drawDraft(svg) {
    const old = svg.querySelector('.fp-draft-layer');
    if (old) old.remove();
    if (!draft || !draft.pts.length) return;
    const pts = draft.cur ? draft.pts.concat([draft.cur]) : draft.pts;
    svg.append(s('g', { class: 'fp-draft-layer', 'pointer-events': 'none' }, [
      s('polygon', { class: 'fp-draft', points: toStr(pts), stroke: 'currentColor', 'stroke-dasharray': '4 3' })
    ].concat(draft.pts.map((p, i) => s('circle', {
      cx: p[0], cy: p[1], r: i === 0 ? 7 : 4,
      style: 'fill:var(--accent);stroke:var(--bg);stroke-width:1.5'
    })))));
  }

  function render(svg, floor, app) {
    const sel = app.state.selection;
    if (app.state.tool !== 'zone' || (draft && draft.floorId !== floor.id)) draft = null;
    applyView(svg, floor);
    svg.replaceChildren();

    svg.append(
      s('defs', {}, [s('pattern', { id: 'fp-grid', width: 50, height: 50, patternUnits: 'userSpaceOnUse' }, [
        s('path', { d: 'M50 0H0V50', fill: 'none', stroke: 'currentColor', 'stroke-opacity': 0.12 })
      ])]),
      s('rect', { class: 'fp-bg', width: floor.w, height: floor.h, fill: 'url(#fp-grid)' })
    );

    if (floor.image) {
      svg.append(s('image', { class: 'fp-image', href: floor.image, width: floor.w, height: floor.h, preserveAspectRatio: 'none' }));
    }

    floor.zones.forEach(z => {
      const on = !!(sel && sel.type === 'zone' && sel.id === z.id);
      const c = center(z.pts);
      svg.append(s('g', { class: 'fp-zone' + (on ? ' is-selected' : ''), 'data-type': 'zone', 'data-id': z.id }, [
        s('polygon', {
          points: toStr(z.pts), fill: 'currentColor', 'fill-opacity': on ? 0.14 : 0.06,
          stroke: 'currentColor', 'stroke-width': on ? 2 : 1, 'stroke-dasharray': '6 4', 'stroke-linejoin': 'round'
        }),
        s('text', { class: 'fp-zone-label', x: c[0], y: c[1], 'text-anchor': 'middle', 'font-size': 14, fill: 'currentColor', text: z.name })
      ]));
    });

    const symScale = floor.symbolScale || 1, showLabels = floor.showLabels !== false;
floor.items.filter(isAppliance).forEach(it => {
  const on = !!(sel && sel.type === 'item' && sel.id === it.id);
  svg.append(SHC.itemNode(it, on, it.x, it.y, it.rot, { scale: symScale, labels: showLabels }));
});

    // Handles (select tool only): rotate dial for an appliance, one dot per vertex for a zone.
    if (app.state.tool === 'select' && sel && sel.type === 'item') {
      const it = floor.items.find(i => i.id === sel.id);
      if (it && isAppliance(it)) {
  const k = floor.symbolScale || 1;   // keep the handle outside the scaled symbol
  const a = (it.rot || 0) * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a);
  svg.append(s('g', { class: 'fp-handle', 'data-handle': 'rotate', 'data-id': it.id, style: 'cursor:grab' }, [
    s('line', {
      x1: it.x + 25 * k * sn, y1: it.y - 25 * k * cs, x2: it.x + 42 * k * sn, y2: it.y - 42 * k * cs,
      stroke: 'currentColor', 'stroke-opacity': 0.6, 'pointer-events': 'none'
    }),
    s('circle', { cx: it.x + 42 * k * sn, cy: it.y - 42 * k * cs, r: 7, style: 'fill:var(--accent);stroke:var(--bg);stroke-width:2' })
  ]));
}
    } else if (app.state.tool === 'select' && sel && sel.type === 'zone') {
      const z = floor.zones.find(o => o.id === sel.id);
      if (z) z.pts.forEach((p, i) => svg.append(s('circle', {
        'data-handle': 'vertex', 'data-index': i, 'data-id': z.id, cx: p[0], cy: p[1], r: 6,
        style: 'fill:var(--accent);stroke:var(--bg);stroke-width:1.5;cursor:move'
      })));
    }

    drawDraft(svg);
  }

  function mount(svg, app) {
    let drag = null;

    // Convert pointer position to SVG user units (respects viewBox scaling).
    const toSvg = (e) => {
      const p = svg.createSVGPoint();
      p.x = e.clientX; p.y = e.clientY;
      const m = svg.getScreenCTM();
      return m ? p.matrixTransform(m.inverse()) : { x: 0, y: 0 };
    };
    const nodeFor = (type, id) => svg.querySelector(`[data-type="${type}"][data-id="${id}"]`);
    const redraw = () => render(svg, app.floor(), app);
    const resetView = () => { delete views[app.floor().id]; redraw(); };

    const startPan = (e) => {
      const v = viewOf(app.floor()), m = svg.getScreenCTM();
      drag = { mode: 'pan', v, cx: e.clientX, cy: e.clientY, x: v.x, y: v.y, a: m ? m.a : 1 };
      svg.setPointerCapture(e.pointerId);
    };

    // Close the polygon being drawn and ask for a name.
    const finishZone = () => {
      const floor = app.floor(), pts = draft.pts;
      draft = null;
      drawDraft(svg);
      if (pts.length < 3 || SHC.polyArea(pts) < 400) return SHC.toast('A zone needs at least 3 points');
      const name = window.prompt('Zone name', 'Zone ' + (floor.zones.length + 1));
      if (name === null) return;
      const zone = { id: SHC.uid('zon'), name: name.trim() || 'Zone', type: 'room', pts };
      floor.zones.push(zone);
      SHC.assignZones(floor);
      app.state.selection = { type: 'zone', id: zone.id };
      app.state.tool = 'select';
      app.changed();
    };

    svg.addEventListener('pointerdown', (e) => {
      if (app.state.view !== 'floorplan') return;
      if (e.button === 1) { e.preventDefault(); startPan(e); return; }   // middle button = pan
      if (e.button !== 0) return;
      const st = app.state, floor = app.floor(), p = toSvg(e);

      // Rotate / vertex handles (select tool only)
      const handle = st.tool === 'select' ? e.target.closest('[data-handle]') : null;
      if (handle) {
        const id = handle.dataset.id;
        if (handle.dataset.handle === 'rotate') {
          const obj = floor.items.find(i => i.id === id);
          if (obj) { drag = { mode: 'rotate', obj, moved: false }; svg.setPointerCapture(e.pointerId); }
        } else {
          const obj = floor.zones.find(z => z.id === id), i = Number(handle.dataset.index);
          if (obj && obj.pts[i]) { drag = { mode: 'vertex', obj, i, moved: false }; svg.setPointerCapture(e.pointerId); }
        }
        return;
      }

      // Place a new item
      if (st.tool === 'place' && st.placeKind) {
        const kind = st.placeKind;
        const n = floor.items.filter(i => i.kind === kind).length + 1;
        const item = {
          id: SHC.uid('itm'), tag: SHC.nextTag(app.project, kind), kind, label: `${SHC.catalog[kind].label} ${n}`,
          x: SHC.snap(p.x), y: SHC.snap(p.y), rot: 0, circuit: '', zoneId: null
        };
        floor.items.push(item);
        SHC.assignZones(floor);
        st.selection = { type: 'item', id: item.id };
        app.changed();
        return;
      }

      // Zone tool: click to add points; click the first point (or double-click) to close the shape.
      if (st.tool === 'zone') {
        const pt = [SHC.snap(p.x), SHC.snap(p.y)];
        if (!draft) { draft = { floorId: floor.id, pts: [pt], cur: pt }; drawDraft(svg); return; }
        const first = draft.pts[0], last = draft.pts[draft.pts.length - 1];
        if (draft.pts.length >= 3 && Math.hypot(p.x - first[0], p.y - first[1]) < 12 / viewOf(floor).k) { finishZone(); return; }
        if (last[0] === pt[0] && last[1] === pt[1]) return;   // ignore the second click of a double-click
        draft.pts.push(pt);
        drawDraft(svg);
        return;
      }

      // Select / move; dragging empty space pans the view
      const hit = e.target.closest('[data-id]');
      if (!hit) { app.setState({ selection: null }); startPan(e); return; }
      const type = hit.dataset.type, id = hit.dataset.id;
      const obj = (type === 'item' ? floor.items : floor.zones).find(o => o.id === id);
      if (!obj) return;
      app.setState({ selection: { type, id } });   // re-renders; we track the drag by id, not by node
      drag = type === 'item'
        ? { mode: 'move', type, id, obj, ox: obj.x, oy: obj.y, dx: p.x - obj.x, dy: p.y - obj.y, moved: false }
        : { mode: 'move', type, id, obj, start: obj.pts.map(q => q.slice()), px: p.x, py: p.y, moved: false };
      svg.setPointerCapture(e.pointerId);
    });

    svg.addEventListener('pointermove', (e) => {
      if (!drag) {
        // Rubber band line while drawing a zone
        if (draft) { const q = toSvg(e); draft.cur = [SHC.snap(q.x), SHC.snap(q.y)]; drawDraft(svg); }
        return;
      }

      if (drag.mode === 'pan') {
        drag.v.x = drag.x - (e.clientX - drag.cx) / drag.a;
        drag.v.y = drag.y - (e.clientY - drag.cy) / drag.a;
        applyView(svg, app.floor());
        return;
      }

      const p = toSvg(e);

      if (drag.mode === 'rotate') {
        // The handle sits at angle "rot" measured from straight up, so add 90 degrees. Snap to 15.
        const deg = Math.atan2(p.y - drag.obj.y, p.x - drag.obj.x) * 180 / Math.PI + 90;
        drag.obj.rot = (((Math.round(deg / 15) * 15) % 360) + 360) % 360;
        drag.moved = true;
        redraw();
        return;
      }

      if (drag.mode === 'vertex') {
        drag.obj.pts[drag.i] = [SHC.snap(p.x), SHC.snap(p.y)];
        drag.moved = true;
        redraw();
        return;
      }

      // Move a whole zone: shift every point by the same snapped offset.
      if (drag.type === 'zone') {
        const ddx = SHC.snap(p.x - drag.px), ddy = SHC.snap(p.y - drag.py);
        drag.obj.pts = drag.start.map(q => [q[0] + ddx, q[1] + ddy]);
        drag.moved = true;
        const t = `translate(${ddx} ${ddy})`;
        const zn = nodeFor('zone', drag.id);
        if (zn) zn.setAttribute('transform', t);
        svg.querySelectorAll('[data-handle]').forEach(hn => hn.setAttribute('transform', t));
        return;
      }

      // Move an appliance (absolute transform).
      drag.obj.x = SHC.snap(p.x - drag.dx);
      drag.obj.y = SHC.snap(p.y - drag.dy);
      drag.moved = true;
      const node = nodeFor(drag.type, drag.id);
      if (!node) return;
      node.setAttribute('transform', `translate(${drag.obj.x} ${drag.obj.y})`);
      // Keep the rotate handle attached to the appliance while it is dragged.
      svg.querySelectorAll('[data-handle]').forEach(hn =>
        hn.setAttribute('transform', `translate(${drag.obj.x - drag.ox} ${drag.obj.y - drag.oy})`));
    });

    svg.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      const floor = app.floor();

      if (d.mode === 'pan') return;
      if (d.mode === 'rotate') { if (d.moved) app.changed(); return; }
      if (d.moved) {
        SHC.assignZones(floor);   // membership may change when an appliance or zone moves or is reshaped
        app.changed();
      }
    });

    svg.addEventListener('pointercancel', () => {
      if (drag && drag.moved && drag.mode !== 'pan') app.changed();
      drag = null;
    });

    // Mouse wheel zooms around the cursor.
    svg.addEventListener('wheel', (e) => {
      if (app.state.view !== 'floorplan') return;
      e.preventDefault();
      const floor = app.floor(), v = viewOf(floor), p = toSvg(e);
      const k = Math.min(8, Math.max(0.25, v.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      const f = v.k / k;
      v.x = p.x - (p.x - v.x) * f;   // keep the point under the cursor fixed
      v.y = p.y - (p.y - v.y) * f;
      v.k = k;
      applyView(svg, floor);
    }, { passive: false });

    svg.addEventListener('dblclick', (e) => {
      if (app.state.view !== 'floorplan') return;
      // Double-click while drawing closes the zone.
      if (draft && app.state.tool === 'zone') { if (draft.pts.length >= 3) finishZone(); return; }
      // Double-click a vertex dot to remove that point (a zone keeps at least 3).
      const dot = e.target.closest('[data-handle="vertex"]');
      if (dot) {
        const floor = app.floor(), z = floor.zones.find(o => o.id === dot.dataset.id);
        if (z && z.pts.length > 3) {
          z.pts.splice(Number(dot.dataset.index), 1);
          SHC.assignZones(floor);
          app.changed();
        }
        return;
      }
      // Double-click on empty space resets the view.
      if (app.state.tool === 'select' && !e.target.closest('[data-id]')) resetView();
    });

    document.addEventListener('keydown', (e) => {
      if (app.state.view !== 'floorplan' || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (e.key === '0') resetView();
      else if (e.key === 'Escape' && draft) { draft = null; drawDraft(svg); }   // cancel drawing
    });
  }

  // Zoom around the centre of the current view (used by the toolbar zoom control).
SHC.floorplan = {
  render, mount,
  setZoom(svg, floor, k) {
    const v = viewOf(floor);
    const cx = v.x + floor.w / v.k / 2, cy = v.y + floor.h / v.k / 2;
    v.k = k;
    v.x = cx - floor.w / k / 2;
    v.y = cy - floor.h / k / 2;
    applyView(svg, floor);
  }
};
})();