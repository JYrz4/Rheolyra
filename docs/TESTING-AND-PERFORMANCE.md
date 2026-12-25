# Testing and performance / Pruebas y rendimiento

## Test commands

Install dependencies with `npm ci --ignore-scripts`. Install the Chromium version selected by Playwright with `node node_modules/@playwright/test/cli.js install chromium`. On Linux CI, `node node_modules/@playwright/test/cli.js install --with-deps chromium` also installs the browser's system libraries.

| Command | Coverage |
| --- | --- |
| `npm run test:quick` | Regular Vitest suite for reference circuits, geometry, storage, presentation, launcher and performance. |
| `npm run test:audit` | Deterministic mathematical and editor sweeps using fixed seeds, independent checks and per-test timeout headroom. |
| `npm test` | Both Vitest suites. |
| `npm run test:native` | Standalone Node tests for numerical presentation, accessibility and CSV. |
| `npm run test:e2e` | Real-browser tests against the verified build, covering editor, persistence, modes, presentation and a loopback-only browser exercise. |
| `npm run verify:all` | Type checking, production build and all test suites. |

If a compatible Chromium is available locally, `RHEOLYRA_CHROMIUM=/absolute/path/to/chromium` selects it with the browser sandbox enabled. After building, `python3 tests/presentation/portable-local-qa.py` stages the production app in a temporary directory, runs the actual restricted portable server with locally installed pinned Node and Chromium, tests shutdown/restart and rejects a deliberately tampered build. This is a Linux server-path check, not a signed Windows package or native installer check. Set `OHMNIA_E2E_EXTERNAL=1` and `OHMNIA_E2E_PORT` to run Playwright against an already-running portable package on loopback. The Windows CI job launches an extracted package with a system-only PATH. `npm run test:e2e:docs` writes documentary images under `test-results/`. Review them before copying individual files to `docs/screenshots/`.

## Pruebas de regresión

Las pruebas de referencia comparan las magnitudes calculadas con resultados independientes. La auditoría del editor comprueba topología y defectos de dibujo mediante un oráculo independiente. Los barridos exhaustivos conservan las mismas semillas y casos cada vez. Las pruebas de persistencia usan IndexedDB simulado para las transacciones y Chromium con pestañas reales para comprobar borradores, conflictos y restauraciones.

Usa `npm run test:quick` para las comprobaciones habituales, `npm run test:audit` para los barridos y `npm run verify:all` para la validación completa. Las capturas regeneradas se guardan bajo `test-results/`. Revisa y copia manualmente a `docs/screenshots/` las que deban formar parte de la documentación.

## Contraste con un oráculo independiente

`python tests/oracle/exact_check.py --cases 1000 --seed 1` genera circuitos aleatorios, los resuelve con aritmética racional exacta (sólo la biblioteca estándar de Python) y compara cada tensión y corriente con el motor de TypeScript. Termina con error si una diferencia relativa supera `--max-error` o si se acepta un circuito singular. El error se mide sobre cada magnitud, así que con valores entre 1 mΩ y 1 GΩ algunas corrientes ínfimas pueden estar limitadas por el condicionamiento. El motor puede rechazar resultados, y contrasta DC pequeña de escala extrema con aritmética racional acotada. Los informes indican rechazos, magnitudes retenidas y avisos, no solo el error de resultados aceptados. Requiere Python 3.11 y Node.js 24; no forma parte de `verify:all`.

## Capturas documentales

Las capturas de [docs/screenshots](screenshots/) se generan en Chromium con datos sintéticos. Después de compilar, usa `npm run test:e2e:docs` para las diez capturas generales y `npm run test:e2e -- tests/e2e/ac-frequency.spec.ts -g "plots a real filter"` para las de fasores y Bode.

## Performance / Rendimiento

`tests/perf/benchmark.test.ts` measures netlist construction, analysis and report generation for resistor ladders of 10 to 1,000 components. The strict latency budget is measured separately with `npm run test:perf`; the full Vitest suite limits concurrent audit workers to reduce CPU contention without relaxing the threshold. The GPU-disabled Chromium benchmark in `tests/e2e/ohmnia.spec.ts` measures opening, editing and rendering circuits of 10 to 300 components. It reports elapsed time, DOM node count and used JS heap. Set `OHMNIA_CPU_THROTTLE` to repeat the browser benchmark with CPU throttling via CDP. Use the same hardware, browser and throttling factor when comparing results.

El banco de Node mide grafo, análisis e informe con escaleras de 10 a 1.000 componentes. El banco de Chromium sin GPU mide apertura, edición, renderizado y consumo de memoria JS con circuitos de 10 a 300 componentes. Usa `OHMNIA_CPU_THROTTLE` para aplicar ralentización por CDP. Controla el hardware, la versión del navegador y el factor de ralentización al comparar resultados.
