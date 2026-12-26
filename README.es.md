# Rheolyra

[English](README.md) · [Contribuir](CONTRIBUTING.md#contribuir) · [Seguridad](SECURITY.md#comunicación-privada-de-vulnerabilidades)

Rheolyra es un laboratorio de navegador sin conexión para dibujar y resolver circuitos lineales DC y circuitos AC sinusoidales en régimen permanente. El laboratorio DC incluye métodos académicos, aprendizaje guiado, ejercicios y exámenes. En AC incorpora componentes reactivos, fasores RMS, sondas diferenciales, barridos lineales o logarítmicos y diagramas de Bode.

**Rheolyra 1.4.1** · [Notas de publicación](docs/RELEASE-1.4.1.md#español) · [Registro de cambios](CHANGELOG.md) · [Guía de corriente alterna](docs/AC-EXPERIMENTAL.md).

![Diagramas de Bode de módulo y fase junto a un filtro RC en el editor](docs/screenshots/12-ac-bode.png)

[Ejemplo DC resuelto](docs/screenshots/02-mandatory-12v-step-by-step.png) · [Vista de fasores AC](docs/screenshots/11-ac-phasors.png)

## Abrir la aplicación

**Distribución.** Rheolyra 1.4.1 es una actualización correctiva distribuida como código fuente. Sigue las instrucciones siguientes para compilarla o ejecutarla. El paquete portátil firmado y el instalador Windows de esta versión no están disponibles.

**Windows 11 x64, desde código fuente (sin administrador).** Instala Node.js x64 oficial [24.24.0](https://nodejs.org/) según [`.node-version`](.node-version), con npm y PATH. Extrae íntegramente el ZIP del repositorio y abre PowerShell en su carpeta raíz (donde está `package.json`):

```powershell
node --version
npm.cmd ci --ignore-scripts --no-audit --fund=false
npm.cmd run build
npm.cmd run start
```

La primera instalación de dependencias requiere Internet. Cuando la consola confirme que el servidor está listo, abre `http://127.0.0.1:4178/` y deja abierta la consola (Ctrl+C para cerrar). Usa `npm.cmd`, sin desactivar las políticas de scripts de Windows. Si el puerto 4178 está ocupado, cierra la copia anterior conocida de Rheolyra, no procesos ajenos. Tras instalar dependencias, puedes usar `Iniciar-Rheolyra.cmd` de la carpeta extraída. El mantenedor ha probado este lanzador en Windows 11 con Node.js 24.24.0 y las dependencias necesarias.

**Linux/macOS o desarrollo de interfaz.** Instala la versión fijada de Node y ejecuta estos comandos desde la raíz.

```sh
npm ci --ignore-scripts
npm run dev
```

Abre la URL local que imprime Vite. Usa `npm run start` para servir la compilación verificada con el origen del paquete. El comando imprime la dirección local.

Los proyectos se guardan en IndexedDB, vinculados al perfil y al origen exacto del navegador. La distribución y el servidor de producción usan `http://127.0.0.1:4178`. La prueba histórica de instalador Windows usa 5184; no hay un instalador público firmado para 1.4.1. El servidor de desarrollo utiliza el puerto 5173. Exporta una copia al cambiar de perfil, origen o equipo.

La familia 1.4 usa una biblioteca separada de 1.3.1, incluso en el mismo origen. Las versiones compatibles de desarrollo, candidata y estable 1.4 comparten biblioteca en un mismo perfil y origen. Para pasar de 1.3.1, exporta la biblioteca completa, conserva el archivo original e importa una copia en 1.4 con **Combinar**. Para volver, abre la biblioteca anterior con 1.3.1 o restaura en 1.3.1 el archivo original. Una copia de esquema 3 no reconstruye una biblioteca 1.3.1 que se haya sobrescrito previamente y carezca de copia compatible.

Usa un perfil de navegador dedicado con datos sintéticos al probar cambios. Revisa las contribuciones externas en CI alojada antes de ejecutarlas.

## Desarrollar y verificar

```sh
node node_modules/@playwright/test/cli.js install chromium
npm run verify:all
```

Si tu distribución Linux lo requiere, instala las dependencias de sistema del navegador. La [guía de contribución](CONTRIBUTING.md#contribuir) y la [guía de pruebas](docs/TESTING-AND-PERFORMANCE.md) describen las comprobaciones rápidas, la auditoría exhaustiva y las capturas.

- [Manual de usuario](MANUAL-DE-USUARIO.md) y [distribución portátil](docs/DISTRIBUCION.md)
- [Arquitectura](docs/ARCHITECTURE.md) y [motor matemático](docs/MATHEMATICAL-ENGINE.md)
- [Licencias e inventario de terceros](THIRD-PARTY-NOTICES.md)

Rheolyra utiliza modelos lineales ideales. AC usa valores RMS, una frecuencia común y convenio pasivo de signos. Los barridos admiten hasta 256 muestras y dejan huecos si el motor no puede autorizar una lectura. El análisis temporal y los dispositivos no lineales quedan fuera de esta versión. Los esquemas y los resultados pueden exportarse para usarlos fuera de la aplicación. El proyecto incluye la [licencia MIT](LICENSE) y los avisos de terceros.

Rheolyra se desarrolló con asistentes de programación por IA bajo la dirección del mantenedor. Antes se llamaba *Ohmnia* como nombre de trabajo, y algunos identificadores internos lo conservan por compatibilidad con bibliotecas y copias existentes. Consulta la [procedencia y el desarrollo asistido por IA](docs/PROVENANCE.md#procedencia-y-desarrollo-asistido-por-ia).
