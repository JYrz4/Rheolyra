# Changelog

## [1.4.2] - Candidata privada RHE-304

- Conserva las corrientes DC pequeñas frente a grandes inyecciones opuestas con suma compensada.
- Evita residuos fasoriales artificiales de fases opuestas y certifica árboles pasivos AC fuera de resonancia.
- Propaga referencias de potencial cero por equipotenciales demostrados; mantiene los controles de singularidad y cierre.
- Conserva la familia 1.4, el esquema de biblioteca y los umbrales existentes. Sin funciones transitorias.

## [1.4.1] — Correcciones RHE-300 y RHE-301

- Las corrientes de elementos con valores muy dispares (por ejemplo 1 µΩ en serie con 1 GΩ) ya no se obtienen restando potenciales casi iguales. El error llegaba al 3,6 % sin que las comprobaciones lo señalaran. La tolerancia de KCL, KVL y potencia se mide ahora contra las magnitudes reales del circuito.
- Las ramas por las que no puede circular corriente se detectan en el grafo y valen exactamente cero, en DC y AC. Dejan de rechazarse circuitos válidos y una resistencia total abierta se presenta como infinita. Mallas, Thévenin y superposición coinciden con el resultado directo en esos casos.
- El almacenamiento vuelve a abrirse si otra pestaña cierra la conexión, y los errores de almacenamiento de la biblioteca se muestran.
- El borrado permanente pide una segunda pulsación. El separador de paneles se maneja con el teclado. Se corrigen nombres accesibles, contrastes del tema claro y etiquetas del informe.
- Añade un contraste independiente con aritmética racional exacta en `tests/oracle/`. Para redes DC pequeñas de escala extrema, contrasta y obtiene diferencias/corrientes mediante ecuaciones físicas racionales, con límite de tamaño, antes de redondear a float64.
- Acelera la reducción serie/paralelo de nodos de grado alto. Corrige agrupación española de miles (1.200 Ω), coma decimal y marcas de resistencia (4k7); rechaza subdesbordamiento.
- Separa terminales y componentes accesibles por teclado, estados de selección y regiones desplazables. Conserva el esquema 3 y el mismo origen de la familia 1.4.
- Parametriza la versión del instalador de prueba sin cambiar su origen ni ruta lógica de biblioteca. Consulta [notas de la versión](docs/RELEASE-1.4.1.md).

## [1.4.0] — Laboratorio de corriente alterna

- Integra el análisis sinusoidal lineal en régimen permanente en el editor, con condensadores, inductores, fuentes sinusoidales e instrumentos ideales. Incluye fasores RMS, potencia compleja y procedimientos de resolución.
- Añade barridos lineales y logarítmicos cancelables, diagramas de Bode con referencias diferenciales y ejemplos de filtros. Los resultados sin fiabilidad numérica suficiente se omiten, con huecos en los barridos.
- Mantiene la biblioteca de las compilaciones compatibles de la familia 1.4 en el mismo perfil y origen. Conserva separada la biblioteca de 1.3.1 y documenta la importación explícita y el retorno.
- Conserva el comportamiento eléctrico de RC2, incluidas las comprobaciones de cierre y el tratamiento de modos internos LC. Consulta las [notas de publicación bilingües](docs/RELEASE-1.4.0.md).

## [1.4.0-rc.2] — Corrección matemática

- Reduce subredes pasivas de un solo borne cuando su solución interna es única. Mantiene la protección frente a modos LC singulares o próximos a resonancia.
- Identifica el residuo y el nodo o rama responsables de un rechazo. Añade expectativas individuales para E9 y referencias de precisión ampliada también para corriente y potencia compleja.

## [1.4.0-rc.1] — Candidata de publicación

- Añade análisis AC sinusoidal en el editor con condensadores, inductores, fuentes de tensión y corriente, instrumentos ideales y procedimientos de resolución.
- Incorpora fasores RMS, barridos cancelables, Bode con referencias diferenciales y ejemplos RC, RL y RLC. El análisis omite magnitudes no fiables y explica los huecos del barrido.
- Separa la biblioteca 1.4 de la estable 1.3.1. Conserva la biblioteca de desarrollo 1.4 en el mismo perfil y origen. Documenta importación explícita, copia previa y retorno.
- Evita falsos rechazos de KCL eliminando las incógnitas de las hojas pasivas sin excitación, cuya corriente es exactamente cero.
- Comprueba en navegador las compilaciones de 1.3.1, 1.4.0-dev.1 y 1.4.0-rc.1 sobre un mismo origen y valida el Worker con el servidor de producción.

