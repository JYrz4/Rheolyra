export function solveSeriesAc(r: number, l: number, c: number, frequency: number, voltage: number) {
  if (![r, l, c, frequency, voltage].every(Number.isFinite) || r <= 0 || l < 0 || c <= 0 || frequency <= 0 || voltage < 0) throw new Error('Usa R, C y frecuencia positivas; L y tensión deben ser no negativas.');
  const omega = 2 * Math.PI * frequency;
  const xl = omega * l, xc = 1 / (omega * c), x = xl - xc;
  const magnitude = Math.hypot(r, x), current = voltage / magnitude;
  const phaseDeg = -Math.atan2(x, r) * 180 / Math.PI;
  const active = current * current * r, reactive = current * current * x, apparent = voltage * current;
  const resonanceHz = l > 0 ? 1 / (2 * Math.PI * Math.sqrt(l * c)) : null;
  if (![omega, xl, xc, x, magnitude, current, phaseDeg, active, reactive, apparent].every(Number.isFinite) || omega === 0 || xc === 0 || (resonanceHz !== null && !Number.isFinite(resonanceHz))) throw new Error('Valores fuera del rango numérico.');
  return { xl, xc, x, magnitude, current, phaseDeg, active, reactive, apparent, powerFactor: r / magnitude, resonanceHz };
}
