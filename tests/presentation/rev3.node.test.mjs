// Regression tests for headless rendering, focus restoration and the SI procedure.
// A minimal DOM-like fixture checks renderer logic; the browser suite remains separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTablePanel } from '../../src/ui/panels/TablePanel.ts';
import { formatDidacticCurrentSubstitution } from '../../src/core/presentation.ts';

const invalid = {id:'r',designator:'R1',type:'resistor',value:-1,x:0,y:0,rotation:0,displayUnit:'Ω'};
const solution = {ok:false,netlist:{nodes:[],branches:[{component:invalid,nodeA:1,nodeB:0}],groundNodeId:0,hasExplicitGround:false,diagnostics:[],terminalToNode:new Map(),islandCount:1},nodeVoltages:new Map(),branchResults:[],totalResistance:null,totalCurrent:null,totalPowerAbsorbed:NaN,totalPowerDelivered:NaN,conservation:null,diagnostics:[],invalidBranchMagnitudes:{componentId:'r',quantities:['resistance']}};
const opts = {unitPreference:'auto',selectedComponentId:null,onSelectComponent(){},onCopyTable(){},onUnitPreferenceChange(){}};
function fixture(ownerDocument, inside = false) {
  const calls = [];
  const controls = ['voltage','current','resistance'].map(kind=>({dataset:{action:'table-unit-kind',kind},focus(options){calls.push([kind,options]);}}));
  const container = {
    innerHTML:'',
    querySelector(){return null;},
    querySelectorAll(selector){return selector==='[data-action]'?controls:[];},
    contains(el){assert.equal(el,ownerDocument.activeElement);return inside;},
  };
  if (ownerDocument !== undefined) container.ownerDocument=ownerDocument;
  return {container,calls};
}
function assertInvalid(container) {
  assert.match(container.innerHTML, /<td class="num">—<small class="magnitude-origin">Inválido<\/small><\/td>/);
  assert.match(container.innerHTML, /<td class="num">—<small class="magnitude-origin">Indeterminado<\/small><\/td>/);
}
test('no global document or ownerDocument; invalid and unknown stay distinct from zero',()=>{
  assert.equal(typeof globalThis.document,'undefined');
  const {container,calls}=fixture(undefined);
  delete container.contains; // a minimal headless container may not implement it
  renderTablePanel(container,solution,opts);
  assertInvalid(container);assert.deepEqual(calls,[]);
});
test('owner document without active element does not try to restore focus',()=>{
  for(const owner of [null,{}, {activeElement:null}]) {
    const {container,calls}=fixture(owner);
    delete container.contains;
    renderTablePanel(container,solution,opts);
    assertInvalid(container);assert.deepEqual(calls,[]);
  }
});
test('owner document restores the same action and magnitude without scrolling',()=>{
  const activeElement={dataset:{action:'table-unit-kind',kind:'current'}};
  const {container,calls}=fixture({activeElement},true);
  renderTablePanel(container,solution,opts);
  assertInvalid(container);assert.deepEqual(calls,[['current',{preventScroll:true}]]);
});
test('focus outside the container is not stolen',()=>{
  const {container,calls}=fixture({activeElement:{dataset:{action:'table-unit-kind',kind:'current'}}},false);
  renderTablePanel(container,solution,opts);
  assertInvalid(container);assert.deepEqual(calls,[]);
});
test('12 V mixed reference procedure: original SI operands, approximation, and float64 current',()=>{
  const rt=100+1/(1/200+1/300), expected=12/220;
  const block=formatDidacticCurrentSubstitution('V1',12,rt,12/rt);
  const re=/\\frac\{12\\,\\mathrm\{V\}\}\{220\\,\\mathrm\{\\Omega\s*\}\}\s*\\approx\s*(\d+\{,\}\d+)\\,\\mathrm\{A\}$/;
  const match=block.match(re);assert.ok(match,block);
  assert.equal(Number(match[1].replace('{,}', '.')),expected);
  assert.equal(block.replace('\\mathrm{A}', '\\mathrm{mA}').match(re),null);
  const coarse=block.replace(match[1],'0{,}0545').match(re);
  assert.notEqual(Number(coarse[1].replace('{,}', '.')),expected);
});
