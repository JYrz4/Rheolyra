# Rheolyra 1.4.0

## Español

Rheolyra 1.4.0 incorpora al laboratorio el análisis de circuitos lineales de corriente alterna sinusoidal en régimen permanente. El editor admite resistencias, condensadores, inductores, fuentes sinusoidales e instrumentos ideales. Las tablas y el procedimiento de resolución muestran tensiones y corrientes RMS, fases, impedancias y potencia compleja.

Los diagramas fasoriales permiten comparar tensiones y corrientes con escalas separadas. Los barridos lineales y logarítmicos se pueden cancelar. Los diagramas de Bode representan la relación entre la salida y la entrada diferenciales seleccionadas, con las fuentes activas. Los ejemplos incluyen filtros paso bajo, paso alto, paso banda y rechazo de banda. Los resultados sin fiabilidad numérica suficiente se omiten y los barridos muestran huecos en esos puntos. El laboratorio DC y sus modos didácticos siguen disponibles. La simulación temporal y los dispositivos no lineales quedan fuera del alcance de esta versión.

Las compilaciones compatibles de la familia 1.4 comparten biblioteca en un mismo perfil y origen. Si vienes de 1.3.1, exporta la biblioteca completa, conserva el archivo original e importa una copia en 1.4.0 con **Combinar**. Para volver a 1.3.1, usa su biblioteca anterior o restaura ese archivo original en 1.3.1. Si una candidata antigua escribió en la biblioteca de 1.3.1, aplica el procedimiento de recuperación antes de importar o sobrescribir datos.

Esta versión se distribuye como código fuente bajo licencia MIT. Consulta las [instrucciones de uso desde fuentes](../README.es.md) y la [guía AC y de recuperación](AC-EXPERIMENTAL.md).

## English

Rheolyra 1.4.0 adds steady-state sinusoidal AC analysis for linear circuits. The editor supports resistors, capacitors, inductors, sinusoidal sources and ideal instruments. Result tables and worked steps cover RMS voltage and current, phase, impedance and complex power.

Phasor diagrams compare voltages and currents on separate scales. Linear and logarithmic sweeps can be cancelled. Bode plots show the ratio of the selected differential output to the selected differential input with all sources active. Examples include low-pass, high-pass, band-pass and band-stop filters. Results with insufficient numerical reliability are omitted and appear as gaps in sweeps. The DC laboratory and its teaching modes remain available. Time-domain simulation and nonlinear devices are outside the scope of this version.

Compatible 1.4 builds share a library on the same browser profile and origin. To upgrade from 1.3.1, export its entire library, keep the original file and import a copy into 1.4.0 using **Merge**. To return to 1.3.1, use its existing library or restore that original file in 1.3.1. If an early development build wrote into the 1.3.1 library, follow the recovery procedure before importing or overwriting data.

This is a source release under the MIT licence. See the [run-from-source instructions](../README.md) and the [AC and migration guide](AC-EXPERIMENTAL.md).
