// Fixture-based checks of the common row formatter and CSV export, no DOM required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { magnitudeRows } from '../../src/core/magnitudePresentation.ts';
import { defaultPresentation, exportPresentation, presetUnits } from '../../src/core/presentation.ts';
import { buildResultsCsv, sanitizeCsvCell } from '../../src/export/csvExport.ts';

const component=(id,type,value,extra={})=>({id,designator:id.toUpperCase(),type,value,x:0,y:0,rotation:0,displayUnit:'',...extra});
const origins={resistance:'Dato conocido',voltage:'Calculado',current:'Calculado',power:'Calculado'};
function solution(components,results=[]){return {ok:results.length>0,netlist:{nodes:[],branches:components.map(component=>({component,nodeA:1,nodeB:0})),groundNodeId:0,hasExplicitGround:false,diagnostics:[],terminalToNode:new Map(),islandCount:1},nodeVoltages:new Map(),branchResults:results,totalResistance:null,totalCurrent:null,totalPowerAbsorbed:NaN,totalPowerDelivered:NaN,conservation:null,diagnostics:[]};}
const columns=(csv,id)=>csv.split('\r\n').find(row=>row.startsWith(`"${id}";`)).split(';').map(s=>s.slice(1,-1));

test('shared presentation rows and CSV retain sign and all four independent units',()=>{
  const r=component('r1','resistor',220), v=component('v1','voltage_source',12);
  const i=12/220,power=12*i;
  const s=solution([r,v],[{componentId:'r1',designator:'R1',type:'resistor',nodeA:1,nodeB:0,resistance:220,voltage:12,current:i,power,energyRole:'absorbe',status:'calculado',origins},{componentId:'v1',designator:'V1',type:'voltage_source',nodeA:1,nodeB:0,resistance:null,voltage:12,current:-i,power:-power,energyRole:'entrega',status:'calculado',origins:{...origins,resistance:'No aplicable'}}]);
  s.totalResistance=220;s.totalCurrent=i;s.totalPowerAbsorbed=power;s.totalPowerDelivered=power;
  const original=JSON.stringify(s.branchResults);
  const p=defaultPresentation();p.units=presetUnits('class');p.units.resistance='kΩ';p.precisionMode='decimals';p.precision=2;
  const rows=magnitudeRows(s,p),csv=buildResultsCsv(s,p);
  assert.equal(rows[0].cells.current.full,'54,55 mA');assert.equal(rows[1].cells.power.full,'-654,55 mW');
  assert.deepEqual(columns(csv,'R1').slice(2,10),['0,22','kΩ','12,00','V','54,55','mA','654,55','mW']);
  assert.equal(columns(csv,'V1')[2],'—');assert.equal(rows.at(-1).cells.voltage.full,'—');
  assert.equal(columns(csv,'TOTAL')[6],'54,55');
  p.exportMode='si'; const si=columns(buildResultsCsv(s,exportPresentation(p)),'R1');assert.equal(si[3],'Ω');assert.equal(si[7],'A');assert.equal(Number(si[6].replace(',','.')),i);
  assert.equal(JSON.stringify(s.branchResults),original);
});
test('known zero is distinct from unknown, invalid and open resistance',()=>{
  const r=component('r1','resistor',-1),v=component('v1','voltage_source',0),sw=component('s1','switch',0,{closed:false});
  const s=solution([r,v,sw]);const p=defaultPresentation();const rows=magnitudeRows(s,p);
  assert.equal(rows[0].cells.resistance.full,'—');assert.equal(rows[0].cells.resistance.origin,'Inválido');assert.equal(rows[0].cells.current.origin,'Indeterminado');
  assert.equal(rows[1].cells.resistance.origin,'No aplicable');assert.equal(rows[1].cells.voltage.formattedNumber,'0,000');
  assert.equal(rows[2].cells.resistance.full,'∞ Ω');assert.equal(rows[2].cells.current.formattedNumber,'0,000');
  const csv=buildResultsCsv(s,p);assert.equal(columns(csv,'R1')[2],'—');assert.equal(columns(csv,'V1')[6],'—');assert.equal(columns(csv,'S1')[2],'∞');
});
test('CSV escaping, separators and signed numbers remain compatible',()=>{
  assert.equal(sanitizeCsvCell('-1,25e-3'),'"-1,25e-3"');assert.equal(sanitizeCsvCell('=2+2'),'"\'=2+2"');assert.equal(sanitizeCsvCell('R"1'),'"R""1"');
  const csv=buildResultsCsv(solution([]));assert.ok(csv.startsWith('\uFEFF"Identificador";"Componente";'));assert.ok(csv.includes('"Origen_R"'));
});
