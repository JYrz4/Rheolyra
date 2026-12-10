# Rheolyra

[Español](README.es.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Rheolyra is an offline browser laboratory for drawing and analysing linear DC circuits. It shows the reasoning behind an answer using series/parallel reduction, nodal and mesh analysis, superposition, and Thévenin and Norton equivalents. Guided, exercise and exam modes share the same circuit editor.

![Rheolyra shows the calculations for a 12 V circuit](docs/screenshots/02-mandatory-12v-step-by-step.png)

## Run the application

**Distribution.** The initial public distribution is source-only. The Windows portable package remains a separate maintainer project.

**From source.** Install the Node.js version in [`.node-version`](.node-version), then run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run dev
```

Open the loopback URL printed by Vite. Use `npm run start` for the verified production server on the portable origin. This command prints the verified server address.

Projects live in IndexedDB and are associated with the browser profile and exact origin. The portable and production server use `http://127.0.0.1:4178`. The Vite development server uses port 5173. Export a backup before moving between profiles, origins, or computers. The application UI and full user manual are currently in Spanish.

Use a separate browser profile with synthetic data when testing changes. The production server shares the portable library origin. Review external contributions on hosted CI before running them.

## Develop and verify

```sh
node node_modules/@playwright/test/cli.js install chromium
npm run verify:all
```

On Linux, install the browser's system dependencies if your distribution needs them. See the [development guide](CONTRIBUTING.md) for fast checks and the [verification guide](docs/TESTING-AND-PERFORMANCE.md) for exhaustive tests and screenshots.

- [Architecture overview](docs/ARCHITECTURE.en.md) and [technical detail in Spanish](docs/ARCHITECTURE.md)
- [User manual in Spanish](MANUAL-DE-USUARIO.md) and [portable packaging in English and Spanish](docs/DISTRIBUCION.md)
- [Licences and third-party inventory](THIRD-PARTY-NOTICES.md)

Rheolyra is intended for learning and working with ideal linear DC circuit models. Report output and circuit diagrams can be exported as files for use outside the application. The project includes the [MIT licence](LICENSE) and separate third-party notices.

Rheolyra was developed with AI coding assistants under the maintainer's direction. It was previously developed under the working name *Ohmnia*, which some internal identifiers keep for compatibility with existing libraries and backups. See [provenance and AI-assisted development](docs/PROVENANCE.md).
