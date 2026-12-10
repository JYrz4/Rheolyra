# Desarrollo AC experimental

La herramienta RLC serie calcula el régimen sinusoidal permanente para R > 0, C > 0, L >= 0 y frecuencia positiva. La tensión introducida es RMS y tiene fase de referencia 0°. La corriente se orienta desde la fuente hacia la carga. Z = R + j(ωL - 1/(ωC)); I = V/Z. La potencia compleja absorbida es S = V·conj(I), con Q positiva inductiva y negativa capacitiva. La resonancia ideal existe para L > 0 y vale 1/(2π√LC).

La herramienta no modifica ni guarda circuitos. El editor, su modelo y el motor de resolución permanecen en DC. No hay análisis temporal, barridos ni gráficos en esta entrega parcial. Se requieren pruebas de tipos, compilación, navegador, regresión y casos extremos en un runner aislado antes de considerarla candidata funcional.

## Núcleo MNA en preparación

`src/core/math/acMna.ts` prepara un sistema fasorial de topología arbitraria con resistencias, condensadores, inductores y fuentes ideales de tensión y corriente. Utiliza fasores RMS, corrientes de A hacia B y potencia compleja absorbida V·conj(I). La implementación representa el sistema complejo con una matriz real y reutiliza el eliminador numérico existente. El límite actual es 128 incógnitas complejas y 512 ramas.

El núcleo todavía no está conectado al modelo persistido ni al editor. Las pruebas analíticas deben ejecutarse en CI aislada; sus resultados se verifican en la ejecución correspondiente. El dominio AC integrado, las migraciones, los instrumentos y sus pruebas siguen pendientes. Esta implementación es experimental y no constituye una simulación transitoria ni un dominio AC integrado.

Las fuentes usan valores RMS no negativos y fases en grados; los elementos pasivos deben ser positivos. Las ramas ideales incompatibles o circuitos flotantes se rechazan cuando no existe solución única fiable. Las admitancias que desbordan o se redondean a cero se rechazan: no se interpretan como circuitos abiertos. El eliminador puede rechazar sistemas mal condicionados; su estimación no garantiza exactitud para todos los circuitos. No se admiten fuentes dependientes ni acoplamientos magnéticos.