## Cambio de identidad — Rheolyra 1.3.1

- El proyecto pasa a llamarse **Rheolyra**. Cambian el nombre visible, la documentación, los metadatos del paquete y los nombres de los archivos descargados. Se conservan la base `ohmnia_lab_db`, el formato `ohmnia-backup`, las claves de almacenamiento y sincronización, el servicio de salud local y el origen `http://127.0.0.1:4178`, de modo que las bibliotecas y copias existentes siguen funcionando.
- Añade `docs/PROVENANCE.md` con la procedencia del material y el desarrollo asistido por IA, y la política de licencia de las aportaciones en `CONTRIBUTING.md`.
- Las entradas anteriores conservan el nombre de trabajo Ohmnia.

## [1.3.1] — Candidata de endurecimiento

- Firma de distribución y verificación previa al runtime, sin reutilizar puertos ocupados.
- Servidor de activos con permisos de Node limitados y políticas HTTP más estrictas.
- Guardas de restauración y exportación con el mismo formato y origen de biblioteca. Validación Windows pendiente.

## [1.3.0] — Open-source review candidate

- Separa las capturas de pruebas de las capturas de documentación. Añade CI, procesos de contribución y notificación privada, e inventarios de dependencias y distribución.
- Coordina guardados e instantáneas de la misma sesión, y comparte la lógica de desplazamiento entre teclado y puntero. Conserva el esquema de persistencia y los formatos de intercambio.
- Actualiza el paquete portátil a Node.js 24.24.0 LTS y conserva los avisos completos y la evidencia de procedencia del runtime.

- **Editor.** Enrutador ortogonal que, al mover o rotar, vuelve a trazar los cables sin cruzar símbolos, terminales ni uniones y sin solapes. Rotación horaria y antihoraria (`R` / `Mayús+R`), rotación de grupos, orientación equivalente en resistencias e interruptores y desplazamiento mínimo cuando el giro en el sitio tocaría otro nodo. Orientación previa a la colocación con vista fantasma, `Mayús+flechas`, `Ctrl+A`, `Esc` para deseleccionar. Se rechazan los contactos engañosos (terminal sobre un cable, cable sobre un símbolo).
- **Aprendizaje.** Guía integrada (Ayuda / `?`), indicaciones según la herramienta, panel inicial guiado, descripción de cada método y motivo de no aplicabilidad, y cómo resolver cada diagnóstico. Diálogos accesibles con `Esc` y retorno de foco.
- **Presentación.** Los procedimientos muestran los valores calculados largos con 6 cifras significativas, o todas a elección. Los datos del enunciado y la exportación SI conservan siempre todas las cifras. Etiquetas en vivo en dos líneas sin solaparse.
- **Distribución.** Paquete portátil autocontenido con runtime de Node.js y servidor estático verificado (manifiesto SHA-256, CSP, Host estricto), en el mismo origen que 1.2.
- La versión de las copias de seguridad procede de `package.json`. La barra superior cabe en una fila a 1366 px.

- **Verificación y accesibilidad.** Guarda geométrica completa (tramos compartidos, uniones aparentes, cables por el interior de símbolos, símbolos superpuestos o demasiado próximos) con reparación de rutas en mover, rotar, colocar y duplicar. Datos con potencia de diez protegidos de la abreviación y prefijos sin artefactos binarios. Verificación del paquete completo al arrancar. Identidad de compilación independiente de los finales de línea. Empaquetador con procedencia verificada del runtime y destinos nuevos. Etiquetas accesibles en inspector, herramientas, ejercicio y examen.

## [1.2.0] — Correcciones para validación independiente

- Revisiones opacas, retención de generaciones, adopción exacta, restauraciones transaccionales y cuarentena de registros históricos.
- Correcciones de MNA, nodos, mallas, inversa, superposición y equivalentes. Trazas de eliminación para sistemas pequeños y clasificación por magnitud.
- Edición y equivalentes que preservan la conectividad, navegación por teclado, contraste revisado y cálculo diferido para esquemas grandes.
- Importación de circuitos JSON, bibliotecas numeradas, PNG acotado, impresión paginada y cabeceras cifradas autenticadas.
- Lanzador Windows con validación de identidad y activos, puertos normalizados y bloqueo exclusivo del propietario. Avisos de terceros en la compilación.

## [1.1.0] — 2026-12-02 (Estabilización y Protección de Datos)

