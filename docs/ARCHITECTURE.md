# Arquitectura de Rheolyra

## Editor, grafo y cálculo

`src/editor/canvas.ts` controla el SVG. `src/editor/routing.ts` calcula los cruces y reutiliza rutas para geometrías conocidas. `src/editor/transforms.ts` mueve y rota componentes a partir de sus terminales (1.3):

- **Conexiones por vínculo.** Cada extremo de cable que sigue a un terminal queda vinculado a él (`fromTerminal`/`toTerminal`). Si el terminal abandona un punto compartido (contacto, unión o varios cables), ese punto conserva su nodo y el terminal lo alcanza con un único cable nuevo.
- **Enrutador.** `routeAvoiding` es un A* ortogonal en la rejilla de 20 px. Evita cuerpos de símbolos, terminales ajenos, uniones y vértices de cables; no recorre aristas ya ocupadas y sólo cruza cables en línea recta (cruce aislado). Penaliza giros, cruces y salidas que no sean hacia fuera del terminal. Cada cola se re-traza desde el terminal hasta el primer punto fijo del cable (una unión o su otro extremo).
- **Rotación.** `planRotation` gira en el sitio o, con varios componentes, alrededor del centro del grupo, arrastrando los cables y uniones internos (punto fijo de cables cuyos extremos alcanzan la selección). Si el giro tocaría otro nodo, prueba la orientación visualmente idéntica de una parte simétrica y después desplazamientos de hasta tres cuadros.
- **Guarda.** `transformIsSafe` exige la misma partición de terminales (`unchangedConnectivity`) y que no aparezca ningún defecto de dibujo nuevo (`newVisualConflicts`): tramos compartidos, extremos o esquinas sobre otro cable sin unión, terminal sobre un cable, cable por el interior de un símbolo y símbolos superpuestos o a menos de 6 px. Sólo examina lo modificado, con índices por línea. Antes de la guarda, una pasada de reparación vuelve a trazar los cables cambiados que participen en un defecto. Mover, rotar, colocar y duplicar usan la misma guarda; si no se cumple, la edición se cancela con una explicación. El historial conserva la estructura completa.

`src/core/model/netlist.ts` obtiene nodos con Union-Find. Las identidades de terminal, los extremos coincidentes y las uniones determinan las conexiones. Un cruce interior sin punto de unión conserva ambos conductores separados. Los esquemas de reducción emplean los nodos y aristas del grafo de cada paso.

`src/core/math/` trabaja en SI con doble precisión. El cálculo MNA suministra resultados reutilizables para cambiar de vista. La reducción guarda cambios de aristas y reconstruye una etapa bajo demanda. La interfaz pagina fórmulas, sustituye sólo el panel necesario y combina ediciones pendientes antes del cálculo de esquemas grandes.

## Persistencia y copias

La familia 1.4 conserva su propia base IndexedDB de versión 4. La edición 1.3.1 mantiene `ohmnia_lab_db`. Se intercambian datos mediante [copias explícitas](AC-EXPERIMENTAL.md#convivencia-y-recuperación). Las revisiones tienen un número para el usuario y una identidad opaca para la precondición de guardado. Un reemplazo, restauración o guardado asigna una identidad nueva. El guardado comprueba dicha identidad en la misma transacción de escritura.

Cada borrador se vincula a proyecto, pestaña, escritor, generación, versión de borrador y contenido. Las escrituras comparan versiones en la transacción. La adopción sólo elimina la versión exacta incorporada. Una edición histórica se protege de forma independiente hasta que el usuario crea una nueva revisión. `BroadcastChannel` avisa a las pestañas de cambios y `sessionStorage` ofrece recuperación auxiliar durante la sesión. La confirmación visible espera a `oncomplete` de IndexedDB. La UI serializa guardados e instantáneas por sesión y toma la revisión base al comenzar cada guardado. Cambiar de proyecto espera los guardados pendientes y la protección del último borrador.

Las copias de biblioteca validan el diagrama, referencias, registros y esquema antes de escribir. Las colisiones se gestionan atómicamente entre proyectos, borradores, papelera, instantáneas y metadatos. «Conservar ambos» reasigna identificadores y referencias de la copia sin sustituir el registro local. Las copias numeradas se restauran en orden en una biblioteca vacía. Una interrupción entre ficheros deja las partes confirmadas disponibles. La copia individual del editor sigue un flujo de importación propio.

Si no puede normalizarse un registro histórico, la migración lo guarda en cuarentena con su almacén y error. Los registros válidos se migran en la misma actualización. El menú Copias permite descargar la cuarentena para análisis y recuperación local.

La suma SHA-256 de una copia plana detecta daños accidentales. Los sobres nuevos usan AES-GCM-256 con metadatos externos autenticados (AAD), sal e IV generados con Web Crypto y una clave obtenida con PBKDF2-SHA256. Los sobres anteriores toman sus metadatos fiables del documento interno autenticado. La contraseña se utiliza en la operación en curso. El almacenamiento IndexedDB permanece local y sin cifrado de Rheolyra.

## Lanzamiento y distribución

El comando `npm run start` verifica la compilación y adquiere un bloqueo durante la preparación. El servidor escucha en el puerto solicitado cuando lo adquiere su propio proceso. El puerto ocupado se rechaza sin reconocer servicios a partir de sus respuestas HTTP.

El editor admite corriente continua lineal y corriente alterna sinusoidal en régimen permanente. El Worker prepara la topología una vez por barrido y aplica el mismo diagnóstico que el editor a cada frecuencia. El análisis temporal y los dispositivos no lineales siguen fuera de alcance.

## Ayuda y presentación de procedimientos

`src/ui/panels/HelpGuide.ts` contiene la guía, los remedios por código de diagnóstico y `wireModal` (Esc, clic exterior, retorno de foco) que comparten todos los diálogos. La abreviación de cifras (`compactLongNumbers` en `src/core/presentation.ts`) actúa sólo al mostrar los pasos y el informe: el informe de resolución y el cálculo no cambian, los valores del enunciado (`statementValues`) nunca se abrevian y la exportación SI muestra todas las cifras.

## Distribución

El lanzador externo de PowerShell autentica el manifiesto de versión y verifica el ZIP antes de ejecutar Node. `scripts/static-server.mjs` y `scripts/ohmnia-portable.mjs` sirven solo activos comprobados desde memoria. El runtime se inicia sin permisos Node de escritura ni de procesos hijos. El origen permanece estable. [Distribución](DISTRIBUCION.md)
