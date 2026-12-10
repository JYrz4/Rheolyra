# Validación Windows y autorización de publicación

La revisión 1.3.1 es una candidata de fuentes. Hasta ejecutar y registrar este procedimiento, los binarios y la firma que se obtengan serán material de validación.

> La entrega inicial de Rheolyra contiene únicamente fuentes. Este documento describe una validación de Windows separada para una futura distribución portátil. El lanzador histórico conserva sus nombres por compatibilidad.

## Windows alojado con ejecución manual

1. Autoriza por separado el alojamiento privado y la ejecución de GitHub Actions. En un repositorio privado separado, limita la escritura al mantenedor, usa runners alojados y limita el token del flujo a lectura. Aplica protección de rama cuando el plan la permita. Revisa las acciones fijadas por commit y aprueba el SHA exacto antes de ejecutarlo.
2. En la rama `main` del repositorio privado del mantenedor, ejecuta manualmente **Private candidate validation** (no incluido en este repositorio) con `reviewed_sha` igual al SHA completo revisado. El trabajo se omite si la referencia o el SHA discrepan. El runner `windows-2025` es desechable. El trabajo descarga herramientas verificadas y ejecuta la revisión aprobada. Conserva referencias, hashes, versiones de Node, GnuPG, bsdtar y navegador, y el resultado de Authenticode. El trabajo no firma ni publica una versión.
3. Comprueba que se rechazan un certificado con pin distinto, un manifiesto modificado, un archivo con hash incorrecto y un puerto ocupado. Comprueba que el puerto ocupado no recibe peticiones y que el valor inocuo de `NODE_OPTIONS` no llega al runtime. La clave CMS de pruebas es efímera y su pin solo vive en ese trabajo. Sigue con las pruebas Playwright sobre el paquete de producción, incluida la observación de peticiones externas de la página. Ejecuta las suites de matemáticas, concurrencia, persistencia y formato contra el mismo SHA. Contrasta los cuatro casos del oráculo previo y compara la reconstrucción con la de otro runner limpio con los mismos insumos.
4. Si el runner falla por insumos o herramientas ausentes, conserva el log y corrige su provisión por un canal autorizado. Los comandos de ejecución manual exigen GnuPG y la versión exacta de Chromium instalada por Playwright. La disponibilidad de la imagen del runner y sus herramientas se verifica al autorizar el trabajo.

Los runners alojados protegen la LAN y los perfiles del propietario por separación de infraestructura. La imagen de Windows alojada tiene conectividad durante la preparación y la prueba de navegador solo observa las peticiones del contexto instrumentado. Para comprobar un equipo sin salida real y el navegador predeterminado, se requiere una VM Windows x64 con hipervisor parcheado y sin adaptador de red, carpetas compartidas, portapapeles ni credenciales.

## Invitado Windows sin red y compatibilidad

- Arranca el invitado con un medio de sondas independiente antes de introducir el paquete. Verifica las fronteras de archivos, red, dispositivos y portapapeles desde la consola del hipervisor y el invitado limpio. Usa solo una cuenta estándar y datos sintéticos.
- Introduce mediante un medio de solo lectura el ZIP, lanzador, manifiesto, firma de pruebas y pines verificados. Comprueba la operación offline, apertura del navegador por defecto, cierre normal y abrupto, colisión de puerto, permisos del proceso, descargas y ausencia de modificaciones en señuelos. Repite con rutas de espacios, caracteres no ASCII y medios extraíbles. Haz la prueba de cierre/rearranque con la biblioteca abierta y verifica que ninguna respuesta de otro servicio determina la navegación.
- Crea una biblioteca sintética con una versión anterior confiable. Conserva navegador, perfil y origen al actualizar. Compara circuitos, revisiones, borradores, instantáneas y preferencias. Prueba copias cifradas y sin cifrar, copias por partes, mezcla, reemplazo con confirmación y un rechazo que deje intacta la biblioteca. Comprueba SVG, CSV, PNG y PDF con visores corrientes.
- Verifica Authenticode y revocación con material de confianza disponible sin conectar la VM. Captura solo datos sintéticos y hashes. Restaura la instantánea al terminar.

