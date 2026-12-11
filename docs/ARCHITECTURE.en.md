# Architecture

Rheolyra is a TypeScript browser application. Vite compiles the HTML, CSS and JavaScript. Runtime assets, including math typesetting fonts, are local to the application. The [Spanish architecture notes](ARCHITECTURE.md) cover geometry and backup policy in more detail.

- `src/core/model/` defines schematics and builds the netlist from terminal attachments, shared endpoints and explicit junctions. An isolated crossing does not join nodes.
- `src/core/math/` solves ideal linear DC and steady-state sinusoidal AC models in SI units with double precision. Modified nodal analysis supplies reference quantities, while academic methods produce steps and diagrams for their applicable topologies. Display rounding is handled separately by `src/core/presentation.ts`.
- `src/editor/` controls the SVG editor, routing and history. Drag and keyboard movement share the same candidate geometry. A commit must preserve terminal connectivity and avoid new ambiguous geometry.
- `src/persistence/` owns IndexedDB, migrations and backup validation. Project writes compare an opaque revision token inside the write transaction. Drafts preserve generations and writer identity. The UI coordinates saves within one editor session and waits for pending saves before switching projects.
- `src/export/` creates reports, CSV, SVG and PNG. The backup repository handles JSON and optionally encrypted backups. This encryption applies to backup files. Browser storage remains local to the current profile and origin.
- `scripts/` builds the identity manifest and static server. The external PowerShell launcher authenticates the release before starting the bundled runtime. The process binds only to loopback and refuses an occupied port. See the [distribution guide](DISTRIBUCION.md).

Display names live in `src/branding.ts` and feed the page title and UI. A future rename also needs a pass over distribution labels, filenames, screenshots and documentation. Keep the 1.4 family storage namespace stable and distinct from 1.3.1. The backup format and loopback service remain compatible. The AC Worker builds topology once per sweep and calls the same diagnostic gate as the editor. See the [AC and migration guide](AC-EXPERIMENTAL.md).
