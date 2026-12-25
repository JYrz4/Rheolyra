# Manual de Usuario — Rheolyra (Laboratorio Interactivo de Electrónica)

## 1. Primer arranque y funcionamiento sin conexión

La candidata privada 1.4.1 se prepara como **código fuente**, no como instalador ni paquete portátil firmado.

1. Usa la versión de Node.js indicada en `.node-version` e instala dependencias con `npm ci --ignore-scripts` desde la carpeta del proyecto.
2. Para uso habitual, compila con `npm run build` y ejecuta `npm run start`. Abre la dirección que imprime el servidor (normalmente `http://127.0.0.1:4178`) y deja abierta su consola mientras trabajas. En PowerShell, usa `npm.cmd` si la política bloquea `npm.ps1`.
3. `npm run dev` es un arranque de desarrollo en otro origen (normalmente puerto 5173). No comparte la biblioteca del servidor de producción. Antes de cambiar de equipo, perfil u origen, exporta una copia desde **Copias**.

Desarrollo y servidor de producción sirven código y tipografías de forma local; la instalación inicial de dependencias requiere acceso a su registro. Si usas un paquete portátil de otra distribución, consulta su [guía de verificación](docs/DISTRIBUCION.md).

En la familia 1.4, la biblioteca está separada de 1.3.1. Usa coma para decimales (1,200 Ω = 1,2 Ω) y puntos de miles para números agrupados (1.200 Ω = 1200 Ω). La notación científica usa mantisa decimal; también puedes introducir 4k7 o 4R7 como resistencias. Antes de actualizar, exporta la copia completa desde 1.3.1 y conserva el original. Consulta el [procedimiento de actualización y retorno](docs/AC-EXPERIMENTAL.md#convivencia-y-recuperación).

Para trabajar en corriente alterna elige **AC · Alterna**, introduce la frecuencia común y configura las magnitudes RMS y fases de las fuentes. **Fasores y Bode** permite elegir tensiones diferenciales y corrientes de rama o ejecutar un barrido. La [guía AC](docs/AC-EXPERIMENTAL.md) explica referencias, diagnósticos y límites.

---

## 2. Entorno visual y dibujo de circuitos

La aplicación arranca siempre **vacía**, sin proyectos previos ni datos ficticios.

### Atajos y acciones en el editor SVG
- **Ayuda integrada:** botón **Ayuda** o tecla `?`. La guía incluye primeros pasos, atajos, métodos, interpretación de resultados y soluciones a los diagnósticos. Sobre el lienzo, una línea indica qué hacer con la herramienta activa.
- **Colocar componente:** selecciona en la paleta izquierda (`Resistencia`, `Fuente V`, `Fuente I`, `Interruptor`, `Tierra`, `Amperímetro`, `Voltímetro`) y haz clic sobre la cuadrícula (20 px). Una vista previa sigue al cursor; pulsa `R` o `Mayús+R` para girarla **antes** de colocarla. Mantén `Mayús` al hacer clic para colocar varios seguidos.
- **Dibujar cables ortogonales (`W`):** haz clic en un terminal de origen (círculo cian) y luego en el destino. Un clic en vacío añade una esquina; `H` alterna el codo horizontal/vertical; `Alt`+clic en un terminal empieza un cable desde Seleccionar.
- **Rotar (`R` / `Mayús+R`):** gira 90° en sentido horario o antihorario. Los cables conectados se vuelven a trazar rodeando los símbolos y se conservan todas las conexiones. Con varios componentes seleccionados gira el grupo completo. Si el giro en su sitio tocara otro nodo, Rheolyra usa la orientación equivalente de una resistencia o interruptor, o desplaza el componente uno o dos cuadros, y lo indica en el aviso inferior.
- **Mover:** arrastra con el ratón o usa `Mayús+flechas` para moverlo un cuadro. Un movimiento que conectaría el componente con otro nodo o lo dejaría sobre un cable se cancela con una explicación.
- **Operar con teclado:** enfoca el lienzo con `Tab`. Usa las flechas para recorrer componentes y `Enter` para seleccionar. En modo cable, usa las flechas para recorrer terminales y `Enter` para marcar el origen y conectar el destino. `Escape` cancela el cable en curso o quita la selección.
- **Uniones explícitas vs. cruces aislados (`J`):** dos cables que se cruzan **no quedan conectados** (se dibujan con un puente semicircular) salvo que coloques una **unión explícita** (`J`, punto verde menta).
- **Edición:** `P` invierte la polaridad o sentido de referencia, `Espacio` abre/cierra interruptores, `Ctrl+A` selecciona todo, `Ctrl+D` duplica, `Supr` elimina, `Ctrl+Z` / `Ctrl+Y` deshace y rehace.
- **Normas IEC / ANSI y Temas:** cambia entre simbología **IEC** y **ANSI** y entre **Tema oscuro** y **Tema claro** desde la barra superior.

---

## 3. Modos de trabajo

1. **Laboratorio libre:** Dibuja libremente y observa en tiempo real la resolución en 10 pasos, la tabla de magnitudes y los instrumentos digitales (`Rt`, `It`, `P_abs`, estado KCL/KVL/P). Bajo el selector de método se explica qué hace cada método y, si no es aplicable, por qué. **Cifras en los cálculos** muestra los valores calculados largos con 6 cifras significativas (por defecto) o con todas las cifras de doble precisión; los datos del enunciado se muestran siempre completos y el cálculo no cambia.
2. **Resolver ejercicio:** Permite introducir mediciones conocidas (`V` o `I`, admitiendo coma decimal española como `54,55 mA`) y marcar una incógnita estructural (`R` o `V`) para despejarla con detección automática de insuficiencia o contradicción.
3. **Aprendizaje guiado:** Muestra progresivamente cada uno de los 10 pasos e incluye cuadros explicativos *«¿Por qué se aplica?»*.

4. **Modo examen:** Oculta el procedimiento detallado y permite al alumno introducir sus propias respuestas en unidades seleccionables, verificando dentro de tolerancia (1 %) y mostrando pistas conceptuales en caso de error.

5. **Biblioteca:** Gestiona tus circuitos guardados (`Mis proyectos`), los `Borradores`, la `Papelera` recuperable, las `Instantáneas` y la pestaña `Ejemplos opcionales` (con filtros por dificultad y etiquetas).

6. **Herramientas complementarias:** Código de colores de 4 y 5 bandas con resistencia visual, conversor de unidades y prefijos (`Ω`, `kΩ`, `MΩ`, `V`, `mV`, `A`, `mA`, `µA`, `W`, `mW`), calculadora de Ley de Ohm/Potencia, resistencia equivalente, divisores, ejercicios de práctica, formulario KaTeX y glosario.

---

## 4. Tabla de magnitudes, exportación e informes

- **Tabla sincronizada:** Cada magnitud indica si se conoce, se calculó, es indeterminada, es inválida o no aplica. Selecciona una fila para centrar el componente. Según la convención pasiva, la potencia positiva se absorbe y la negativa se entrega.
- **Exportaciones:** Puedes descargar `SVG`, `PNG`, `CSV`, `JSON` e **Informe / PDF**. El PNG ofrece escalas y reduce el factor si supera el presupuesto de dimensiones o píxeles. En **Copias** puedes volver a importar el JSON de un circuito. El informe se imprime como documento paginado.

---

## 5. Persistencia en IndexedDB, límites y recuperación

- **Estados de guardado.** «Protegiendo borrador» indica una escritura pendiente. «Borrador protegido» aparece al completar la transacción. «Guardado confirmado» corresponde a la revisión consolidada. Un fallo de escritura se indica en el editor. Un cierre antes de la confirmación puede perder las ediciones pendientes. `sessionStorage` ofrece recuperación auxiliar durante la sesión.
- **Borradores y conflictos.** Abre **Biblioteca → Borradores** para recuperar un cambio. El guardado conserva las versiones de otras pestañas cuando el proyecto base cambió. Adopta un borrador para editarlo o guarda una copia independiente. Abrir una instantánea histórica permite revisarla. Pulsa **Guardar** para confirmarla como una revisión nueva.
- **Copias y origen.** Exporta desde **Copias** antes de borrar los datos del sitio o cambiar de navegador, equipo o puerto. La copia de biblioteca contiene proyectos, papelera, instantáneas y borradores. Para bibliotecas que superan 15 MiB de JSON, exporta copias numeradas y restaura todas en orden en una biblioteca vacía. Si un registro aislado supera ese límite, utiliza el JSON de circuito cuando corresponda o conserva la base antigua y reduce el registro antes de volver a exportar.
- **Cuarentena.** Tras migrar la base, **Copias** permite descargar registros históricos que no se pudieron convertir. Conserva el archivo original y trabaja sobre una copia para corregir y validar esos registros.
- **Cifrado opcional.** Usa AES-GCM-256 con PBKDF2-SHA256 de 600 000 iteraciones. La opción de cifrado se aplica al archivo portable. Conserva la contraseña en un lugar seguro. La restauración destructiva requiere confirmación y ofrece generar antes una copia.

---

## 6. Cinco ejercicios resueltos reproducibles

### Ejercicio 1 — Resistencia equivalente y reparto de corriente

Abre **Biblioteca → Ejemplos opcionales → Ejemplo 1**. La fuente de 12 V alimenta una resistencia común de 100 Ω. Después, la corriente se divide entre 200 Ω y 300 Ω.

1. Sustituye la bifurcación por su equivalente, 120 Ω. Con el resistor común, la fuente ve 220 Ω.
2. Calcula la corriente de la fuente. Resultan 54,5455 mA y una caída de 5,4545 V en R1.
3. Los dos caminos de retorno comparten 6,5455 V. Las corrientes son 32,7273 mA y 21,8182 mA. Su suma reproduce la corriente de la fuente.
4. Comprueba que las resistencias absorben en total 654,5455 mW (aproximadamente 0,6545 W).

### Ejercicio 2 — Tensión diferencial en un puente desequilibrado

Abre **Ejemplo 2**. Toma la barra inferior como 0 V y la superior como 10 V. La rama izquierda tiene 100 Ω y 200 Ω, y la derecha 150 Ω y 400 Ω. Un resistor de 50 Ω une los puntos medios A (izquierda) y B (derecha).

Plantea una ecuación de corrientes en A y otra en B. El puente añade a la primera ecuación el término (Va − Vb)/50 y a la segunda su opuesto. La solución es Va = 1020/149 V y Vb = 1040/149 V. De izquierda a derecha, V(R5) = −20/149 V ≈ −134,23 mV e I(R5) = −2/745 A ≈ −2,685 mA. Si inviertes la referencia, ambos signos cambian. Prueba los métodos Nodos y Mallas y compara los resultados de esa rama.

### Ejercicio 3 — Una aportación por fuente

Abre **Ejemplo 3** y selecciona **Teorema de Superposición**. La red contiene una fuente de 12 V, otra de 20 mA y tres resistencias de 1 kΩ, 2 kΩ y 1 kΩ.

Resuelve primero con la fuente de corriente abierta. Después sustituye la fuente de tensión por un conductor ideal y conserva la de corriente. Suma las tensiones y corrientes de ambos casos con sus signos. La tensión total del nodo central respecto a tierra es 21,3333 V, y la del nodo derecho, 41,3333 V. Calcula la potencia de cada rama con su tensión y corriente totales.

### Ejercicio 4 — Equivalente visto desde dos nodos

Conserva el circuito completo del **Ejemplo 3** y elige **Equivalentes de Thévenin y Norton**. Selecciona el nodo central N1 y tierra (0). Mantén R2 dentro de la red que se está caracterizando.

La tensión en los terminales del puerto es 21,3333 V sin añadir una carga externa. Para obtener su resistencia, anula las fuentes independientes. Desde el puerto quedan R1 y R2 en paralelo, con 666,6667 Ω. La corriente del equivalente Norton es 32 mA, obtenida al dividir la tensión de Thévenin por la resistencia equivalente.

### Ejercicio 5 — Hallar una resistencia a partir de una medida

Dibuja una fuente de 12 V y dos resistencias en serie, con tierra en el terminal negativo. Asigna a R1 un valor provisional de 500 Ω y a R2 el valor de 120 Ω. En **Resolver ejercicio**, marca R1 como incógnita e introduce en R2 una tensión conocida de 6,54545 V.

La caída conocida fija la corriente de la rama en aproximadamente 54,5454 mA. El resto de la tensión de la fuente, aplicado a esa misma corriente, da R1 ≈ 100 Ω. Usa **Comprobar / Calcular incógnita** para contrastarlo. Una caída de 15 V en R2 sería incompatible con esta fuente de 12 V y dos resistencias positivas.

### Circuitos mixtos: reducir y volver al circuito original

En Procedimiento con el método Serie-Paralelo, lee el circuito en este orden:

1. Identifica los nodos. Las ramas que comparten los dos nodos están en paralelo; dos elementos consecutivos están en serie si no sale otra rama de su unión. Cada paso permite ver el esquema antes y después de la sustitución.
2. Reduce de dentro hacia fuera. Los equivalentes pequeños conservan los números de sus resistencias cuando el nombre no es ambiguo; el equivalente total se indica como Rₜ.
3. Calcula la intensidad total y vuelve al esquema original. Al abrir un equivalente en serie, usa la misma intensidad para calcular la caída de cada elemento. Al abrir un paralelo, usa la misma tensión para calcular cada intensidad.
4. Comprueba los resultados con las sumas de corrientes y las caídas de tensión. Las cifras de estos pasos son magnitudes; la tabla de resultados conserva la convención de signos del circuito.

El desarrollo de vuelta se muestra para circuitos reducibles de hasta 30 ramas. Si el circuito no admite esta reducción, utiliza el método general que indica la aplicación; no fuerces una asociación serie o paralelo.
