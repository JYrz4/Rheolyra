// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import type { CircuitComponent } from '../../src/core/model/types.ts';
import { solveMNA, type MnaSolution } from '../../src/core/math/mna.ts';
import { generateResolution } from '../../src/core/math/stepGenerator.ts';
import { magnitudeRows } from '../../src/core/magnitudePresentation.ts';
import { defaultPresentation, exportPresentation, presetUnits, formatPresentedQuantity, formatPresentedLatexQuantity, formatDidacticLatexQuantity, type PresentationPreferences, type PresentationFormat } from '../../src/core/presentation.ts';
import { renderTablePanel } from '../../src/ui/panels/TablePanel.ts';
import { buildResultsCsv, sanitizeCsvCell } from '../../src/export/csvExport.ts';
import { buildAcademicReportHtml } from '../../src/export/reportExport.ts';

function fixtureCircuit(voltage = 12, resistance = 220) {
  const diagram = createEmptyDiagram('Presentation example');
  const v = createComponent('voltage_source', 100, 100, [], { id:'v', designator:'V1', value:voltage });
  const r = createComponent('resistor', 100, 200, [v], { id:'r', designator:'R1', value:resistance });
  const g = createComponent('ground', 140, 240, [v,r], { id:'g' });
  diagram.components = [v,r,g];
  diagram.wires = [
    createWire([{x:60,y:100},{x:60,y:200}],{componentId:'v',terminalId:'a'},{componentId:'r',terminalId:'a'}),
    createWire([{x:140,y:100},{x:140,y:200}],{componentId:'v',terminalId:'b'},{componentId:'r',terminalId:'b'}),
    createWire([{x:140,y:200},{x:140,y:220}],{componentId:'r',terminalId:'b'},{componentId:'g',terminalId:'gnd'}),
  ];
  return diagram;
}
function unsolved(components: CircuitComponent[]): MnaSolution {
  return { ok:false, netlist:{ nodes:[], branches:components.map(component=>({ component,nodeA:1,nodeB:0 })), groundNodeId:0, hasExplicitGround:false, diagnostics:[], terminalToNode:new Map(), islandCount:1 }, nodeVoltages:new Map(), branchResults:[], totalResistance:null,totalCurrent:null,totalPowerAbsorbed:NaN,totalPowerDelivered:NaN,conservation:null,diagnostics:[] };
}
function csvColumns(csv: string, id: string): string[] {
  const row = csv.split('\r\n').find(line=>line.startsWith(`"${id}";`));
  if (!row) throw new Error('Missing CSV row: '+id);
  return row.split(';').map(x=>x.slice(1,-1));
}
function change(container: HTMLElement, action: string, value: string, kind?: string) {
  const selector = `[data-action="${action}"]${kind ? `[data-kind="${kind}"]` : ''}`;
  const input = container.querySelector<HTMLSelectElement>(selector)!;
  input.value=value; input.dispatchEvent(new Event('change',{bubbles:true}));
}
describe('Table and exports', () => {
  it('keeps canonical solution unchanged and uses the same values in UI, CSV and report', () => {
    const diagram=fixtureCircuit(); const solution=solveMNA(diagram);
    expect(solution.ok).toBe(true);
    const original = JSON.stringify(solution.branchResults); const originalDiagram=JSON.stringify(diagram);
    const prefs=defaultPresentation(); prefs.units=presetUnits('class'); prefs.units.resistance='kΩ'; prefs.precisionMode='decimals'; prefs.precision=2;
    const rows=magnitudeRows(solution,prefs); const r=rows.find(row=>row.designator==='R1')!;
    expect(r.cells.resistance.full).toBe('0,22 kΩ');
    expect(r.cells.current.full).toBe('54,55 mA');
    expect(rows.find(row=>row.designator==='V1')!.cells.power.formattedNumber.startsWith('-')).toBe(true);
    const csv=buildResultsCsv(solution,prefs); const cols=csvColumns(csv,'R1');
    expect(cols.slice(2,10)).toEqual(['0,22','kΩ','12,00','V','54,55','mA','654,55','mW']);
    const report=generateResolution(diagram,{solution,presentation:prefs});
    const html=buildAcademicReportHtml(diagram,report,'',prefs);
    expect(html).toContain('54,55 mA'); expect(html).toContain('654,55 mW');
    const container=document.createElement('div');
    renderTablePanel(container,solution,{presentation:prefs,selectedComponentId:'r',onSelectComponent:vi.fn(),onPresentationChange:vi.fn(),onCopyTable:vi.fn()});
    expect(container.querySelector('[data-row-comp="r"]')?.textContent).toContain('54,55 mA');
    expect(container.querySelector('[data-row-comp="r"]')?.classList.contains('is-row-active')).toBe(true);
    prefs.exportMode='si'; const si=csvColumns(buildResultsCsv(solution,exportPresentation(prefs)),'R1');
    expect(si[3]).toBe('Ω'); expect(si[7]).toBe('A'); expect(Number(si[6]!.replace(',','.'))).toBe(solution.branchResults.find(b=>b.componentId==='r')!.current);
    expect(JSON.stringify(solution.branchResults)).toBe(original); expect(JSON.stringify(diagram)).toBe(originalDiagram);
  });
  it('supports independent controls, presets, details and copying without changing the model', () => {
    const container=document.createElement('div'); document.body.append(container);
    const solution=solveMNA(fixtureCircuit()); let prefs=defaultPresentation(); const copy=vi.fn(); const select=vi.fn();
    const render=()=>renderTablePanel(container,solution,{presentation:prefs,selectedComponentId:null,onSelectComponent:select,onCopyTable:copy,onPresentationChange:(next:PresentationPreferences)=>{prefs=next;render();}});
    render(); change(container,'table-unit-preset','class');
    expect(prefs.units).toEqual(presetUnits('class'));
    change(container,'table-unit-kind','kΩ','resistance'); change(container,'table-unit-kind','µA','current');
    expect(prefs.units).toEqual({resistance:'kΩ',voltage:'V',current:'µA',power:'mW'});
    container.querySelector<HTMLDetailsElement>('details')!.open=true;
    change(container,'table-precision-mode','decimals'); change(container,'table-precision','0'); change(container,'table-notation','engineering'); change(container,'table-export-mode','si');
    expect(container.querySelector<HTMLDetailsElement>('details')!.open).toBe(true); expect(prefs).toMatchObject({precisionMode:'decimals',precision:0,notation:'engineering',exportMode:'si'});
    container.querySelector<HTMLButtonElement>('[data-action="copy-table"]')!.click(); expect(copy).toHaveBeenCalledOnce();
    container.querySelector<HTMLTableRowElement>('[data-row-comp="r"]')!.click(); expect(select).toHaveBeenCalledWith('r');
    container.remove();
  });
  it('never turns unknown, non-applicable or invalid magnitudes into zero', () => {
    const r=createComponent('resistor',0,0,[],{id:'r',designator:'R1',value:-1});
    const v=createComponent('voltage_source',0,100,[r],{id:'v',designator:'V1',value:0});
    const sw=createComponent('switch',0,200,[r,v],{id:'s',designator:'S1',closed:false});
    const solution=unsolved([r,v,sw]); const prefs=defaultPresentation();
    const rows=magnitudeRows(solution,prefs);
    expect(rows[0]!.cells.resistance).toMatchObject({full:'—',origin:'Inválido'});
    expect(rows[0]!.cells.current).toMatchObject({full:'—',origin:'Indeterminado'});
    expect(rows[1]!.cells.resistance).toMatchObject({full:'—',origin:'No aplicable'});
    expect(rows[1]!.cells.voltage.formattedNumber).toBe('0,000');
    expect(rows[2]!.cells.resistance.full).toBe('∞ Ω');
    expect(csvColumns(buildResultsCsv(solution,prefs),'R1')[2]).toBe('—');
    expect(csvColumns(buildResultsCsv(solution,prefs),'V1')[6]).toBe('—');
    expect(sanitizeCsvCell('-1,25e-3')).toBe('"-1,25e-3"');
    expect(sanitizeCsvCell('=2+2')).toBe('"\'=2+2"');
  });
});

