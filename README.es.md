# Rheolyra

[English](README.md) · [Contribuir](CONTRIBUTING.md#contribuir) · [Seguridad](SECURITY.md#comunicación-privada-de-vulnerabilidades)

Rheolyra es un laboratorio de navegador sin conexión para dibujar y resolver circuitos lineales de corriente continua. Explica los resultados mediante reducción serie/paralelo, análisis por nodos y mallas, superposición y equivalentes de Thévenin y Norton. Los modos guiado, ejercicio y examen usan el mismo editor.

![Rheolyra muestra los cálculos de un circuito de 12 V](docs/screenshots/02-mandatory-12v-step-by-step.png)

## Abrir la aplicación

**Distribución.** La primera publicación contiene únicamente código fuente. El portátil Windows sigue un proceso separado de mantenimiento.

**Desde el código fuente.** Instala la versión de Node.js indicada en [`.node-version`](.node-version) y ejecuta estos comandos desde la raíz.

```sh
npm ci --ignore-scripts
npm run dev
```

Abre la URL local que imprime Vite. Usa `npm run start` para servir la compilación verificada con el origen del paquete. El comando imprime la dirección local.

Los proyectos se guardan en IndexedDB, vinculados al perfil y al origen exacto del navegador. La distribución y el servidor de producción usan `http://127.0.0.1:4178`. El servidor de desarrollo utiliza el puerto 5173. Exporta una copia al cambiar de perfil, origen o equipo.

Usa un perfil de navegador dedicado con datos sintéticos al probar cambios. El servidor de producción comparte el origen de la biblioteca portátil. Revisa las contribuciones externas en CI alojada antes de ejecutarlas.

## Desarrollar y verificar

```sh
node node_modules/@playwright/test/cli.js install chromium
npm run verify:all
```

Si tu distribución Linux lo requiere, instala las dependencias de sistema del navegador. La [guía de contribución](CONTRIBUTING.md#contribuir) y la [guía de pruebas](docs/TESTING-AND-PERFORMANCE.md) describen las comprobaciones rápidas, la auditoría exhaustiva y las capturas.

- [Manual de usuario](MANUAL-DE-USUARIO.md) y [distribución portátil](docs/DISTRIBUCION.md)
- [Arquitectura](docs/ARCHITECTURE.md) y [motor matemático](docs/MATHEMATICAL-ENGINE.md)
- [Licencias e inventario de terceros](THIRD-PARTY-NOTICES.md)

Rheolyra está orientado al aprendizaje con modelos ideales lineales de corriente continua. Los esquemas y los resultados pueden exportarse para usarlos fuera de la aplicación. El proyecto incluye la [licencia MIT](LICENSE) y los avisos de terceros.

Rheolyra se desarrolló con asistentes de programación por IA bajo la dirección del mantenedor. Antes se llamaba *Ohmnia* como nombre de trabajo, y algunos identificadores internos lo conservan por compatibilidad con bibliotecas y copias existentes. Consulta la [procedencia y el desarrollo asistido por IA](docs/PROVENANCE.md#procedencia-y-desarrollo-asistido-por-ia).
