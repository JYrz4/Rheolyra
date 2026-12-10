# Third-party notices and distribution inventory

The project licence is in `LICENSE`. This inventory describes the application build and the Windows x64 portable package.

| Component | Origin and licence | Distributed files or notice |
| --- | --- | --- |
| KaTeX 0.19.1 | MIT, Khan Academy and contributors. npm tarball pinned by `package-lock.json`. [Upstream source and licence](https://github.com/KaTeX/KaTeX/tree/v0.19.1) | Bundled renderer and stylesheet. `app/LICENSE-KATEX.txt` is the complete notice from the npm package. |
| KaTeX font data | SIL Open Font License 1.1, with Design Science and Khan Academy notices and reserved font names in the font metadata. The font tooling source repository also carries MIT. [Released font files](https://github.com/KaTeX/KaTeX/tree/v0.19.1/fonts) · [Font tooling licence](https://github.com/KaTeX/katex-fonts/blob/56e79c93c88c9054b017cc92e496b383e0bf82d7/LICENSE) | Released KaTeX font faces in TTF, WOFF and WOFF2. `app/LICENSE-KATEX-FONTS.txt` has the full OFL and attribution. `app/LICENSE-KATEX-FONTS-MIT.txt` reproduces the separate tooling notice. |
| Vite 8.4.1 | MIT core. Build tool pinned in the npm lockfile. [Vite licence](https://github.com/vitejs/vite/blob/v8.4.1/LICENSE.md) | The HTML entry emits Vite's module-preload polyfill. The full notice shipped by the installed Vite package is retained in `app/LICENSE-VITE.txt`. |
| Node.js 24.24.0 LTS, Windows x64 | MIT plus upstream bundled notices, including components such as V8, OpenSSL and libuv. [Official binary and signed checksums](https://nodejs.org/dist/v24.24.0/) | `runtime/node.exe` and the official, complete `runtime/LICENSE-NODE.txt`. The runtime folder also contains upstream checksum evidence. |

The browser bundle uses the KaTeX API. Commander appears in the npm dependency graph for KaTeX's CLI and is outside the browser bundle. TypeScript, Playwright, test dependencies and the npm package tree are used to develop or build the application. The portable runtime ships only the upstream Node.js executable and its licence alongside verification evidence. System fonts used by the operating system are selected through local CSS fallback lists and remain installed by the user's system.

`docs/npm-dependencies.tsv` enumerates direct, transitive and platform-optional lockfile entries with their declared licence, source URL and integrity string. Regenerate it with `node scripts/dependency-inventory.mjs` after changing the lockfile. `SHA256SUMS.txt` in the portable folder identifies every file produced by packaging. The app's own schematic symbols, favicon, screenshots, educational text and curated circuit data are project material under the project licence. Their provenance, including AI-assisted development, is described in [docs/PROVENANCE.md](docs/PROVENANCE.md).

## Resumen en español

KaTeX se distribuye bajo MIT. Sus fuentes incorporan los avisos de Design Science y Khan Academy y la licencia SIL OFL 1.1. Se incluye el aviso del polyfill que genera Vite y la licencia completa de Node.js con los avisos de sus componentes. El inventario TSV cubre las dependencias del lockfile, incluidas las específicas de plataforma, y el manifiesto del ZIP identifica los archivos distribuidos.
