const normal = (value: number) => Number.isFinite(value) && Math.abs(value) >= 2 ** -1022;

export function solveSeriesAc(r: number, l: number, c: number, frequency: number, voltage: number) {
  if (![r, l, c, frequency, voltage].every(Number.isFinite) || r <= 0 || l < 0 || c <= 0 || frequency <= 0 || voltage < 0) {
    throw new Error('Usa R, C y frecuencia positivas; L y tensión deben ser no negativas.');
  }
  const omega = 2 * Math.PI * frequency;
  const xl = omega * l, xc = 1 / (omega * c), x = xl - xc;
  const magnitude = Math.hypot(r, x), current = voltage / magnitude;
  const phaseDeg = -Math.atan2(x, r) * 180 / Math.PI;
  const active = current * (current * r), reactive = current * (current * x), apparent = voltage * current;
  // Taking the separate square roots avoids overflowing or underflowing LC.
  const resonanceHz = l > 0 ? (1 / (2 * Math.PI) / Math.sqrt(l)) / Math.sqrt(c) : null;
  const powerFactor = r / magnitude;
  if (![omega, xc, magnitude, powerFactor].every(normal) || (l > 0 && !normal(xl)) ||
      (resonanceHz !== null && !normal(resonanceHz)) || (voltage > 0 &&
      (![current, active, apparent].every(normal) || (x !== 0 && !normal(reactive))))) {
    throw new Error('Valores fuera del rango numérico.');
  }
  // Estimate uncertainty relative to |Z|, not relative to X, which vanishes
  // at resonance even when damping keeps the response well determined.
  const sensitive = 8 * Number.EPSILON * (xl / magnitude + xc / magnitude) > 1e-7;
  return { xl, xc, x, magnitude, current, phaseDeg, active, reactive, apparent, powerFactor, resonanceHz, sensitive };
}