// Regression for coordination review: 15 V and 220 Ω must not become operands
// of 20 V and 200 Ω when results are displayed with one significant figure.
describe('Didactic operations and configurable results', () => {
  // Table preferences must never reach the operations; 1.3 adds an explicit digits choice for procedures.
  const classOne = (): PresentationPreferences => ({...defaultPresentation(), units:presetUnits('class'), precisionMode:'significant', precision:1, stepDigits:'full'});
  const sections = (report: ReturnType<typeof generateResolution>, step: number) => report.sections.find(s => s.stepNumber === step)!;
  function reportSection(html: string, index: number): HTMLElement {
    const host = document.createElement('div'); host.innerHTML = html;
    return host.querySelectorAll<HTMLElement>('.report-sec')[index-1]!;
  }
  it('keeps 15 V and 220 Ω in the actual series-parallel substitutions and marks the result approximate', () => {
    const diagram = fixtureCircuit(15,220), solution = solveMNA(diagram);
    expect(solution.ok).toBe(true);
    const p = classOne();
    const report = generateResolution(diagram,{solution,method:'series_parallel',presentation:p});
    expect(report.chosenMethod).toBe('series_parallel');
    expect(sections(report,1).bullets).toContain('V1 = 15 V');
    expect(sections(report,1).bullets).toContain('R1 = 220 Ω');
    const operations = sections(report,7).latexBlocks.join('\n');
    const voltage = formatDidacticLatexQuantity(15,'voltage');
    const resistance = formatDidacticLatexQuantity(220,'resistance');
    expect(operations).toContain(`\\frac{${voltage}}{${resistance}} \\approx `);
    expect(operations).toContain(formatDidacticLatexQuantity(15/220,'current'));
    expect(operations).not.toContain('70\\,\\mathrm{mA}');
    const branchSubstitution = sections(report,6).latexBlocks.join('\n');
    expect(branchSubstitution).toContain(resistance);
    expect(branchSubstitution).toContain('\\approx');
    expect(sections(report,8).bullets).toContain('It ≈ 70 mA');
    expect(sections(report,8).bullets.join(' ')).toContain('1 mA = 0,001 A');
    expect(sections(report,8).latexBlocks.join(' ')).toContain('I_t \\approx 70\\,\\mathrm{mA}');
    const csv = csvColumns(buildResultsCsv(solution,p),'R1');
    expect(csv.slice(2,8)).toEqual(['200','Ω','20','V','70','mA']);
    expect(solution.branchResults.find(br=>br.componentId==='r')!.current).toBeCloseTo(15/220,14);
  });
  it('preserves actual operation blocks across profiles, precision modes and notations, including SI export', () => {
    const diagram = fixtureCircuit(15,220), solution = solveMNA(diagram);
    expect(solution.ok).toBe(true);
    const canonical = JSON.stringify(solution.branchResults), original = JSON.stringify(diagram);
    const base = generateResolution(diagram,{solution,method:'series_parallel',presentation:'si-exact'});
    const formats: PresentationFormat[] = [classOne(), 'si-exact'];
    for (const units of [presetUnits('auto'), presetUnits('si'), {resistance:'kΩ',voltage:'mV',current:'µA',power:'µW'} as const]) {
      for (const notation of ['decimal','scientific','engineering'] as const) {
        formats.push({...defaultPresentation(),units,notation,precisionMode:'significant',precision:1,stepDigits:'full'});
        formats.push({...defaultPresentation(),units,notation,precisionMode:'decimals',precision:2,stepDigits:'full'});
      }
    }
    const baselineHtml = buildAcademicReportHtml(diagram,base,'','si-exact');
    const baselineOps = reportSection(baselineHtml,5).innerHTML;
    for (const format of formats) {
      const report = generateResolution(diagram,{solution,method:'series_parallel',presentation:format});
      for (const step of [1,6,7,10]) {
        expect(sections(report,step).latexBlocks).toEqual(sections(base,step).latexBlocks);
        expect(sections(report,step).bullets).toEqual(sections(base,step).bullets);
      }
      const expected = formatPresentedQuantity(solution.branchResults.find(br=>br.componentId==='r')!.current,'current',format).full;
      expect(sections(report,8).bullets.join(' ')).toContain(`I ≈ ${expected}`);
      const html = buildAcademicReportHtml(diagram,report,'',format);
      expect(reportSection(html,3).textContent).toContain('15 V');
      expect(reportSection(html,3).textContent).toContain('220 Ω');
      expect(reportSection(html,5).innerHTML).toBe(baselineOps);
      expect(reportSection(html,6).textContent).toContain(`I ≈ ${expected}`);
      expect(reportSection(html,7).textContent).toContain(expected);
      expect(reportSection(html,5).querySelector('annotation[encoding="application/x-tex"]')).not.toBeNull();
      const currentLatex = formatPresentedLatexQuantity(solution.totalCurrent,'current',format);
      expect(sections(report,8).latexBlocks.join(' ')).toContain(`I_t \\approx ${currentLatex}`);
    }
    expect(JSON.stringify(solution.branchResults)).toBe(canonical);
    expect(JSON.stringify(diagram)).toBe(original);
  });
  it('keeps numeric traces of nodal, mesh and MNA independent of result formatting', () => {
    const diagram=fixtureCircuit(15,220), solution=solveMNA(diagram);
    for (const method of ['nodal','mesh','mna'] as const) {
      const base=generateResolution(diagram,{solution,method,presentation:'si-exact'});
      const coarse=generateResolution(diagram,{solution,method,presentation:classOne()});
      expect(base.chosenMethod).toBe(method);
      for (const step of [1,6,7,10]) {
        expect(sections(coarse,step).latexBlocks).toEqual(sections(base,step).latexBlocks);
        expect(sections(coarse,step).bullets).toEqual(sections(base,step).bullets);
      }
      expect(sections(coarse,8).bullets.join(' ')).toContain('70 mA');
    }
  });
  it('does not re-round parallel reduction operands or reconstruct their equations in the report', () => {
    const diagram=fixtureCircuit(15,220.123456789);
    const r2=createComponent('resistor',100,300,diagram.components,{id:'r2',designator:'R2',value:330.23456789});
    diagram.components.push(r2);
    diagram.wires.push(
      createWire([{x:60,y:200},{x:60,y:300}],{componentId:'r',terminalId:'a'},{componentId:'r2',terminalId:'a'}),
      createWire([{x:140,y:200},{x:140,y:300}],{componentId:'r',terminalId:'b'},{componentId:'r2',terminalId:'b'}),
    );
    const solution=solveMNA(diagram);
    expect(solution.ok).toBe(true);
    const p=classOne(), report=generateResolution(diagram,{solution,method:'series_parallel',presentation:p});
    expect(report.chosenMethod).toBe('series_parallel');
    const sub=sections(report,6).latexBlocks.join('\n');
    expect(sub).toContain(formatDidacticLatexQuantity(220.123456789,'resistance'));
    expect(sub).toContain(formatDidacticLatexQuantity(330.23456789,'resistance'));
    expect(report.seriesParallel?.steps.length).toBeGreaterThan(0);
    const html=buildAcademicReportHtml(diagram,report,'',p);
    const math=[...reportSection(html,5).querySelectorAll('annotation[encoding="application/x-tex"]')].map(e=>e.textContent);
    expect(math).toEqual([...sections(report,6).latexBlocks,...sections(report,7).latexBlocks]);
    // Abbreviated procedures shorten computed values only; the entered data stay exact.
    const compactHtml=buildAcademicReportHtml(diagram,report,'',{...p,stepDigits:'compact'});
    const compact=[...reportSection(compactHtml,5).querySelectorAll('annotation[encoding="application/x-tex"]')].map(e=>e.textContent).join(' ');
    expect(compact).toContain(formatDidacticLatexQuantity(220.123456789,'resistance'));
    expect(compact).toContain(formatDidacticLatexQuantity(330.23456789,'resistance'));
    expect(compact).not.toContain(formatDidacticLatexQuantity(solution.totalResistance!,'resistance'));
    expect(compact).toContain('132{,}082');
  });
});
