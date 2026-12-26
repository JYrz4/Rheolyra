# Rheolyra 1.4.1 — actualización correctiva / corrective update

## Español

Corrección de Rheolyra 1.4.0, sin cambio de esquema ni incorporación del análisis transitorio. Corrige validaciones y precisión DC/AC en escalas extremas, persistencia entre pestañas, entrada numérica española, accesibilidad por teclado y rendimiento de reducción serie/paralelo.

**Actualización:** exporta la biblioteca y conserva el original. En el mismo origen y perfil compatible (familia 1.4), la biblioteca existente permanece accesible. Si cambia el origen, importa una copia con «Combinar». No confundas el puerto de la copia de prueba Windows (5184) con el del lanzador fuente (4178). Esta versión se distribuye como código fuente; no incluye un instalador firmado.

En redes muy mal condicionadas, el cálculo puede rechazar resultados o retener magnitudes. No implica certificación de ingeniería ni simulación de circuitos no lineales o transitorios. Los resultados AC son fasores RMS de régimen permanente. Consulta el [procedimiento técnico de pruebas](TESTING-AND-PERFORMANCE.md).

## English

Corrective update following Rheolyra 1.4.0, retaining schema 3 without time-domain analysis. It addresses DC/AC validation and accuracy across extreme scales, multi-tab persistence, Spanish numeric notation, keyboard accessibility and series/parallel reduction performance.

**Upgrade:** export the library and retain the original. Compatible 1.4 builds share storage when using the same profile and origin. Import a copy using Merge if the origin changes. The test Windows installer's port (5184) differs from the source launcher's (4178). This version is distributed as source code; it does not include a signed installer.

Poorly conditioned circuits may be refused or some quantities withheld. The lab remains an ideal linear DC and steady-state RMS phasor AC tool, not certified engineering software or a nonlinear/transient simulator. See the [verification guide](TESTING-AND-PERFORMANCE.md).
