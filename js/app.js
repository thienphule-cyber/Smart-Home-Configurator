/* app.js – project state, tiny event bus, debounced autosave */
(function () {
  'use strict';
  const SHC = window.SHC;
  const listeners = {};
  let dirty = false;

  const setStatus = (msg) => { const el = SHC.$('#save-status'); if (el) el.textContent = msg; };
  const debouncedSave = SHC.debounce(() => app.saveNow(), 400);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isPt = (p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

    /* ---------- Undo / redo (snapshots of the project JSON) ---------- */
  const HISTORY_LIMIT = 50;
  const UNDO_PAGES = ['page-building', 'page-solutions', 'page-configuration'];
  const hist = { undo: [], redo: [], last: '', images: new Map() };

  // Floorplan images are large, so snapshots leave them out and keep only the latest image per floor id.
  // updatedAt is also left out so a no-op changed() call does not create an undo step.
  const snapshot = (p) => {
    p.building.floors.forEach(f => hist.images.set(f.id, f.image));
    return JSON.stringify(p, (k, v) => (k === 'image' || k === 'updatedAt' ? undefined : v));
  };

  function restore(json) {
    const p = JSON.parse(json);
    p.building.floors.forEach(f => { f.image = hist.images.get(f.id) || null; });
    p.updatedAt = Date.now();
    app.normalize(p);
    SHC.registerCustomKinds(p);
    app.project = p;
    app.state.selection = null;
    hist.last = snapshot(p);
    dirty = true;
    setStatus('Unsaved changes');
    app.emit('changed');   // every page already re-renders on 'changed'
    debouncedSave();
  }

  const app = (SHC.app = {
    project: null,
    // UI state shared by all modules. Selection: { type: 'item' | 'zone', id }
    state: { floorId: null, selection: null, view: 'floorplan', tool: 'select', placeKind: null },

    on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); },
    emit(evt, data) { (listeners[evt] || []).forEach(fn => fn(data)); },

    // UI-only change (selection, tool, view). Does not save.
    setState(patch) { Object.assign(app.state, patch); app.emit('state', app.state); },

    floor() {
      const floors = app.project.building.floors;
      return floors.find(f => f.id === app.state.floorId) || floors[0];
    },

    createFloor(name) {
      return { id: SHC.uid('flr'), name, w: 1200, h: 800, image: null, symbolScale: 1, showLabels: true, zones: [], items: [] };
    },

    createProject(name = 'My Project') {
      return {
        id: SHC.uid('prj'), name, description: '', createdAt: Date.now(), updatedAt: Date.now(),
        building: { name, floors: [app.createFloor('Ground floor')], levels: [] },
        circuits: [],      // owned by configuration.js
        customKinds: [],   // [{ id, group: 'appliance'|'device', label }]
        kindConfig: {},    // { [kind]: partial override of SHC.getKindConfig defaults }
        solution: { connections: [], automations: [] }
      };
    },

    // Fill in fields that older or imported projects may lack. Safe to call repeatedly.
    normalize(p) {
      p.name = typeof p.name === 'string' && p.name.trim() ? p.name : 'Untitled project';
      p.description = typeof p.description === 'string' ? p.description : '';
      if (!isObj(p.building)) p.building = {};
      const b = p.building;
      b.name = typeof b.name === 'string' ? b.name : 'My Building';
      b.floors = Array.isArray(b.floors) ? b.floors.filter(isObj) : [];
      if (!b.floors.length) b.floors.push(app.createFloor('Ground floor'));
      b.floors.forEach(f => {
        if (typeof f.id !== 'string' || !f.id) f.id = SHC.uid('flr');
        if (typeof f.name !== 'string') f.name = 'Floor';
        if (!Number.isFinite(f.w) || f.w <= 0) f.w = 1200;
        if (!Number.isFinite(f.h) || f.h <= 0) f.h = 800;
        if (typeof f.image !== 'string') f.image = null;
        if (!Number.isFinite(f.symbolScale) || f.symbolScale <= 0) f.symbolScale = 1;
if (typeof f.showLabels !== 'boolean') f.showLabels = true;
        f.zones = (Array.isArray(f.zones) ? f.zones.filter(isObj) : []).map(z => {
          if (!Array.isArray(z.pts) || z.pts.length < 3 || !z.pts.every(isPt)) {
            if (![z.x, z.y, z.w, z.h].every(Number.isFinite)) return null;
            z.pts = SHC.rectPts(z.x, z.y, z.w, z.h);
          }
          delete z.x; delete z.y; delete z.w; delete z.h;
          if (typeof z.id !== 'string' || !z.id) z.id = SHC.uid('zon');
          if (typeof z.name !== 'string' || !z.name) z.name = 'Zone';
          if (!['room', 'area', 'custom'].includes(z.type)) z.type = 'room';
          return z;
        }).filter(Boolean);
        f.items = Array.isArray(f.items) ? f.items.filter(isObj) : [];
      });
      // Levels and units: each unit uses one floor plan (a "floor" above).
      const fids = new Set(b.floors.map(f => f.id));
      // Migrate the earlier "unitTypes" ({ name, floorId, qty }) into one level of units.
      if (!Array.isArray(b.levels) && Array.isArray(b.unitTypes) && b.unitTypes.length) {
        const units = [];
        b.unitTypes.filter(isObj).forEach(u => {
          const n = Math.min(500, Math.max(1, Math.round(Number(u.qty)) || 1));
          const base = typeof u.name === 'string' && u.name.trim() ? u.name : 'Unit';
          for (let i = 1; i <= n; i++) units.push({ name: n > 1 ? base + ' ' + i : base, floorId: u.floorId });
        });
        b.levels = [{ name: 'Level 1', units }];
      }
      delete b.unitTypes;
      b.levels = (Array.isArray(b.levels) ? b.levels : []).filter(isObj).map(l => ({
        id: typeof l.id === 'string' && l.id ? l.id : SHC.uid('lvl'),
        name: typeof l.name === 'string' && l.name.trim() ? l.name : 'Level',
        units: (Array.isArray(l.units) ? l.units : []).filter(u => isObj(u) && fids.has(u.floorId)).map(u => ({
          id: typeof u.id === 'string' && u.id ? u.id : SHC.uid('unt'),
          name: typeof u.name === 'string' && u.name.trim() ? u.name : 'Unit',
          floorId: u.floorId
        }))
      }));
      p.circuits = Array.isArray(p.circuits) ? p.circuits.filter(isObj) : [];
      p.customKinds = Array.isArray(p.customKinds) ? p.customKinds.filter(isObj) : [];
      p.kindConfig = isObj(p.kindConfig) ? p.kindConfig : {};
      if (!isObj(p.solution)) p.solution = {};
      p.solution.connections = Array.isArray(p.solution.connections) ? p.solution.connections.filter(isObj) : [];
      p.solution.automations = Array.isArray(p.solution.automations) ? p.solution.automations.filter(isObj) : [];
      SHC.migrateProject(p);
      return p;
    },

    // Make p the current project in memory. Does not save or remember it.
    useProject(p) {
      app.normalize(p);
      SHC.registerCustomKinds(p);
      // Items of an unknown kind would break the editors, so drop them.
      p.building.floors.forEach(f => { f.items = f.items.filter(it => has(SHC.catalog, it.kind)); });
      const seen = new Set();
      p.building.floors.forEach(f => f.items.forEach(it => {
        if (typeof it.tag !== 'string' || !it.tag.trim() || seen.has(it.tag)) it.tag = SHC.nextTag(p, it.kind);
        seen.add(it.tag);
      }));
      app.project = p;
      app.resetHistory();
      Object.assign(app.state, { floorId: p.building.floors[0].id, selection: null, view: 'floorplan', tool: 'select', placeKind: null });
      dirty = false;
      setStatus('Saved');
      app.emit('project', p);
      return p;
    },

    // Data change: record an undo step, re-render and schedule a save.
    changed() {
      const now = snapshot(app.project);
      if (now !== hist.last) {
        hist.undo.push(hist.last);
        if (hist.undo.length > HISTORY_LIMIT) hist.undo.shift();
        hist.redo = [];
        hist.last = now;
      }
      app.project.updatedAt = Date.now();
      dirty = true;
      setStatus('Unsaved changes');
      app.emit('changed');
      debouncedSave();
    },

    undo() {
      if (!hist.undo.length) return false;
      hist.redo.push(hist.last);
      restore(hist.undo.pop());
      return true;
    },
    redo() {
      if (!hist.redo.length) return false;
      hist.undo.push(hist.last);
      restore(hist.redo.pop());
      return true;
    },
    canUndo() { return hist.undo.length > 0; },
    canRedo() { return hist.redo.length > 0; },
    // Make the current state the starting point (no undo before it).
    resetHistory() { hist.undo = []; hist.redo = []; hist.last = snapshot(app.project); },

    // Resolves true when there is nothing to save or the save succeeded, false when it failed.
    saveNow() {
      if (!dirty || !app.project) return Promise.resolve(true);
      dirty = false;
      setStatus('Saving…');
      return SHC.storage.saveProject(app.project)
        .then(() => { setStatus('Saved'); return true; })
        .catch(() => { dirty = true; setStatus('Save failed'); return false; });
    },

    init() {
      return SHC.storage.getMeta('currentProjectId')
        .then(id => (id ? SHC.storage.getProject(id) : null))
        .then(p => {
          if (p) return p;
          const fresh = app.createProject();
          return SHC.storage.saveProject(fresh)
            .then(() => SHC.storage.setMeta('currentProjectId', fresh.id))
            .then(() => fresh);
        })
        .catch(err => {
          console.warn(err);
          SHC.toast('Storage unavailable – changes will not be saved');
          return app.createProject();
        })
        .then(p => app.useProject(p));
    }
  });

  window.addEventListener('pagehide', () => app.saveNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') app.saveNow(); });

  // Ctrl+Z = undo, Ctrl+Y or Ctrl+Shift+Z = redo (editor pages only; text fields keep their own undo).
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (!UNDO_PAGES.some(c => document.body.classList.contains(c))) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); app.undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); app.redo(); }
  });
})();