# Smart Home Configurator

A browser-only design assistant for smart buildings and smart homes. Import a floorplan, draw zones, place appliances and devices, assign circuits, connect devices to appliances, and export a bill of materials. It is a demo and design tool, not a certified engineering tool.

Everything runs in the browser with plain HTML, CSS and JavaScript. There is no backend, no build step and no dependencies. Data is stored locally in IndexedDB and works offline.

## Features

- **Building**
  - Multiple floors per building.
  - Import a floorplan image (JPG, PNG or WebP).
  - Draw polygon zones and edit their vertices.
  - Place appliances, then move, rotate, duplicate and delete them.
  - Zoom and pan the floorplan; adjust symbol size and show or hide labels.
  - Schematic **Electrical view** with supply, distribution board, protection devices and L/N/PE conductors.
- **Configuration**
  - Appliance and device types with category, subcategory, brand, code, default load, electrical connections, inputs and outputs, protocols, behaviour and custom SVG symbol.
  - Custom types.
  - Item tables with search, sort, filters, per-item overrides and duplication.
  - Circuits with voltage, protection, cable and load checks.
- **Solutions**
  - Single-line style diagram: busbar on top, one feeder per circuit.
  - Load, signal and communication connections with port checks.
  - Automation rules (when a device event happens, run an action on another item).
  - Validation checks for ports, protocols, circuits and automation paths.
  - Mouse wheel zoom and drag to pan.
- **Projects**
  - Create, open, edit, duplicate and delete projects.
  - Import and export projects as JSON.
  - Reusable packages (templates, for example a 1-bedroom apartment).
  - Export BOM (CSV), Items (CSV) and a printable Report (PDF via browser print), each with a Provider column.
- Undo and redo (Ctrl+Z, Ctrl+Y) and autosave.

## Getting started

No installation is needed.

1. Clone or download this repository.
2. Serve the folder with any static server, for example:

   ```bash
   # Python
   python -m http.server 8000

   # or Node.js
   npx serve .
   ```

3. Open `http://localhost:8000/` in a modern browser (Chrome, Edge, Firefox or Safari).

Opening `index.html` directly from the file system often works too, but some browsers restrict IndexedDB on `file://`, so a local server is recommended.

## Project structure

```text
.
├── index.html              Dashboard
├── pages/
│   ├── building.html       Floorplan and electrical view
│   ├── configuration.html  Types, items and circuits
│   ├── solutions.html      Connections, automations and checks
│   └── projects.html       Projects, packages, import and export
├── css/
│   ├── style.css           Design tokens, base styles and layout
│   ├── components.css      Buttons, forms, tables, cards and dialogs
│   └── editor.css          Editor stage, toolbar, palette and SVG styles
└── js/
    ├── utilities.js        Helpers, DOM builders, kind table and symbols
    ├── storage.js          IndexedDB wrapper
    ├── app.js              Project state, event bus, undo/redo and autosave
    ├── navigation.js       Nav highlight, undo/redo buttons and collapsible panels
    ├── floorplan.js        SVG floorplan editor
    ├── electrical.js       Electrical view
    ├── building.js         Building page controller
    ├── configuration.js    Configuration page controller
    ├── solutions.js        Solutions page controller
    └── projects.js         Projects page controller
```

Script order matters: each file depends on the ones loaded before it (see the `<script defer>` tags in each page).

## Data and backup

- Projects are stored in this browser only (IndexedDB database `shc-db`).
- Clearing site data deletes them. Use **Projects > Export** regularly to keep backups.
- Export files are plain JSON (`*.shc-project.json` and `*.shc-package.json`) and can be imported on another machine.
- Imported files are validated and sanitised, and an import never overwrites an existing project.

## Notes and limitations

- Electrical figures are indicative only (single-phase, unity power factor). Cable ratings, diversity and compliance with AS/NZS 3000 must be verified by a licensed electrician.
- Symbols are simplified and are not a certified AS/NZS 1102 implementation.
- Solution checks cover structure only (ports, protocols, circuit assignment, automation paths).
- The **Provider** column in the exports marks items that have a specific product code. The company name is the `PROVIDER` constant in `js/projects.js`.

## Browser support

Any modern browser with IndexedDB, CSS custom properties and SVG support. A light and a dark theme are applied automatically from the system setting.

## License

Released under the MIT License. See LICENSE.md. Third-party components keep their own licenses (see the notes above).