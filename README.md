# Rheolyra

[Español](README.es.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Rheolyra is an open-source educational project built by a student, for students. It is an offline browser laboratory for students and educators learning to draw and analyse linear DC and steady-state sinusoidal AC circuits. The DC laboratory includes academic methods, guided work, exercises and exams. The AC laboratory includes reactive components, RMS phasors, differential probes, and linear or logarithmic frequency sweeps with Bode plots.

**Rheolyra 1.4.1** · [Release notes](docs/RELEASE-1.4.1.md#english) · [Change log](CHANGELOG.md) · [AC guide](docs/AC-EXPERIMENTAL.md).

![Magnitude and phase Bode plots beside an RC filter in the editor](docs/screenshots/12-ac-bode.png)

[DC worked example](docs/screenshots/02-mandatory-12v-step-by-step.png) · [AC phasor view](docs/screenshots/11-ac-phasors.png)

## Run the application

**Distribution.** Rheolyra 1.4.1 is a corrective update distributed as source code. Build or run it from source using the instructions below. A signed portable package and Windows installer for this version are not available.

**Windows 11 x64, source (no administrator needed).** Install the official Node.js x64 version [24.24.0](https://nodejs.org/) from [`.node-version`](.node-version), with npm and PATH enabled. Extract the repository ZIP fully, open PowerShell in its root (the folder containing `package.json`) and run:

```powershell
node --version
npm.cmd ci --ignore-scripts --no-audit --fund=false
npm.cmd run build
npm.cmd run start
```

The first dependency install requires Internet access. The verified server opens on `http://127.0.0.1:4178/`; open that address when the console reports it ready, and keep the console open (Ctrl+C to stop). Use `npm.cmd` rather than bypassing script execution policy. If port 4178 is in use, close the known older Rheolyra instance, rather than terminating an unrelated process. Subsequent use can launch `Iniciar-Rheolyra.cmd` from the extracted folder after the dependencies are installed. The maintainer has tested this launcher on Windows 11 with Node.js 24.24.0 and the required dependencies.

**Linux/macOS or UI development.** Install the pinned Node version and run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run dev
```

Open the loopback URL printed by Vite. Use `npm run start` for the verified production server on the portable origin. This command prints the verified server address.

Projects live in IndexedDB and are associated with the browser profile and exact origin. The signed portable design and source production server use `http://127.0.0.1:4178`. The separate historical Windows test-installer uses port 5184; a signed public installer for 1.4.1 is not available. The Vite development server uses port 5173. Export a backup before moving between profiles, origins, or computers. The application UI and full user manual are currently in Spanish.

The 1.4 family uses a library separate from 1.3.1, even on the same origin. Compatible 1.4 development, RC and stable builds use the same library on the same profile and origin. To move from 1.3.1, export its complete library, retain the original file, and import a copy into 1.4 using **Merge**. To return to 1.3.1, use its existing library or restore that original file in 1.3.1. A schema 3 backup cannot be used to reconstruct a 1.3.1 library that was previously overwritten and has no compatible copy.

Use a separate browser profile with synthetic data when testing changes. Review external contributions on hosted CI before running them.

## Develop and verify

```sh
node node_modules/@playwright/test/cli.js install chromium
npm run verify:all
```

On Linux, install the browser's system dependencies if your distribution needs them. See the [development guide](CONTRIBUTING.md) for fast checks and the [verification guide](docs/TESTING-AND-PERFORMANCE.md) for exhaustive tests and screenshots.

- [Architecture overview](docs/ARCHITECTURE.en.md) and [technical detail in Spanish](docs/ARCHITECTURE.md)
- [User manual in Spanish](MANUAL-DE-USUARIO.md) and [portable packaging in English and Spanish](docs/DISTRIBUCION.md)
- [Licences and third-party inventory](THIRD-PARTY-NOTICES.md)

Rheolyra uses ideal linear circuit models. AC results use RMS values, a common frequency and the passive sign convention. Sweeps allow up to 256 samples, with gaps where the solver cannot authorise a result. Time-domain simulation and nonlinear devices are outside this release. Report output and circuit diagrams can be exported as files for use outside the application. The project includes the [MIT licence](LICENSE) and separate third-party notices.

Rheolyra was developed with AI coding assistants under the maintainer's direction. It evolved from *Ohmnia* and *Ohmnia-OSS*, earlier versions developed before the current Rheolyra repository was established. Those repositories are archived privately as historical predecessors, so the commit dates in this repository do not represent the entire development timeline. Some internal identifiers retain the Ohmnia name for compatibility with existing libraries and backups. See [provenance and AI-assisted development](docs/PROVENANCE.md).
