/* utilities.js – shared helpers, DOM builders, kind table, symbols */
(function () {
  'use strict';
  const SHC = (window.SHC = window.SHC || {});
  const SVG_NS = 'http://www.w3.org/2000/svg';

  SHC.uid = (p = 'id') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  SHC.$ = (sel, root = document) => root.querySelector(sel);
  SHC.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  SHC.snap = (v, g = 10) => Math.round(v / g) * g;
  SHC.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // Apply attributes/children to a node. "onxxx" keys become listeners, "text" sets textContent.
  function apply(node, attrs, kids) {
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(c => c != null && node.append(c));
    return node;
  }
  SHC.h = (tag, attrs, kids) => apply(document.createElement(tag), attrs, kids);
  SHC.s = (tag, attrs, kids) => apply(document.createElementNS(SVG_NS, tag), attrs, kids);

  SHC.toast = (msg) => {
    const t = SHC.h('div', { class: 'toast', role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.remove(), 2500);
  };

  SHC.readAsDataURL = (file) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

  /* ---------- Kind table ----------
     ONE table describes every built-in kind. A kind is just an id; everything else is a property:
       group      'appliance' | 'device'
       category / sub   classification (Lighting > Dimming, HVAC > Heater, ...)
       symbol     SVG markup in a 32x32 box centred on (0,0)
       loadW, electrical, control, comms   as before
       needs      (appliance) control type it requires, e.g. 'dimming'. '' = no requirement
       provides   (device) control types it can drive. ['*'] = anything, [] = unspecified
       triggers   events a device can raise (used by Automations)
       actions    commands an item accepts (used by Automations)
       prefix     ID prefix, e.g. LDM-001
     A different sub-category means a different kind. Placeholder values only, not engineering data.
     Symbols are simplified and NOT a certified AS/NZS 1102 implementation. */
  const ALL = { L: true, N: true, PE: true };
  const mk = (o) => Object.assign({
    group: 'device', label: '', category: 'Other', sub: 'General', prefix: 'ITM', symbol: '',
    loadW: 0, electrical: Object.assign({}, ALL), control: { inputs: 0, outputs: 0 }, comms: [],
    needs: '', provides: [], triggers: [], actions: []
  }, o);

  const ONOFF = ['turn on', 'turn off', 'toggle'];

  const KINDS = {
    /* ----- Appliances ----- */
    light_switching: mk({
      group: 'appliance', label: 'Switched light', category: 'Lighting', sub: 'Switching', prefix: 'LSW', loadW: 20,
      symbol: '<circle r="10"/><path d="M-7 -7L7 7M7 -7L-7 7"/>',
      needs: 'switching', actions: ONOFF
    }),
    light_dimming: mk({
      group: 'appliance', label: 'Dimmable light', category: 'Lighting', sub: 'Dimming', prefix: 'LDM', loadW: 20,
      symbol: '<circle cy="-2" r="9"/><path d="M-6 -8L6 4M6 -8L-6 4"/><path d="M-12 14H12V9z"/>',
      needs: 'dimming', actions: ONOFF.concat(['set level', 'fade'])
    }),
    hvac_ac: mk({
      group: 'appliance', label: 'Air conditioner', category: 'HVAC', sub: 'Air Conditioning', prefix: 'AC', loadW: 1500,
      symbol: '<rect x="-14" y="-9" width="28" height="18" rx="2"/><circle r="4"/><path d="M-9 6H9"/>',
      needs: 'climate', actions: ONOFF.concat(['set mode', 'set temperature'])
    }),
    hvac_heater: mk({
      group: 'appliance', label: 'Heater', category: 'HVAC', sub: 'Heater', prefix: 'HTR', loadW: 2000,
      symbol: '<rect x="-12" y="-9" width="24" height="18" rx="2"/><path d="M-6 6C-9 2 -3 0 -6 -5M0 6C-3 2 3 0 0 -5M6 6C3 2 9 0 6 -5"/>',
      needs: 'heating', actions: ONOFF.concat(['set temperature'])
    }),
    hvac_vent: mk({
      group: 'appliance', label: 'Ventilation fan', category: 'HVAC', sub: 'Ventilation', prefix: 'VENT', loadW: 60,
      symbol: '<circle r="11"/><path d="M0 0V-9M0 0L8 4M0 0L-8 4"/>',
      needs: 'switching', actions: ONOFF.concat(['set speed'])
    }),
    blind_roller: mk({
      group: 'appliance', label: 'Roller blind', category: 'Blinds', sub: 'Roller', prefix: 'RBL', loadW: 40,
      symbol: '<rect x="-12" y="-10" width="24" height="20"/><path d="M-12 -4H12M-12 2H12"/>',
      needs: 'motor', actions: ['open', 'close', 'stop']
    }),
    blind_venetian: mk({
      group: 'appliance', label: 'Venetian blind', category: 'Blinds', sub: 'Venetian', prefix: 'VBL', loadW: 40,
      symbol: '<rect x="-12" y="-10" width="24" height="20"/><path d="M-12 -6H12M-12 -2H12M-12 2H12M-12 6H12"/>',
      needs: 'motor', actions: ['open', 'close', 'stop', 'set tilt']
    }),
    blind_curtain: mk({
      group: 'appliance', label: 'Curtain', category: 'Blinds', sub: 'Curtains', prefix: 'CUR', loadW: 40,
      symbol: '<path d="M-13 -10H13"/><path d="M-13 -10C-8 -2 -8 4 -13 10M13 -10C8 -2 8 4 13 10"/><path d="M-7 -10C-4 -2 -4 4 -7 10M7 -10C4 -2 4 4 7 10"/>',
      needs: 'motor', actions: ['open', 'close', 'stop']
    }),
    outlet: mk({
      group: 'appliance', label: 'Outlet', category: 'Energy', sub: 'Power Outlet', prefix: 'OUT', loadW: 300,
      symbol: '<circle r="10"/><path d="M-4 -5V1M4 -5V1M0 10V5"/>',
      needs: 'switching', actions: ONOFF
    }),
    lock: mk({
      group: 'appliance', label: 'Door lock', category: 'Security', sub: 'Door Lock', prefix: 'LCK', loadW: 5,
      electrical: { L: true, N: true, PE: false },
      symbol: '<rect x="-9" y="-2" width="18" height="12" rx="2"/><path d="M-5 -2V-6A5 5 0 0 1 5 -6V-2"/>',
      actions: ['lock', 'unlock']
    }),
    alarm: mk({
      group: 'appliance', label: 'Alarm', category: 'Security', sub: 'Alarm', prefix: 'ALM', loadW: 10,
      symbol: '<path d="M-10 8V-1A10 10 0 0 1 10 -1V8z"/><path d="M-12 12H12"/>',
      actions: ['arm', 'disarm', 'trigger']
    }),
    meter: mk({
      group: 'appliance', label: 'Energy meter', category: 'Energy', sub: 'Metering', prefix: 'MTR', loadW: 2, comms: ['Modbus'],
      symbol: '<circle r="11"/><path d="M0 0L6 -6"/><path d="M-8 6H8"/>'
    }),

    /* ----- Devices ----- */
    switch: mk({
      group: 'device', label: 'Switch', category: 'Sensors', sub: 'Switch', prefix: 'SW', loadW: 0,
      electrical: { L: true, N: false, PE: false }, control: { inputs: 0, outputs: 1 },
      symbol: '<circle cx="-7" r="3"/><path d="M-4 -1L9 -9"/>',
      provides: ['switching'], triggers: ['pressed', 'released']
    }),
    dimmer: mk({
      group: 'device', label: 'Dimmer', category: 'Actuators', sub: 'Dimmer', prefix: 'DIM', loadW: 2,
      control: { inputs: 1, outputs: 1 },
      symbol: '<rect x="-12" y="-8" width="24" height="16"/><path d="M-8 5H8L8 -5z"/>',
      provides: ['dimming', 'switching'], triggers: ['input active', 'input inactive'], actions: ONOFF.concat(['set level'])
    }),
    relay: mk({
      group: 'device', label: 'Relay', category: 'Actuators', sub: 'Relay', prefix: 'RLY', loadW: 2,
      control: { inputs: 1, outputs: 1 },
      symbol: '<rect x="-12" y="-8" width="24" height="16"/><path d="M-12 8L12 -8"/>',
      provides: ['switching', 'heating'], triggers: ['closes', 'opens'], actions: ['close', 'open', 'toggle']
    }),
    motor_ctrl: mk({
      group: 'device', label: 'Motor controller', category: 'Actuators', sub: 'Motor Controller', prefix: 'MOT', loadW: 5,
      control: { inputs: 2, outputs: 2 },
      symbol: '<circle r="10"/><path d="M-5 5V-5L0 1L5 -5V5"/>',
      provides: ['motor'], actions: ['open', 'close', 'stop']
    }),
    heat_ctrl: mk({
      group: 'device', label: 'Heating controller', category: 'Actuators', sub: 'Heating Controller', prefix: 'HCT', loadW: 5,
      control: { inputs: 1, outputs: 1 },
      symbol: '<rect x="-12" y="-8" width="24" height="16"/><path d="M-7 4C-9 0 -4 -1 -6 -5M0 4C-2 0 3 -1 1 -5M7 4C5 0 10 -1 8 -5"/>',
      provides: ['heating', 'switching'], triggers: ['input active', 'input inactive'], actions: ['turn on', 'turn off', 'set temperature']
    }),
    sensor: mk({
      group: 'device', label: 'Sensor', category: 'Sensors', sub: 'General', prefix: 'SNS', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<circle r="9"/><circle r="2.5"/>',
      provides: ['signal'], triggers: ['detects', 'clears']
    }),
    sensor_motion: mk({
      group: 'device', label: 'Motion sensor', category: 'Sensors', sub: 'Motion / Presence', prefix: 'MOS', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<circle r="9"/><circle r="2.5"/><path d="M-14 -4A15 15 0 0 1 -4 -14M14 -4A15 15 0 0 0 4 -14"/>',
      provides: ['signal'], triggers: ['detects', 'clears']
    }),
    sensor_temp: mk({
      group: 'device', label: 'Temperature sensor', category: 'Sensors', sub: 'Temperature', prefix: 'TMP', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<path d="M-3 -12H3V3A6 6 0 1 1 -3 3z"/><path d="M0 -6V4"/>',
      provides: ['signal'], triggers: ['above threshold', 'below threshold']
    }),
    controller: mk({
      group: 'device', label: 'Controller', category: 'Controllers', sub: 'Automation Controller', prefix: 'CTL', loadW: 5,
      control: { inputs: 4, outputs: 4 }, comms: ['Ethernet'],
      symbol: '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-16 -5H-12M-16 5H-12M12 -5H16M12 5H16"/>',
      provides: ['*'], triggers: ['input active', 'input inactive']
    }),
    gateway: mk({
      group: 'device', label: 'Gateway', category: 'Controllers', sub: 'Gateway', prefix: 'GW', loadW: 5,
      comms: ['Ethernet'],
      symbol: '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-6 0H6M3 -3L6 0L3 3"/>',
      triggers: ['goes online', 'goes offline']
    }),
    /* ----- More actuators ----- */
    switching_actuator: mk({
      group: 'device', label: 'Switching actuator', category: 'Actuators', sub: 'Switching Actuator', prefix: 'SWA', loadW: 3,
      control: { inputs: 2, outputs: 4 },
      symbol: '<rect x="-12" y="-8" width="24" height="16"/><path d="M-12 0H-5M5 0H12M-5 0L4 -5"/>',
      provides: ['switching', 'heating'], triggers: ['input active', 'input inactive'], actions: ['close', 'open', 'toggle']
    }),

    /* ----- More sensors ----- */
    sensor_humidity: mk({
      group: 'device', label: 'Humidity sensor', category: 'Sensors', sub: 'Humidity', prefix: 'HUM', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<path d="M0 -12C6 -4 9 0 9 4A9 9 0 0 1 -9 4C-9 0 -6 -4 0 -12z"/>',
      provides: ['signal'], triggers: ['above threshold', 'below threshold']
    }),
    sensor_light: mk({
      group: 'device', label: 'Light sensor', category: 'Sensors', sub: 'Light', prefix: 'LUX', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<circle r="4"/><path d="M0 -12V-8M0 8V12M-12 0H-8M8 0H12M-8 -8L-5 -5M8 -8L5 -5M-8 8L-5 5M8 8L5 5"/>',
      provides: ['signal'], triggers: ['above threshold', 'below threshold']
    }),
    sensor_contact: mk({
      group: 'device', label: 'Door / window contact', category: 'Sensors', sub: 'Door / Window Contact', prefix: 'DWC', loadW: 1,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<rect x="-13" y="-6" width="9" height="12"/><rect x="4" y="-6" width="9" height="12"/><path d="M-4 0H4"/>',
      provides: ['signal'], triggers: ['opens', 'closes']
    }),
    sensor_energy: mk({
      group: 'device', label: 'Energy sensor', category: 'Sensors', sub: 'Energy', prefix: 'ENS', loadW: 2,
      electrical: { L: true, N: true, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Modbus'],
      symbol: '<circle r="10"/><path d="M2 -7L-4 1H3L-2 8"/>',
      provides: ['signal'], triggers: ['above threshold', 'below threshold']
    }),
    sensor_air: mk({
      group: 'device', label: 'Air quality sensor', category: 'Sensors', sub: 'Air Quality', prefix: 'AQS', loadW: 2,
      electrical: { L: false, N: false, PE: false }, control: { inputs: 0, outputs: 1 }, comms: ['Signal'],
      symbol: '<circle r="10"/><path d="M-6 -2H4A2 2 0 1 0 2 -4M-6 2H6A2 2 0 1 1 4 4"/>',
      provides: ['signal'], triggers: ['above threshold', 'below threshold']
    }),

    /* ----- More controllers ----- */
    hub: mk({
      group: 'device', label: 'Smart home hub', category: 'Controllers', sub: 'Smart Home Hub', prefix: 'HUB', loadW: 8,
      control: { inputs: 0, outputs: 0 }, comms: ['Ethernet', 'Wi-Fi', 'Zigbee'],
      symbol: '<rect x="-12" y="-10" width="24" height="20" rx="5"/><circle r="3"/><path d="M-7 -4A9 9 0 0 1 7 -4"/>',
      provides: ['*'], triggers: ['goes online', 'goes offline', 'input active', 'input inactive']
    }),
    controller_knx: mk({
      group: 'device', label: 'KNX controller', category: 'Controllers', sub: 'KNX Controller', prefix: 'KNX', loadW: 5,
      control: { inputs: 4, outputs: 4 }, comms: ['KNX'],
      symbol: '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-6 -5V5M-6 0L1 -5M-6 0L1 5M6 -5V5"/>',
      provides: ['*'], triggers: ['input active', 'input inactive']
    }),
    controller_dali: mk({
      group: 'device', label: 'DALI controller', category: 'Controllers', sub: 'DALI Controller', prefix: 'DALI', loadW: 5,
      control: { inputs: 2, outputs: 2 }, comms: ['DALI'],
      symbol: '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-7 -5V5H-3A5 5 0 0 0 -3 -5zM5 -5V5"/>',
      provides: ['dimming', 'switching'], triggers: ['input active', 'input inactive'], actions: ONOFF.concat(['set level'])
    }),

    /* ----- More gateways ----- */
    gateway_knx_ip: mk({
      group: 'device', label: 'KNX IP gateway', category: 'Controllers', sub: 'KNX Gateway', prefix: 'KGW', loadW: 4,
      comms: ['Ethernet', 'KNX'],
      symbol: '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-8 -3V3M-8 0L-4 -3M-8 0L-4 3M3 0H9M6.5 -2.5L9 0L6.5 2.5"/>',
      triggers: ['goes online', 'goes offline']
    }),
    gateway_dali: mk({
      group: 'device', label: 'DALI gateway', category: 'Controllers', sub: 'DALI Gateway', prefix: 'DGW', loadW: 4,
      comms: ['Ethernet', 'DALI'],
      symbol: '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-9 -4V4H-6A4 4 0 0 0 -6 -4zM3 0H9M6.5 -2.5L9 0L6.5 2.5"/>',
      triggers: ['goes online', 'goes offline']
    }),
    gateway_zigbee: mk({
      group: 'device', label: 'Zigbee gateway', category: 'Controllers', sub: 'Zigbee Gateway', prefix: 'ZGW', loadW: 4,
      comms: ['Ethernet', 'Zigbee'],
      symbol: '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-8 -3H-3L-8 3H-3M3 0H9M6.5 -2.5L9 0L6.5 2.5"/>',
      triggers: ['goes online', 'goes offline']
    })
  };

  // Base for user-defined kinds (project.customKinds).
  const CUSTOM_BASE = mk({ symbol: '<rect x="-10" y="-10" width="20" height="20" rx="3"/><path d="M-4 0H4M0 -4V4"/>' });

  // Old kind ids that were split into more specific kinds. Used to migrate older projects.
  SHC.KIND_ALIAS = { light: 'light_switching', blind: 'blind_roller', hvac: 'hvac_ac' };

  // Rename old kind ids in items and kindConfig. Safe to call repeatedly.
  SHC.migrateProject = (p) => {
    const map = SHC.KIND_ALIAS;
    const floors = p && p.building && Array.isArray(p.building.floors) ? p.building.floors : [];
    floors.forEach(f => (Array.isArray(f.items) ? f.items : []).forEach(it => { if (it && map[it.kind]) it.kind = map[it.kind]; }));
    if (p && p.kindConfig && typeof p.kindConfig === 'object') {
      Object.keys(map).forEach(old => {
        if (!p.kindConfig[old]) return;
        if (!p.kindConfig[map[old]]) p.kindConfig[map[old]] = p.kindConfig[old];
        delete p.kindConfig[old];
      });
    }
    return p;
  };

  /* ---------- Catalog (derived from the kind table) ---------- */
  SHC.catalog = {};
  Object.keys(KINDS).forEach(k => { SHC.catalog[k] = { group: KINDS[k].group, label: KINDS[k].label }; });

  const BUILTIN_KINDS = Object.keys(SHC.catalog);
  SHC.isBuiltinKind = (k) => BUILTIN_KINDS.includes(k);

  // Merge project.customKinds into the catalog (call after a project is loaded or changed).
  SHC.registerCustomKinds = (project) => {
    Object.keys(SHC.catalog).forEach(k => { if (!BUILTIN_KINDS.includes(k)) delete SHC.catalog[k]; });
    (project.customKinds || []).forEach(k => {
      SHC.catalog[k.id] = { group: k.group, label: k.label, custom: true };
    });
  };

  // Returns a fresh copy: project overrides merged over the kind defaults.
  SHC.getKindConfig = (project, kind) => {
    const base = KINDS[kind] || CUSTOM_BASE;
    const o = (project.kindConfig && project.kindConfig[kind]) || {};
    const list = (key) => (Array.isArray(o[key]) ? o[key] : base[key]).slice();
    return {
      loadW: o.loadW != null ? o.loadW : base.loadW,
      electrical: Object.assign({}, base.electrical, o.electrical),
      control: Object.assign({}, base.control, o.control),
      comms: list('comms'),
      category: o.category || base.category,
      sub: o.sub || base.sub,
      symbol: o.symbol || '',
      brand: o.brand || '',
      code: o.code || '',
      prefix: base.prefix,
      needs: o.needs != null ? o.needs : base.needs,
      provides: list('provides'),
      triggers: list('triggers'),
      actions: list('actions')
    };
  };

  // Sub-categories offered for a category: built-in ones, ones used by any kind in the project, and "General".
  const EXTRA_SUBS = {
    Lighting: ['Switching', 'Dimming', 'Blinding'],
    HVAC: ['Air Conditioning', 'Heater', 'Ventilation'],
    Blinds: ['Roller', 'Venetian', 'Curtains'],
    Security: ['Door Lock', 'Alarm', 'Access Control'],
    Energy: ['Power Outlet', 'Metering', 'Monitoring'],
    Actuators: ['Relay', 'Dimmer', 'Motor Controller', 'Heating Controller', 'Switching Actuator'],
    Sensors: ['Motion / Presence', 'Temperature', 'Humidity', 'Light', 'Door / Window Contact', 'Energy', 'Air Quality', 'Switch', 'General'],
    Controllers: ['Smart Home Hub', 'Automation Controller', 'KNX Controller', 'Gateway', 'DALI Controller', 'KNX Gateway', 'DALI Gateway', 'Zigbee Gateway']
  };
  SHC.subOptions = (project, category) => {
    const set = new Set(['General']);
    (EXTRA_SUBS[category] || []).forEach(x => set.add(x));
    Object.keys(SHC.catalog).forEach(k => {
      const c = SHC.getKindConfig(project, k);
      if (c.category === category) set.add(c.sub);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  };

  // Readable item ID such as "LDM-001". Unique within the project.
  SHC.nextTag = (project, kind) => {
    const c = SHC.getKindConfig(project, kind);
    const base = c.code || c.prefix || (SHC.catalog[kind] ? SHC.catalog[kind].label : 'ITM');
    const prefix = base.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5) || 'ITM';
    const used = new Set();
    project.building.floors.forEach(f => f.items.forEach(i => { if (i.tag) used.add(i.tag); }));
    let n = 1, t;
    do { t = prefix + '-' + String(n++).padStart(3, '0'); } while (used.has(t));
    return t;
  };

  // Kind config with the item's own overrides applied (load, brand, code, ports, protocols).
  SHC.getItemConfig = (project, it) => {
    const c = SHC.getKindConfig(project, it.kind);
    if (Number.isFinite(it.loadW)) c.loadW = it.loadW;
    if (it.brand) c.brand = it.brand;
    if (it.code) c.code = it.code;
    if (it.control) c.control = Object.assign({}, c.control, it.control);
    if (Array.isArray(it.comms)) c.comms = it.comms.slice();
    return c;
  };

  /* ---------- Controller platforms ---------- */
  SHC.PLATFORMS = ['Homey Pro', 'Apple Home', 'KNX', 'DALI'];
  // A kind is a controller when its category is "Controllers" (case-insensitive).
  SHC.isController = (project, kind) => SHC.getKindConfig(project, kind).category.toLowerCase() === 'controllers';
  // Built-in platforms plus any user-defined name already used by an item.
  SHC.platformNames = (project) => {
    const set = new Set(SHC.PLATFORMS);
    project.building.floors.forEach(f => f.items.forEach(it => { if (it.platform) set.add(it.platform); }));
    return Array.from(set);
  };

  /* ---------- Symbols ---------- */
  // Accepts only a small set of SVG shapes. Returns cleaned markup, or '' when anything is not allowed.
  SHC.sanitizeSymbol = (raw) => {
    const ALLOWED = ['g', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'path'];
    if (typeof raw !== 'string' || raw.length > 4000) return '';
    const doc = new DOMParser().parseFromString('<svg xmlns="' + SVG_NS + '">' + raw + '</svg>', 'image/svg+xml');
    if (doc.getElementsByTagName('parsererror').length) return '';
    const root = doc.documentElement;
    const bad = Array.from(root.querySelectorAll('*')).some(el =>
      !ALLOWED.includes(el.localName) ||
      Array.from(el.attributes).some(a => /^on/i.test(a.name) || /href/i.test(a.name) || a.name === 'style'));
    if (bad) return '';
    return Array.from(root.childNodes).map(n => new XMLSerializer().serializeToString(n)).join('').replace(/ xmlns="[^"]*"/g, '');
  };

  // Symbols for custom kinds, chosen by category (case-insensitive). Same 32x32 box as the built-in symbols.
  const CAT_SYMBOL = {
    lighting:    '<circle r="10"/><path d="M-7 -7L7 7M7 -7L-7 7"/>',
    hvac:        '<rect x="-14" y="-9" width="28" height="18" rx="2"/><circle r="4"/><path d="M-9 6H9"/>',
    blinds:      '<rect x="-12" y="-10" width="24" height="20"/><path d="M-12 -4H12M-12 2H12"/>',
    security:    '<rect x="-9" y="-2" width="18" height="12" rx="2"/><path d="M-5 -2V-6A5 5 0 0 1 5 -6V-2"/>',
    energy:      '<circle r="10"/><path d="M-4 -5V1M4 -5V1M0 10V5"/>',
    actuators:   '<rect x="-12" y="-8" width="24" height="16"/><path d="M-12 8L12 -8"/>',
    sensors:     '<circle r="9"/><circle r="2.5"/>',
    controllers: '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-16 -5H-12M-16 5H-12M12 -5H16M12 5H16"/>'
  };
  // Small corner marks so two custom kinds of the same category look different.
  const CAT_MARKS = [
    '', '<circle cx="11" cy="11" r="2.5"/>', '<path d="M7 12H15"/>', '<path d="M8 14L11 8L14 14z"/>',
    '<rect x="8" y="8" width="6" height="6"/>', '<path d="M8 8L14 14M14 8L8 14"/>'
  ];
  const categorySymbol = (project, kind) => {
    const cat = SHC.getKindConfig(project, kind).category.toLowerCase();
    const base = CAT_SYMBOL[cat];
    if (!base) return null;
    const i = (project.customKinds || []).findIndex(k => k.id === kind);
    return '<g>' + base + '</g>' + CAT_MARKS[(i < 0 ? 0 : i) % CAT_MARKS.length];
  };

    // One symbol per category + subcategory (key is lowercase "category|sub").
  // Used when a kind has no symbol of its own for its current subcategory, e.g. a custom kind.
  const SUB_SYMBOL = {
    /* Lighting */
    'lighting|switching':   '<circle r="10"/><path d="M-7 -7L7 7M7 -7L-7 7"/>',
    'lighting|dimming':     '<circle cy="-2" r="9"/><path d="M-6 -8L6 4M6 -8L-6 4"/><path d="M-12 14H12V9z"/>',
    'lighting|blinding':    '<circle r="5"/><path d="M0 -12V-8M0 8V12M-12 0H-8M8 0H12M-8 -8L-5 -5M8 -8L5 -5M-8 8L-5 5M8 8L5 5"/>',
    /* HVAC */
    'hvac|air conditioning': '<rect x="-14" y="-9" width="28" height="18" rx="2"/><circle r="4"/><path d="M-9 6H9"/>',
    'hvac|heater':           '<rect x="-12" y="-9" width="24" height="18" rx="2"/><path d="M-6 6C-9 2 -3 0 -6 -5M0 6C-3 2 3 0 0 -5M6 6C3 2 9 0 6 -5"/>',
    'hvac|ventilation':      '<circle r="11"/><path d="M0 0V-9M0 0L8 4M0 0L-8 4"/>',
    /* Blinds */
    'blinds|roller':    '<rect x="-12" y="-10" width="24" height="20"/><path d="M-12 -4H12M-12 2H12"/>',
    'blinds|venetian':  '<rect x="-12" y="-10" width="24" height="20"/><path d="M-12 -6H12M-12 -2H12M-12 2H12M-12 6H12"/>',
    'blinds|curtains':  '<path d="M-13 -10H13"/><path d="M-13 -10C-8 -2 -8 4 -13 10M13 -10C8 -2 8 4 13 10"/><path d="M-7 -10C-4 -2 -4 4 -7 10M7 -10C4 -2 4 4 7 10"/>',
    /* Security */
    'security|door lock':       '<rect x="-9" y="-2" width="18" height="12" rx="2"/><path d="M-5 -2V-6A5 5 0 0 1 5 -6V-2"/>',
    'security|alarm':           '<path d="M-10 8V-1A10 10 0 0 1 10 -1V8z"/><path d="M-12 12H12"/>',
    'security|access control':  '<rect x="-8" y="-12" width="16" height="24" rx="2"/><path d="M-4 -7H4M-4 -2H-2M0 -2H2M4 -2H4M-4 3H-2M0 3H2M4 3H4"/>',
    /* Energy */
    'energy|power outlet':  '<circle r="10"/><path d="M-4 -5V1M4 -5V1M0 10V5"/>',
    'energy|metering':      '<circle r="11"/><path d="M0 0L6 -6"/><path d="M-8 6H8"/>',
    'energy|monitoring':    '<rect x="-13" y="-9" width="26" height="18" rx="2"/><path d="M-9 1H-4L-2 -5L2 6L4 1H9"/>',
    /* Actuators */
    'actuators|relay':               '<rect x="-12" y="-8" width="24" height="16"/><path d="M-12 8L12 -8"/>',
    'actuators|dimmer':              '<rect x="-12" y="-8" width="24" height="16"/><path d="M-8 5H8L8 -5z"/>',
    'actuators|motor controller':    '<circle r="10"/><path d="M-5 5V-5L0 1L5 -5V5"/>',
    'actuators|heating controller':  '<rect x="-12" y="-8" width="24" height="16"/><path d="M-7 4C-9 0 -4 -1 -6 -5M0 4C-2 0 3 -1 1 -5M7 4C5 0 10 -1 8 -5"/>',
    'actuators|switching actuator':  '<rect x="-12" y="-8" width="24" height="16"/><path d="M-12 0H-5M5 0H12M-5 0L4 -5"/>',
    /* Sensors */
    'sensors|general':                '<circle r="9"/><circle r="2.5"/>',
    'sensors|switch':                 '<circle cx="-7" r="3"/><path d="M-4 -1L9 -9"/>',
    'sensors|motion / presence':      '<circle r="9"/><circle r="2.5"/><path d="M-14 -4A15 15 0 0 1 -4 -14M14 -4A15 15 0 0 0 4 -14"/>',
    'sensors|temperature':            '<path d="M-3 -12H3V3A6 6 0 1 1 -3 3z"/><path d="M0 -6V4"/>',
    'sensors|humidity':               '<path d="M0 -12C6 -4 9 0 9 4A9 9 0 0 1 -9 4C-9 0 -6 -4 0 -12z"/>',
    'sensors|light':                  '<circle r="4"/><path d="M0 -12V-8M0 8V12M-12 0H-8M8 0H12M-8 -8L-5 -5M8 -8L5 -5M-8 8L-5 5M8 8L5 5"/>',
    'sensors|door / window contact':  '<rect x="-13" y="-6" width="9" height="12"/><rect x="4" y="-6" width="9" height="12"/><path d="M-4 0H4"/>',
    'sensors|energy':                 '<circle r="10"/><path d="M2 -7L-4 1H3L-2 8"/>',
    'sensors|air quality':            '<circle r="10"/><path d="M-6 -2H4A2 2 0 1 0 2 -4M-6 2H6A2 2 0 1 1 4 4"/>',
    /* Controllers */
    'controllers|smart home hub':         '<rect x="-12" y="-10" width="24" height="20" rx="5"/><circle r="3"/><path d="M-7 -4A9 9 0 0 1 7 -4"/>',
    'controllers|automation controller':  '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-16 -5H-12M-16 5H-12M12 -5H16M12 5H16"/>',
    'controllers|knx controller':         '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-6 -5V5M-6 0L1 -5M-6 0L1 5M6 -5V5"/>',
    'controllers|gateway':                '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-6 0H6M3 -3L6 0L3 3"/>',
    'controllers|dali controller':        '<rect x="-12" y="-10" width="24" height="20" rx="2"/><path d="M-7 -5V5H-3A5 5 0 0 0 -3 -5zM5 -5V5"/>',
    'controllers|knx gateway':    '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-8 -3V3M-8 0L-4 -3M-8 0L-4 3M3 0H9M6.5 -2.5L9 0L6.5 2.5"/>',
    'controllers|dali gateway':   '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-9 -4V4H-6A4 4 0 0 0 -6 -4zM3 0H9M6.5 -2.5L9 0L6.5 2.5"/>',
    'controllers|zigbee gateway': '<rect x="-13" y="-8" width="26" height="16" rx="3"/><path d="M-8 -3H-3L-8 3H-3M3 0H9M6.5 -2.5L9 0L6.5 2.5"/>'
  };
  const subSymbol = (category, sub) => SUB_SYMBOL[(category + '|' + sub).toLowerCase()] || null;

  // Priority:
  //  1. Symbol typed on the Configuration page (Markup box).
  //  2. Built-in kind that still has its default category and subcategory: its own symbol.
  //  3. The symbol of the current subcategory (so changing the sub changes the symbol).
  //  4. Built-in symbol, then the category symbol (custom kinds), then the generic box.
  SHC.symbol = (kind) => {
    const g = SHC.s('g', {
      class: 'sym sym-' + kind, fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    });
    const proj = SHC.app && SHC.app.project;
    const base = KINDS[kind];
    let markup = proj && proj.kindConfig && proj.kindConfig[kind] && proj.kindConfig[kind].symbol;
    if (!markup && proj) {
      const c = SHC.getKindConfig(proj, kind);
      const isDefault = base && base.category === c.category && base.sub === c.sub;
      markup = isDefault ? base.symbol : (subSymbol(c.category, c.sub) || (base && base.symbol) || categorySymbol(proj, kind));
    }
    g.innerHTML = markup || (base && base.symbol) || CUSTOM_BASE.symbol;
    return g;
  };

  // Short badge from the subcategory, e.g. "Switching" -> "SWI", "Air Conditioning" -> "AC". Empty for "General".
  SHC.subBadge = (project, kind) => {
    const sub = SHC.getKindConfig(project, kind).sub;
    if (!sub || sub === 'General') return '';
    const words = sub.trim().split(/\s+/);
    return (words.length > 1 ? words.map(w => w[0]).join('') : sub.slice(0, 3)).toUpperCase();
  };

  // Shared node used by Floorplan, Electrical and Solutions views.
 // opts (optional): { scale: number, labels: boolean }. Default = scale 1, labels shown.
SHC.itemNode = (it, selected, x, y, rot, opts) => {
  const s = SHC.s;
  const k = (opts && opts.scale) || 1;
  const labels = !(opts && opts.labels === false);
  return s('g', {
    class: 'node' + (selected ? ' is-selected' : ''), 'data-type': 'item', 'data-id': it.id,
    transform: `translate(${x} ${y})`
  }, [
    // One scaled group keeps symbol, ring, badge and label in proportion.
    s('g', { transform: `scale(${k})` }, [
      selected ? s('circle', { r: 25, class: 'sel-ring', fill: 'none', stroke: 'currentColor', 'stroke-dasharray': '4 3' }) : null,
      s('circle', { r: 20, class: 'node-bg', style: 'fill:var(--surface,Canvas);fill-opacity:.9' }),
      s('g', { transform: `rotate(${rot || 0})` }, [SHC.symbol(it.kind)]),
      (() => {
        const b = SHC.app && SHC.app.project ? SHC.subBadge(SHC.app.project, it.kind) : '';
        return b ? s('text', { class: 'node-badge', x: 14, y: -14, 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 600, fill: 'currentColor', text: b }) : null;
      })(),
      // Hidden labels still show for the selected item.
      (labels || selected)
        ? s('text', { class: 'node-label', y: 36, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', text: it.label })
        : null
    ])
  ]);
};

  // Zoom control (- / percent list / +). onChange(zoom) is called with the new zoom factor.
  SHC.zoomControl = (initial, onChange) => {
    const levels = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
    let cur = levels.includes(initial) ? initial : 1.5;
    const sel = SHC.h('select', { class: 'input', 'aria-label': 'Zoom', title: 'Zoom' },
      levels.map(z => SHC.h('option', { value: String(z), text: Math.round(z * 100) + '%' })));
    const set = (z) => { cur = z; sel.value = String(z); onChange(z); };
    const step = (d) => set(levels[Math.min(levels.length - 1, Math.max(0, levels.indexOf(Number(sel.value)) + d))]);
    sel.value = String(cur);
    sel.addEventListener('change', () => set(Number(sel.value)));
    return SHC.h('div', { class: 'toolbar-group', role: 'group', 'aria-label': 'Zoom' }, [
      SHC.h('button', { class: 'btn', type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', text: '−', onclick: () => step(-1) }),
      sel,
      SHC.h('button', { class: 'btn', type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', text: '+', onclick: () => step(1) })
    ]);
  };

  // All circuits an item belongs to: the main one first, then the extra ones (no blanks, no duplicates).
  SHC.circuitsOf = (it) => {
    const out = [];
    [it.circuit].concat(Array.isArray(it.extraCircuits) ? it.extraCircuits : []).forEach(n => {
      if (n && !out.includes(n)) out.push(n);
    });
    return out;
  };

  // How many times a floor plan is built: the number of units that use it, or 1 if no unit uses it.
  SHC.floorQty = (project, floor) => {
    const levels = (project.building && project.building.levels) || [];
    const n = levels.reduce((a, l) => a + l.units.filter(u => u.floorId === floor.id).length, 0);
    return n || 1;
  };
  
  // "5" when qty is 1, otherwise "5 × 5 = 25".
  SHC.fmtMul = (n, qty) => (qty > 1 ? `${n} × ${qty} = ${n * qty}` : String(n));

  /* ---------- Zone helpers ---------- */
  // Zones are polygons: zone.pts = [[x, y], ...].
  SHC.rectPts = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

  // Ray casting test.
  SHC.pointInPoly = (pts, x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  SHC.polyArea = (pts) => Math.abs(pts.reduce((a, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return a + p[0] * q[1] - q[0] * p[1];
  }, 0)) / 2;

  // Smallest zone containing the point wins, so nested zones work.
  SHC.zoneAt = (floor, x, y) => floor.zones
    .filter(z => Array.isArray(z.pts) && SHC.pointInPoly(z.pts, x, y))
    .sort((a, b) => SHC.polyArea(a.pts) - SHC.polyArea(b.pts))[0] || null;

  SHC.assignZones = (floor) => floor.items.forEach(it => {
    const meta = SHC.catalog[it.kind];
    if (meta && meta.group === 'device') {
      // Devices have no real position: the zone is chosen manually.
      // Only clear a zone that no longer exists (e.g. the zone was deleted).
      if (it.zoneId && !floor.zones.some(z => z.id === it.zoneId)) it.zoneId = null;
      return;
    }
    const z = SHC.zoneAt(floor, it.x, it.y);
    it.zoneId = z ? z.id : null;
  });

  // Copy an item on the same floor: new id, new tag, next free label number, small offset.
  // Links are not copied (connections belong to the Solutions page). Per-item overrides are copied.
  SHC.duplicateItem = (floor, it) => {
    const project = SHC.app.project;
    const base = (it.label || 'Item').replace(/\s*\d+$/, '') || 'Item';
    let n = 1;
    while (floor.items.some(i => i.label === base + ' ' + n)) n++;
    const copy = {
      id: SHC.uid('itm'), tag: SHC.nextTag(project, it.kind), kind: it.kind, label: base + ' ' + n,
      x: Math.min(floor.w, SHC.snap((it.x || 0) + 20)),
      y: Math.min(floor.h, SHC.snap((it.y || 0) + 20)),
      rot: it.rot || 0, circuit: it.circuit || '', zoneId: it.zoneId || null
    };
    if (Number.isFinite(it.loadW)) copy.loadW = it.loadW;
    if (it.platform) copy.platform = it.platform;
    if (it.brand) copy.brand = it.brand;
    if (it.code) copy.code = it.code;
    if (it.control) copy.control = Object.assign({}, it.control);
    if (Array.isArray(it.comms)) copy.comms = it.comms.slice();
    if (Array.isArray(it.extraCircuits) && it.extraCircuits.length) copy.extraCircuits = it.extraCircuits.slice();
    floor.items.push(copy);
    SHC.assignZones(floor);
    return copy;
  };
})();