### Corregido y Reforzado
- **Concurrencia atómica en IndexedDB (`src/persistence/repository.ts`, `src/persistence/sha256.ts`):** Eliminada la carrera TOCTOU entre lectura de revisión, cálculo asíncrono de checksum y escritura en `saveProject`. La comprobación de revisión, actualización y preservación de borradores rechazados ocurren ahora en una única transacción `readwrite` atómica utilizando SHA-256 síncrono FIPS 180-4, junto con cola de serialización por proyecto en el cliente.
- **Borradores inmediatos por pestaña y generación (`src/persistence/migrations.ts`, `src/ui/app.ts`):** Eliminado el retardo de 300 ms al proteger borradores. Nuevo esquema IndexedDB `v3` (`drafts_v3`, clave `projectId::tabId`) con migración automática sin pérdida de borradores `v1/v2` y recálculo de checksums coherentes. Se confirma únicamente la generación exacta persistida y se bloquea la fuga de temporizadores al cambiar de proyecto.
- **Respaldos consistentes y restauración segura (`src/persistence/repository.ts`, `src/ui/panels/Modals.ts`):** `exportBackup` lee proyectos, papelera, instantáneas y borradores en una única transacción `readonly`. `restoreBackup` valida límites de tamaño/esquema, evita sobrescrituras silenciosas mediante estrategias de colisión (`keep_both`, `skip`, `reject`) y exige confirmación explícita con opción de copia previa para restauraciones destructivas (`replace`).
- **Cifrado endurecido (`src/persistence/crypto.ts`):** Elevado a `600 000` iteraciones PBKDF2-HMAC-SHA256 con política de contraseña robusta, límites de iteraciones externas (`200 000`–`2 000 000`) manteniendo compatibilidad con copias `v1.0` (`210 000`), y validación estricta del sobre AES-GCM-256 antes de decodificar.
- **Lanzador seguro (`INICIAR_OHMNIA.cmd`, `scripts/launcher-helper.mjs`, `public/ohmnia-health.json`):** Identificación real del servicio mediante `/ohmnia-health.json`, detección de puertos ocupados por servicios ajenos sin detener procesos externos ni cambiar silenciosamente el origen IndexedDB, bloqueo atómico contra arranques simultáneos, comprobación de Node.js ≥ 20, dependencias y compilación obsoleta.
- **Seguridad y validación:** Endurecido escape HTML en listas/tablas, opciones restrictivas en KaTeX (`trust: false`), validación estricta de identificadores, clasificación de `QuotaExceededError`, neutralización CSV con espacios iniciales y refuerzo de `.gitignore`.

## [1.0.0] — 2026-12-02

### Añadido
- Motor matemático determinista de corriente continua (DC) con Análisis Nodal Modificado (MNA), eliminación gaussiana con pivoteo parcial escalado, detección de singularidad/incompatibilidad/mal condicionamiento y verificación de conservación KCL/KVL/potencia.
- Métodos académicos alternativos reales: Reducción Serie-Paralelo (con esquemas equivalentes intermedios en SVG), Análisis por Nodos (KCL + supernodos), Análisis por Mallas (ciclos fundamentales), Superposición y Equivalentes de Thévenin/Norton.
- Resolvedor paso a paso en 10 secciones con fórmulas renderizadas en KaTeX offline.
- Resolvedor inverso determinista controlado con detección de insuficiencia y contradicción de datos.
- Editor de circuitos SVG interactivo con símbolos IEC y ANSI, cableado ortogonal, uniones explícitas vs cruces aislados, selección múltiple, deshacer/rehacer y atajos de teclado.
- Tabla de magnitudes sincronizada, modos de trabajo (Laboratorio libre, Resolver ejercicio, Aprendizaje guiado, Modo examen, Biblioteca vacía de inicio con ejemplos opcionales) y herramientas complementarias.
- Persistencia local en IndexedDB (`ohmnia_lab_db`) con autoguardado, borradores recuperables, papelera, instantáneas, detección de conflictos entre pestañas (`BroadcastChannel`) y copias portátiles JSON con cifrado opcional `PBKDF2 + AES-GCM-256`.
- Exportaciones SVG, PNG (2×), CSV seguro (anti-inyección de fórmulas), JSON e Informe Académico imprimible / PDF.
- Suites automatizadas de pruebas matemáticas, de persistencia, rendimiento (10, 50, 100, 300 componentes) y E2E en Playwright.
