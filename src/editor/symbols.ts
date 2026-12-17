import type { CircuitComponent, SymbolStandard } from '../core/model/types.ts';
import type { ReductionStep } from '../core/math/seriesParallel.ts';
import { formatQuantity } from '../core/units.ts';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates crisp vector SVG geometry for each component centered at (0,0), span [-40, +40].
 * Supports both IEC (European standard, rectangular resistor) and ANSI (zigzag resistor).
 */
export function renderComponentSymbolSvg(
  comp: CircuitComponent,
  standard: SymbolStandard,
  options: { liveVoltage?: number; liveCurrent?: number; livePower?: number; rms?: boolean } = {},
): string {
  const flipped = Boolean(comp.polarityFlipped);
  const signLeft = flipped ? '−' : '+';
  const signRight = flipped ? '+' : '−';

  let body = '';
  switch (comp.type) {
    case 'resistor': {
      if (standard === 'IEC') {
        body = `
          <line x1="-40" y1="0" x2="-22" y2="0" class="sym-lead"/>
          <rect x="-22" y="-9" width="44" height="18" rx="1.5" class="sym-body"/>
          <line x1="22" y1="0" x2="40" y2="0" class="sym-lead"/>
        `;
      } else {
        // ANSI zigzag
        body = `
          <line x1="-40" y1="0" x2="-24" y2="0" class="sym-lead"/>
          <polyline points="-24,0 -20,-8 -12,8 -4,-8 4,8 12,-8 20,8 24,0" class="sym-zigzag"/>
          <line x1="24" y1="0" x2="40" y2="0" class="sym-lead"/>
        `;
      }
      break;
    }
    case 'capacitor':
      body = '<path d="M-40 0H-6 M6 0H40 M-6 -12V12 M6 -12V12" class="sym-lead"/>';
      break;
    case 'inductor':
      body = '<path d="M-40 0H-24 Q-18 -16 -12 0 Q-6 -16 0 0 Q6 -16 12 0 Q18 -16 24 0 H40" class="sym-lead" fill="none"/>';
      break;
    case 'ac_voltage_source':
      body = `
        <path d="M-40 0H-16 M16 0H40" class="sym-lead"/>
        <circle cx="0" cy="0" r="16" class="sym-source-circle"/>
        <path d="M-10 0Q-5 -12 0 0T10 0" class="sym-lead" fill="none"/>
        <text x="-23" y="-12" class="sym-polarity">${signLeft}</text>
        <text x="23" y="-12" class="sym-polarity">${signRight}</text>
      `;
      break;
    case 'voltage_source': {
      // Polarity markers on left (-40) and right (+40)
      const leftLong = !flipped;
      body = `
        <line x1="-40" y1="0" x2="-16" y2="0" class="sym-lead"/>
        <circle cx="0" cy="0" r="16" class="sym-source-circle"/>
        <line x1="-6" y1="${leftLong ? -7 : -4}" x2="-6" y2="${leftLong ? 7 : 4}" class="sym-plate ${leftLong ? 'sym-plate-long' : ''}"/>
        <line x1="6" y1="${leftLong ? -4 : -7}" x2="6" y2="${leftLong ? 4 : 7}" class="sym-plate ${!leftLong ? 'sym-plate-long' : ''}"/>
        <text x="-23" y="-12" class="sym-polarity">${signLeft}</text>
        <text x="23" y="-12" class="sym-polarity">${signRight}</text>
        <line x1="16" y1="0" x2="40" y2="0" class="sym-lead"/>
      `;
      break;
    }
    case 'ac_current_source':
    case 'current_source': {
      const arrowDir = flipped ? -1 : 1;
      body = `
        <line x1="-40" y1="0" x2="-16" y2="0" class="sym-lead"/>
        <circle cx="0" cy="0" r="16" class="sym-source-circle"/>
        <line x1="${-9 * arrowDir}" y1="0" x2="${7 * arrowDir}" y2="0" class="sym-arrow"/>
        <polygon points="${10 * arrowDir},0 ${2 * arrowDir},-4 ${2 * arrowDir},4" class="sym-arrow-head"/>
        <line x1="16" y1="0" x2="40" y2="0" class="sym-lead"/>
      `;
      break;
    }
    case 'switch': {
      const isClosed = comp.closed !== false;
      body = `
        <line x1="-40" y1="0" x2="-16" y2="0" class="sym-lead"/>
        <circle cx="-16" cy="0" r="3" class="sym-pivot"/>
        <circle cx="16" cy="0" r="3" class="sym-pivot"/>
        ${
          isClosed
            ? `<line x1="-14" y1="0" x2="14" y2="0" class="sym-switch-blade sym-switch-closed"/>`
            : `<line x1="-14" y1="-1" x2="13" y2="-13" class="sym-switch-blade sym-switch-open"/>`
        }
        <line x1="16" y1="0" x2="40" y2="0" class="sym-lead"/>
      `;
      break;
    }
    case 'ground': {
      body = `
        <line x1="0" y1="-20" x2="0" y2="0" class="sym-lead"/>
        <line x1="-14" y1="0" x2="14" y2="0" class="sym-gnd-bar"/>
        <line x1="-9" y1="5" x2="9" y2="5" class="sym-gnd-bar"/>
        <line x1="-4" y1="10" x2="4" y2="10" class="sym-gnd-bar"/>
      `;
      break;
    }
    case 'ammeter': {
      body = `
        <line x1="-40" y1="0" x2="-15" y2="0" class="sym-lead"/>
        <circle cx="0" cy="0" r="15" class="sym-meter-circle"/>
        <text x="0" y="5" class="sym-meter-letter">A</text>
        <text x="-22" y="-11" class="sym-polarity">${signLeft}</text>
        <line x1="15" y1="0" x2="40" y2="0" class="sym-lead"/>
      `;
      break;
    }
    case 'voltmeter': {
      body = `
        <line x1="-40" y1="0" x2="-15" y2="0" class="sym-lead"/>
        <circle cx="0" cy="0" r="15" class="sym-meter-circle sym-voltmeter"/>
        <text x="0" y="5" class="sym-meter-letter">V</text>
        <text x="-22" y="-11" class="sym-polarity">${signLeft}</text>
        <line x1="15" y1="0" x2="40" y2="0" class="sym-lead"/>
      `;
      break;
    }
  }

  // Value string
  let valStr = '';
  if (comp.type === 'resistor') {
    valStr = comp.unknownTarget === 'resistance' ? '? Ω' : formatQuantity(comp.value, 'resistance').full;
  } else if (comp.type === 'capacitor' || comp.type === 'inductor') {
    valStr = formatQuantity(comp.value, comp.type === 'capacitor' ? 'capacitance' : 'inductance').full;
  } else if (comp.type === 'ac_voltage_source' || comp.type === 'ac_current_source') {
    valStr = formatQuantity(comp.value, comp.type === 'ac_voltage_source' ? 'voltage' : 'current').full +
      ' RMS ∠ ' + ((comp.phaseDeg ?? 0) % 360).toPrecision(4) + '°';
  } else if (comp.type === 'voltage_source') {
    valStr = comp.unknownTarget === 'voltage' ? '? V' : formatQuantity(comp.value, 'voltage').full;
  } else if (comp.type === 'current_source') {
    valStr = formatQuantity(comp.value, 'current').full;
  } else if (comp.type === 'switch') {
    valStr = comp.closed === false ? 'Abierto' : 'Cerrado';
  } else if (comp.type === 'ammeter' && options.liveCurrent !== undefined) {
    valStr = formatQuantity(options.liveCurrent, 'current').full + (options.rms ? ' RMS' : '');
  } else if (comp.type === 'voltmeter' && options.liveVoltage !== undefined) {
    valStr = formatQuantity(options.liveVoltage, 'voltage').full + (options.rms ? ' RMS' : '');
  }

  // Place labels cleanly in local rotated frame, keeping horizontal orientation and avoiding symbol overlap
  const isVertical = comp.rotation === 90 || comp.rotation === 270;
  const labelY = isVertical ? -26 : -22;
  const subLabelY = isVertical ? 32 : 26;
  const valueAnchor = isVertical && (comp.type === 'ac_voltage_source' || comp.type === 'ac_current_source')
    ? ' style="text-anchor:' + (comp.rotation === 90 ? 'end' : 'start') + '"' : '';
  const valueParts = valueAnchor ? valStr.split(' ∠ ') : [];
  const valueText = valueParts.length === 2 ? '<tspan x="0" dy="-3">' + esc(valueParts[0]!) + '</tspan>' +
    '<tspan x="0" dy="12">∠ ' + esc(valueParts[1]!) + '</tspan>' : esc(valStr);
  const labelGroup =
    comp.type === 'ground'
      ? `<g transform="translate(0,25) ${comp.rotation !== 0 ? `rotate(${-comp.rotation})` : ''}"><text x="0" y="0" class="sym-designator">${esc(comp.designator)}</text></g>`
      : `<g transform="translate(0,${labelY}) ${comp.rotation !== 0 ? `rotate(${-comp.rotation})` : ''}">
           <text x="0" y="0" class="sym-designator">${esc(comp.designator)}</text>
         </g>
         ${
           valStr
             ? `<g transform="translate(0,${subLabelY}) ${comp.rotation !== 0 ? `rotate(${-comp.rotation})` : ''}">
                  <text x="0" y="0" class="sym-value"${valueAnchor}>${valueText}</text>
                </g>`
             : ''
         }`;

  return `${body}${labelGroup}`;
}

