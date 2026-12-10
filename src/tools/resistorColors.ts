export interface BandColorDef {
  id: string;
  label: string;
  hex: string;
  textColor: string;
  digit?: number;
  multiplier?: number;
  tolerance?: number;
}

export const RESISTOR_COLORS: BandColorDef[] = [
  { id: 'black', label: 'Negro', hex: '#1e1e1e', textColor: '#ffffff', digit: 0, multiplier: 1 },
  { id: 'brown', label: 'Marrón', hex: '#7c471b', textColor: '#ffffff', digit: 1, multiplier: 10, tolerance: 1 },
  { id: 'red', label: 'Rojo', hex: '#dc2626', textColor: '#ffffff', digit: 2, multiplier: 100, tolerance: 2 },
  { id: 'orange', label: 'Naranja', hex: '#ea580c', textColor: '#ffffff', digit: 3, multiplier: 1e3 },
  { id: 'yellow', label: 'Amarillo', hex: '#eab308', textColor: '#111827', digit: 4, multiplier: 1e4 },
  { id: 'green', label: 'Verde', hex: '#16a34a', textColor: '#ffffff', digit: 5, multiplier: 1e5, tolerance: 0.5 },
  { id: 'blue', label: 'Azul', hex: '#2563eb', textColor: '#ffffff', digit: 6, multiplier: 1e6, tolerance: 0.25 },
  { id: 'violet', label: 'Violeta', hex: '#7c3aed', textColor: '#ffffff', digit: 7, multiplier: 1e7, tolerance: 0.1 },
  { id: 'grey', label: 'Gris', hex: '#64748b', textColor: '#ffffff', digit: 8, multiplier: 1e8, tolerance: 0.05 },
  { id: 'white', label: 'Blanco', hex: '#f8fafc', textColor: '#0f172a', digit: 9, multiplier: 1e9 },
  { id: 'gold', label: 'Dorado', hex: '#d4af37', textColor: '#111827', multiplier: 0.1, tolerance: 5 },
  { id: 'silver', label: 'Plata', hex: '#cbd5e1', textColor: '#111827', multiplier: 0.01, tolerance: 10 },
];

export function decode4Bands(b1: string, b2: string, mult: string, tol: string): {
  ohms: number;
  tolerancePct: number;
  minOhms: number;
  maxOhms: number;
} | null {
  const c1 = RESISTOR_COLORS.find((c) => c.id === b1);
  const c2 = RESISTOR_COLORS.find((c) => c.id === b2);
  const cm = RESISTOR_COLORS.find((c) => c.id === mult);
  const ct = RESISTOR_COLORS.find((c) => c.id === tol);
  if (c1?.digit === undefined || c2?.digit === undefined || cm?.multiplier === undefined || ct?.tolerance === undefined) {
    return null;
  }
  const ohms = (c1.digit * 10 + c2.digit) * cm.multiplier;
  return {
    ohms,
    tolerancePct: ct.tolerance,
    minOhms: ohms * (1 - ct.tolerance / 100),
    maxOhms: ohms * (1 + ct.tolerance / 100),
  };
}

export function decode5Bands(b1: string, b2: string, b3: string, mult: string, tol: string): {
  ohms: number;
  tolerancePct: number;
  minOhms: number;
  maxOhms: number;
} | null {
  const c1 = RESISTOR_COLORS.find((c) => c.id === b1);
  const c2 = RESISTOR_COLORS.find((c) => c.id === b2);
  const c3 = RESISTOR_COLORS.find((c) => c.id === b3);
  const cm = RESISTOR_COLORS.find((c) => c.id === mult);
  const ct = RESISTOR_COLORS.find((c) => c.id === tol);
  if (
    c1?.digit === undefined ||
    c2?.digit === undefined ||
    c3?.digit === undefined ||
    cm?.multiplier === undefined ||
    ct?.tolerance === undefined
  ) {
    return null;
  }
  const ohms = (c1.digit * 100 + c2.digit * 10 + c3.digit) * cm.multiplier;
  return {
    ohms,
    tolerancePct: ct.tolerance,
    minOhms: ohms * (1 - ct.tolerance / 100),
    maxOhms: ohms * (1 + ct.tolerance / 100),
  };
}

export function renderResistorColorSvg(bandHexes: string[]): string {
  const positions = bandHexes.length === 4 ? [78, 102, 126, 174] : [74, 96, 118, 140, 176];
  const bands = bandHexes
    .map(
      (hex, i) =>
        `<rect x="${positions[i]}" y="18" width="10" height="44" rx="1" fill="${hex}" stroke="#0f172a" stroke-width="0.6"/>`,
    )
    .join('');

  return `
    <svg viewBox="0 0 260 80" class="resistor-color-svg" role="img" aria-label="Código de colores de resistencia">
      <line x1="10" y1="40" x2="55" y2="40" stroke="#94a3b8" stroke-width="4" stroke-linecap="round"/>
      <line x1="205" y1="40" x2="250" y2="40" stroke="#94a3b8" stroke-width="4" stroke-linecap="round"/>
      <rect x="52" y="16" width="156" height="48" rx="14" fill="#e6cfa3" stroke="#854d0e" stroke-width="1.5"/>
      ${bands}
    </svg>
  `;
}
