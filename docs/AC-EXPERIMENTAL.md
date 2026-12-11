# Desarrollo AC experimental

El núcleo MNA analiza una frecuencia positiva con resistencias, condensadores, inductores y fuentes independientes ideales. Las fuentes y los resultados usan fasores RMS, fase en grados y corrientes de A hacia B. La potencia compleja absorbida es S = V·conj(I), con Q positiva inductiva y negativa capacitiva. El experimento RLC serie está en Herramientas. El editor, los proyectos guardados y los instrumentos permanecen en DC.

## Resolución y diagnósticos

El motor AC usa una LU compleja con pivotaje por módulo, equilibrado por filas y columnas y hasta dos pasos de refinamiento si reducen el residuo. Las ramas pasivas entre dos nodos activos cuya admitancia supera en 10⁴ veces la mínima de sus conexiones reciben una incógnita de corriente. Para ellas se obtiene la caída con ZI y se comprueba su coherencia con el potencial de ambos extremos, con margen para el redondeo de la resta. Los restantes elementos pasivos usan I = YΔV.

El presupuesto es de 512 ramas y 128 incógnitas complejas, incluidas las corrientes auxiliares. La frecuencia angular, los valores no nulos y las admitancias deben quedar entre 10⁻¹⁰⁰ y 10¹⁰⁰ en valor absoluto. El motor identifica lazos de fuentes ideales de tensión e islas sin referencia, incluidos los cortes de fuentes de corriente. También rechaza magnitudes no finitas y cierres relativos superiores a 10⁻⁸ en KCL, caída de tensión o potencia. KCL y potencia se normalizan por las sumas de módulos locales o globales, respectivamente.

La condición estimada de la matriz equilibrada se obtiene del producto de las normas infinito de la matriz y de su inversa computada. Se rechaza la resolución si esa estimación multiplicada por el épsilon de doble precisión supera 10⁻⁵. Es una medida algebraica adimensional. El indicador de sensibilidad propaga, mediante la inversa, perturbaciones relativas en las contribuciones de las ramas antes de cancelarse. Si supera 10⁻⁷ se marca sensibilidad alta: incluso con una matriz bien equilibrada y buen cierre eléctrico, pueden perderse cifras debido a la sensibilidad a los datos físicos. Estos indicadores son de primer orden y no certifican cifras significativas para toda rama o perturbación. Una futura interfaz debe conservar ese diagnóstico al presentar resultados AC.

El experimento serie calcula Z = R + j(ωL − 1/(ωC)), I = V/Z y la frecuencia de resonancia usando raíces separadas de L y C. Señala la sensibilidad cuando la cancelación reactiva es grande respecto a la impedancia total y rechaza resultados fuera del rango normal de doble precisión.

Las pruebas incluyen una referencia racional independiente para una red de 21 nodos, referencias de divisor de tensión, reducción serie/paralelo de una red reactiva, fuentes en distintas fases y casos de sensibilidad extrema. Quedan fuera el análisis temporal, los barridos, las fuentes dependientes, el acoplamiento magnético y la integración del editor.
