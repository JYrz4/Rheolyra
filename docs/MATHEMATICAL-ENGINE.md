# Motor matemático de Rheolyra (DC lineal)

## Sistema y signos

El análisis nodal modificado (MNA) ensambla un sistema con las tensiones nodales respecto a tierra y las corrientes por fuentes ideales de tensión, amperímetros ideales e interruptores cerrados. Los sellos de resistencias aportan conductancias y los de fuentes de corriente aportan inyecciones. Los voltímetros ideales y los interruptores abiertos no conducen. En la tabla, una resistencia abierta no aplicable se distingue de una magnitud inválida.

Para cada rama, V = V(A) − V(B) e I se referencia de A a B. P = V × I. Una potencia positiva se absorbe y una negativa se entrega. Las cantidades se calculan en SI y se redondean al presentar, con prefijos o notación científica para los valores pequeños.

## Escalado, rango y comprobaciones

Eliminación gaussiana con equilibrio de filas y columnas, pivoteo parcial sobre el sistema equilibrado y umbral relativo de 8 × dimensión × épsilon de doble precisión. El cociente de pivotes es un indicador de condicionamiento. Se comprueba el residuo en el sistema equilibrado. El rango ampliado aumenta como máximo en uno porque sólo se añade la columna b. Se distinguen singularidad, incompatibilidad, mal condicionamiento y fuera de rango. Una relación elevada de resistencias genera una advertencia, y el diagnóstico depende de la resolución efectiva.

MNA comprueba magnitudes, residuos y agregados finitos. Calcula las comprobaciones KCL, KVL y de potencia con una tolerancia relativa a las corrientes, tensiones y potencias del propio circuito. Dentro de la tolerancia se conservan los valores calculados. Los errores numéricos o de topología se comunican en los diagnósticos y en la tabla.

Una resistencia más de 10⁶ veces menor que la mayor del circuito recibe una incógnita de corriente, porque su caída se perdería al restar dos potenciales redondeados. Las ramas por las que no puede circular corriente (puentes del grafo y bloques sin fuentes) se identifican por topología en `currentFree.ts` y valen exactamente cero. Con relaciones de resistencias extremas, una corriente muy inferior a las demás del circuito puede conservar menos cifras; en esos casos se muestra la advertencia de relación elevada.

## Procedimientos académicos

- **Serie y paralelo.** Las operaciones reducen aristas del grafo y mantienen los nodos de cada etapa. Cada imagen se genera a partir del grafo de esa reducción. Las tensiones de rama por Ohm constituyen un desarrollo derivado de las corrientes resueltas.
- **Nodos y supernodos.** Se escribe KCL para los nodos independientes y las fronteras de los supernodos. Las restricciones de fuentes ideales completan el sistema. Las ecuaciones que se muestran corresponden a sus filas.
- **Mallas.** El sistema se construye a partir de ciclos fundamentales, con referencias orientadas. Los casos con fuentes de corriente independientes derivan a un método aplicable. Las corrientes de rama se contrastan con MNA.
- **Superposición.** Cada subcaso conserva la identidad de ramas, nodos y terminales. Se suman tensiones y corrientes por rama y se comprueba su concordancia con el MNA completo. La potencia se calcula con el producto de los valores totales.
- **Thévenin y Norton.** Se calcula la tensión de puerto en abierto, la corriente de una sonda ideal de 0 V y la resistencia por una sonda de 1 A con las fuentes independientes anuladas. Se conserva la numeración nodal. La topología prueba abierto o corto cuando procede. Los errores del sistema de la sonda conservan su propio diagnóstico. Se comprueba Vth = In × Rth en el caso finito.
- **Inversa.** Todas las observaciones válidas pueden aportar información sobre la incógnita. Un candidato local se contrasta con la red y sus medidas. Con R y P positivas se muestran ambas combinaciones de signos de V e I.

En sistemas de hasta 12 incógnitas se registran la matriz inicial, los factores de escala, intercambios, factores de eliminación, matriz triangular y sustituciones hacia atrás. La traza exacta identifica las operaciones ejecutadas. Las deducciones de leyes y reconstrucciones simbólicas se presentan como tales. En sistemas grandes se informa del resumen numérico y se paginan ecuaciones y demás resultados disponibles. El origen se indica por magnitud, de modo que la tensión conocida de una fuente no atribuye el mismo origen a su corriente.
