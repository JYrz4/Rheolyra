# Distribución portátil · Portable distribution

> La distribución inicial de Rheolyra es solo de fuentes. El paquete portátil conserva por ahora sus nombres de archivo anteriores (`Iniciar-Ohmnia.ps1`, `Ohmnia-<versión>-win-x64.zip`) hasta que se adapte a la nueva marca. · Rheolyra is initially distributed as source only. The portable package keeps its previous file names until it is rebranded.

## Arranque verificado en Windows x64

Obtén los cuatro archivos de una misma versión. Los archivos son `Iniciar-Ohmnia.ps1`, el ZIP, `release-manifest.json` y la firma CMS separada `release-manifest.p7s`. Por un canal del mantenedor autenticado de forma independiente, obtén también el **SHA-256 del lanzador** y el **SHA-256 del certificado de firma en formato DER**. Una suma en el mismo sitio que la descarga permite detectar corrupción, pero cualquiera que controle la descarga puede sustituir ambos archivos.

Abre el PowerShell x64 de Windows desde System32 con `-NoProfile` y una cuenta estándar. Comprueba el lanzador con la herramienta del sistema **antes** de iniciarlo. Sustituye las dos cadenas de ejemplo por valores autenticados.

```powershell
$launcherHash = 'SHA256_AUTENTICADO_DEL_LANZADOR'
$signerPin = 'SHA256_AUTENTICADO_DEL_CERTIFICADO_DER'
if ((Get-FileHash -LiteralPath '.\Iniciar-Ohmnia.ps1' -Algorithm SHA256).Hash -ine $launcherHash) {
    throw 'El lanzador no coincide con la referencia autenticada.'
}
& '.\Iniciar-Ohmnia.ps1' -Package '.\Ohmnia-1.3.1-win-x64.zip' `
    -ReleaseManifest '.\release-manifest.json' -ReleaseSignature '.\release-manifest.p7s' `
    -SignerCertSha256 $signerPin
```

El lanzador comprueba la firma y el certificado anclado, verifica el ZIP y extrae a una carpeta temporal propia los archivos que necesita. Solo abre el navegador tras la confirmación del proceso que inició y que Windows identifica como titular del puerto. Mantén abierta la consola. `-NoBrowser` muestra la dirección sin abrir el navegador. Si el puerto está ocupado, cierra la copia confiable desde su propia consola. `-Port` se puede usar de forma explícita y crea otro origen. Conserva el navegador, el perfil y `http://127.0.0.1:4178` para acceder directamente a una biblioteca existente. Si cambias alguno, exporta primero una copia con la versión anterior confiable e impórtala en el nuevo perfil.

El uso es offline. El verificador confía en el pin SHA-256 entregado fuera del paquete. Comprueba la firma criptográfica, sin consultar una CA ni una revocación en línea. El mantenimiento debe sustituir o retirar sus pines comprometidos y distribuir el pin nuevo por un canal de confianza. Una firma válida autentica al firmante anclado. No demuestra que el contenido se haya auditado.

## Construcción y firma

Usa un entorno de compilación desechable y el Node fijado en `.node-version`. Prepara una caché revisada para reconstrucciones sin red. Usa `npm ci --ignore-scripts --no-audit --no-fund`, `npm run inventory:check` y `npm run build`. En Windows se usa `tar.exe` de System32. En otros sistemas fija una versión de bsdtar y registra su versión completa. Obtén el ZIP oficial de Node, la lista de hashes, su firma separada y la clave pública oficial. El empaquetador verifica la lista, la firma OpenPGP, la huella primaria y los hashes del archivo ZIP y del ejecutable. Confirma la cadena, el sello temporal y la revocación Authenticode en un Windows autorizado. [Claves de Node.js](https://github.com/nodejs/release-keys)

```sh
npm run package:portable -- --node-zip node-v24.24.0-win-x64.zip --shasums SHASUMS256.txt --signature SHASUMS256.txt.sig --node-release-key NODE-RELEASE-KEY.asc --out release/portable-review
```

Si el GnuPG elegido es el de Git for Windows, pasa su ejecutable mediante `--gpg` y el `cygpath.exe` de la misma instalación mediante `--gpg-cygpath`. El conversor se aplica únicamente a las rutas de GnuPG. El empaquetador prepara un llavero público desechable y verifica sin iniciar gpg-agent. Con GnuPG nativo no se necesita ese argumento.

El destino debe ser nuevo. Contiene el ZIP, su suma informativa, el lanzador externo y `release-manifest.json` sin firmar. La firma de publicación es una operación separada. Verifica los hashes, la revisión, el inventario y los resultados de validación. Genera un CMS separado sobre los bytes exactos del manifiesto mediante `SignedCms(ContentInfo(bytes), true)` y `ComputeSignature`, con SHA-256 o superior y el certificado final incluido. Guarda `Encode()` como `release-manifest.p7s`. Conserva la clave de firma fuera del flujo de PR y publica los dos pines mediante el canal independiente acordado. La prueba Windows usa una clave efímera y no produce firmas aptas para distribución.

## English summary

Before running the portable launcher, obtain the launcher SHA-256 and the signing certificate's DER SHA-256 from an independently trusted maintainer channel. Verify the launcher with Windows PowerShell, then give it the ZIP, the detached CMS signature, the manifest and the pinned certificate digest. The launcher checks the signature and package before starting its restricted Node child. It opens the browser only after that child confirms that it bound the port. No existing listener is trusted. Keep the same browser profile and `http://127.0.0.1:4178` to access the existing library. Export a backup before moving the library to a different profile or origin.

See [Windows validation and release gates](VALIDACION-WINDOWS.md) for all remaining checks.
