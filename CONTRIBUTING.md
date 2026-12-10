# Contributing

Issues and pull requests in English or Spanish are welcome. For bugs, include the app version, browser, OS, steps, and the expected and observed result. Use a minimal circuit with synthetic data. Report suspected security problems [privately](SECURITY.md).

1. Use the version in `.node-version` and install the locked dependencies with `npm ci --ignore-scripts`.
2. Run `npm run dev` for live development on loopback. Keep changes focused and follow existing TypeScript conventions.
3. Run `npm run typecheck`, `npm run test:quick`, and the tests relevant to the change. Use `npm run verify:all` before proposing changes to electrical behaviour, persistence, the editor, or exports.
4. Describe the change, tested behaviours and compatibility impact in the pull request. Identify the source and licence of any new third-party resource. Review the [architecture](docs/ARCHITECTURE.en.md) and [test guide](docs/TESTING-AND-PERFORMANCE.md).

Review workflow, dependency and install-script changes as data before approving a fork run. Avoid using a personal browser profile with a test copy of the app.

### Licensing and provenance of contributions

- By submitting a contribution you agree that it is licensed under the project's [MIT licence](LICENSE), the same terms under which you received the project, and you confirm that you have the right to submit it.
- Do not add text, exercises, images, symbols or code copied from books, courses, websites or other projects unless their licence is compatible with MIT and you name the source, licence and required attribution in the pull request and in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- AI-assisted contributions are welcome. Say in the pull request which parts were AI-assisted, and review, test and take responsibility for them as for your own work. Do not submit generated material that reproduces third-party content. See [docs/PROVENANCE.md](docs/PROVENANCE.md).

## Contribuir

Aceptamos incidencias y pull requests en español e inglés. Al informar de un error, incluye la versión de la aplicación, el navegador, el sistema, los pasos y el resultado esperado y observado. Utiliza un circuito mínimo con datos sintéticos. Comunica las posibles vulnerabilidades [por vía privada](SECURITY.md#comunicación-privada-de-vulnerabilidades).

1. Usa la versión de `.node-version` e instala las dependencias fijadas con `npm ci --ignore-scripts`.
2. Ejecuta `npm run dev` para desarrollar en loopback. Limita el cambio al objetivo y sigue las convenciones TypeScript existentes.
3. Ejecuta `npm run typecheck`, `npm run test:quick` y las pruebas pertinentes. Usa `npm run verify:all` antes de proponer cambios al cálculo, la persistencia, el editor o las exportaciones.
4. Describe el cambio, las pruebas realizadas y el impacto sobre la compatibilidad. Indica el origen y la licencia de cualquier recurso de terceros nuevo. Consulta la [arquitectura](docs/ARCHITECTURE.md) y la [guía de pruebas](docs/TESTING-AND-PERFORMANCE.md).

Revisa workflows, dependencias y scripts de instalación como datos antes de aprobar la CI de un fork. Usa un perfil de navegador separado para las pruebas con datos sintéticos.

### Licencia y procedencia de las aportaciones

- Al enviar una aportación aceptas que se licencia con la [licencia MIT](LICENSE) del proyecto, en los mismos términos en que lo recibiste, y confirmas que tienes derecho a aportarla.
- No añadas textos, ejercicios, imágenes, símbolos ni código copiados de libros, cursos, webs u otros proyectos, salvo que su licencia sea compatible con MIT y indiques en el pull request y en [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) el origen, la licencia y la atribución exigida.
- Se aceptan aportaciones asistidas por IA. Indica en el pull request qué partes lo son y revísalas, pruébalas y asume su responsabilidad como si fueran propias. No envíes material generado que reproduzca contenido de terceros. Consulta [docs/PROVENANCE.md](docs/PROVENANCE.md).