## Mantenimiento público

Ejecuta aportes de terceros en runners alojados desechables con token de lectura, sin credenciales persistidas, sin secretos, sin acceso a equipo o LAN del propietario y sin cachés compartidas con publicación. Revisa los cambios de CI, herramientas, lockfile, firmas e imports antes de ejecutar una rama ajena. Evita `pull_request_target` para ejecutar contenido de PR. Protege la firma con aprobación y un flujo separado que solo acepte referencias y hashes aprobados. Completa los derechos de distribución, la procedencia de la base y el canal de notificación privada antes de anunciar el repositorio.

## Primera ejecución privada

En el repositorio privado del mantenedor, el único flujo automático disponible para el portátil es manual. GitHub debe ejecutar ambos trabajos del mismo SHA en la rama predeterminada `main` de un repositorio privado. Linux ejecuta la matriz completa de tipos, compilación, cálculos, almacenamiento y navegador. Windows comprueba Authenticode y OpenPGP, prueba el perfil de permisos de Node con dos archivos sintéticos, compara dos compilaciones y empaquetados en el mismo runner y ejecuta la suite sobre el ZIP portátil. Los resultados del segundo empaquetado prueban repetibilidad con esa imagen y ese toolchain. Para afirmar reproducibilidad independiente hace falta replicar los hashes en otro runner con esos insumos.

Aceptación de esta fase:

- Los dos trabajos deben concluir con éxito. Un trabajo omitido, cancelado o agotado por tiempo queda pendiente.
- El ZIP, su suma, el lanzador y el manifiesto deben coincidir entre reconstrucciones y con el artefacto descargado. Debe contener solo esos cuatro ficheros, sin firma ni material de prueba.
- Windows debe rechazar firma, pin y ZIP incorrectos, y el puerto ocupado sin contactarlo. La lectura del señuelo externo y la escritura deben fallar con ERR_ACCESS_DENIED. La app debe cargar con el runtime empaquetado y pasar las pruebas de navegador y persistencia.
- Cierra la fase de escritorio en una VM realmente desconectada o un equipo de prueba dedicado. Revisa MOTW y política de PowerShell sin desactivar protecciones, apertura del navegador predeterminado, uso desde USB, tiempo de primer arranque, memoria y migración de una biblioteca sintética. Usa como referencia el equipo objetivo de dos núcleos y 4 GB, y registra pico de memoria y tiempo frío. Una ejecución alojada con acceso a red no certifica el aislamiento físico.

## Modelo de firma para ofrecer al público

Separa la construcción de la autorización de distribución. El mantenedor genera y conserva en un equipo de firma de confianza y desconectado una clave RSA de firma con certificado autofirmado. Mantiene una copia cifrada de recuperación fuera de línea. El workflow solo prepara los bytes y sus hashes. En el equipo de firma, el mantenedor comprueba revisión, resultados y manifiesto y firma el CMS separado como indica la guía de distribución. No hay un certificado comercial ni una clave de publicación en GitHub. El certificado público y su huella SHA-256 DER se distribuyen por un canal de confianza independiente. La primera verificación del lanzador usa su hash autenticado antes de ejecutar el script. Las rotaciones normales anuncian la nueva huella por el canal independiente y mediante un aviso firmado con la clave anterior. En caso de compromiso, retira la huella y autentica la nueva por el canal independiente, sin confiar en un anuncio firmado solo por la clave afectada.

Para la experiencia de uso, agrupa los cuatro archivos finales descargables en una entrega exterior y ofrece un único ejemplo PowerShell que primero compara el hash y luego invoca el lanzador con rutas relativas. El navegador y el puerto habituales se conservan; el paquete se verifica de nuevo al abrirlo. Windows puede impedir la ejecución por política o marca de procedencia. Comprueba el flujo con el ZIP descargado y con una cuenta estándar antes de recomendarlo a usuarios. Conserva una instrucción única para resolver el caso permitido por la política del equipo. No pidas relajar ExecutionPolicy o SmartScreen. La clave autofirmada valida autenticidad mediante el pin, no otorga reputación de editor a SmartScreen.