/**
 * Generates an inline SVG depicting an intermediate equivalent circuit during Series-Parallel reduction.
 */
export function renderReductionSnapshotSvg(
  step: ReductionStep,
  sourceLabel = 'V1',
  sourceType: 'voltage_source' | 'current_source' = 'voltage_source',
  before = false,
): string {
  const edges = before ? step.beforeSnapshotEdges : step.snapshotEdges;
  const [sourceA, sourceB] = step.snapshotSourceNodes;
  const nodes = [...new Set([sourceA, ...edges.flatMap((edge) => [edge.nodeA, edge.nodeB])
    .filter((node) => node !== sourceA && node !== sourceB), sourceB])];
  const railX = new Map(nodes.map((node, index) => [node, 45 + index * 124]));
  const rows = [
    { label: sourceLabel, nodeA: sourceA, nodeB: sourceB, source: true, equivalent: false, value: '' },
    ...edges.map((edge) => ({ label: edge.label, nodeA: edge.nodeA, nodeB: edge.nodeB,
      source: false, equivalent: edge.isEquivalent, value: formatQuantity(edge.resistance, 'resistance').full })),
  ];
  const width = Math.max(220, nodes.length * 124 - 30);
  const height = 68 + rows.length * 56;
  const levels = new Map(nodes.map((node) => [node, [] as number[]]));
  const output = rows.map((row, index) => {
    const y = 52 + index * 56;
    levels.get(row.nodeA)!.push(y);
    levels.get(row.nodeB)!.push(y);
    const a = railX.get(row.nodeA)!, b = railX.get(row.nodeB)!;
    const left = Math.min(a, b), right = Math.max(a, b);
    // Keep the symbol between adjacent rails so no rail crosses the symbol body.
    const center = left + 62;
    const stroke = row.equivalent ? 'var(--accent-mint, #34d399)' : 'currentColor';
    let rightLead = `M ${center + 21} ${y}`;
    for (const x of railX.values()) {
      if (x > center + 21 && x < right) rightLead += ` L ${x - 5} ${y} Q ${x} ${y - 10} ${x + 5} ${y}`;
    }
    const symbol = row.source
      ? `<circle cx="${center}" cy="${y}" r="15" fill="var(--bg-panel)" stroke="${stroke}"/><text x="${center}" y="${y + 4}" fill="currentColor">${sourceType === 'voltage_source' ? '+ −' : '→'}</text>`
      : `<rect x="${center - 21}" y="${y - 7}" width="42" height="14" fill="var(--bg-panel)" stroke="${stroke}"/>`;
    return `<g data-node-a="${row.nodeA}" data-node-b="${row.nodeB}" data-branch="${esc(row.label)}">
      <path d="M ${left} ${y} H ${center - (row.source ? 15 : 21)}" fill="none" stroke="${stroke}"/>
      <path d="${row.source ? `M ${center + 15} ${y} H ${center + 21} ` : ''}${rightLead} H ${right}" fill="none" stroke="${stroke}"/>
      ${symbol}
      <circle cx="${a}" cy="${y}" r="3" fill="currentColor"/><circle cx="${b}" cy="${y}" r="3" fill="currentColor"/>
      <text x="${center}" y="${y - 18}" fill="${stroke}">${esc(row.label)}</text>
      <text x="${center}" y="${y + 23}" fill="currentColor">${esc(row.value)}</text>
    </g>`;
  });
  const rails = nodes.map((node) => {
    const x = railX.get(node)!;
    const ys = levels.get(node)!;
    return `<g data-equivalent-node="${node}">
      <path d="M ${x} 28 V ${Math.max(...ys)}" fill="none" stroke="currentColor"/>
      <text x="${x}" y="20" fill="currentColor">${node === 0 ? 'GND' : `N${node}`}</text>
    </g>`;
  });
  return `<svg viewBox="0 0 ${width} ${height}" class="${before ? 'mini-eq-before' : 'mini-eq-svg'}" role="img"
    aria-label="${before ? 'Circuito antes de obtener' : 'Circuito equivalente tras'} ${esc(step.resultLabel)}" text-anchor="middle" font-size="12">
    ${rails.join('')}${output.join('')}
    </svg>`;
}
