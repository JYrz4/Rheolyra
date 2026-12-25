// Standalone test suite: no dependencies required, Node >=22.6.
// node --experimental-strip-types --test tests/presentation/presentation.node.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNumericToken, parseValueWithUnit, formatQuantity } from '../../src/core/units.ts';
import { defaultPresentation, exportPresentation, formatPresentedLatexQuantity, formatPresentedNumber, formatPresentedQuantity, loadPresentation, MAGNITUDE_KINDS, normalizePresentation, presetUnits, savePresentation, unitChoices } from '../../src/core/presentation.ts';

test('independent units and preset configurations', () => {
  const p=defaultPresentation(); p.units={resistance:'kΩ',voltage:'mV',current:'µA',power:'mW'}; p.precisionMode='decimals'; p.precision=2;
  const values=Object.freeze({resistance:1234.56,voltage:-2,current:4e-6,power:0.0025});
  assert.deepEqual(MAGNITUDE_KINDS.map(k=>formatPresentedQuantity(values[k],k,p).full),['1,23 kΩ','-2000,00 mV','4,00 µA','2,50 mW']);
  assert.deepEqual(presetUnits('class'),{resistance:'Ω',voltage:'V',current:'mA',power:'mW'});
  assert.deepEqual(presetUnits('si'),{resistance:'base',voltage:'base',current:'base',power:'base'});
  assert.ok(Object.values(presetUnits('auto')).every(x=>x==='auto'));
  assert.equal(values.resistance,1234.56);
});
for(const [kind,base] of [['resistance','Ω'],['voltage','V'],['current','A'],['power','W']]) {
  test(`${kind}: equivalence of seven prefixes and Spanish decimals`,()=>{
    const p=defaultPresentation(); p.precisionMode='decimals';p.precision=2;
    for(const [prefix,factor] of [['n',1e-9],['µ',1e-6],['m',1e-3],['',1],['k',1e3],['M',1e6],['G',1e9]]){
      const symbol=prefix+base;assert.ok(unitChoices(kind).includes(symbol));
      const parsed=parseValueWithUnit(`1,25 ${symbol}`,kind);assert.ok(parsed.ok);
      assert.ok(Math.abs(parsed.value/factor-1.25)<1e-12);
      p.units[kind]=symbol;assert.equal(formatPresentedQuantity(parsed.value,kind,p).full,`1,25 ${symbol}`);
    }
  });
}
test('automatic selection, boundary carry and backward compatibility',()=>{
  const p=defaultPresentation();
  for(const [value,unit] of [[1e-9,'nA'],[-1e-6,'µA'],[1e-3,'mA'],[0,'A'],[-1,'A'],[1e3,'kA'],[1e6,'MA'],[1e9,'GA'],[999.99,'kA']]) assert.equal(formatPresentedQuantity(value,'current',p).unit,unit);
  assert.equal(formatQuantity(1e-9,'power').unit,'mW');
  assert.equal(formatQuantity(0.05454,'current',{unitPreference:'mA'}).full,'54,54 mA');
});
test('decimals, scientific and engineering notation',()=>{
  const p=defaultPresentation(); p.precisionMode='decimals';p.precision=2;
  assert.equal(formatPresentedNumber(-12.3456,p),'-12,35');
  assert.equal(formatPresentedNumber(-0,p),'0,00');
  assert.equal(formatPresentedNumber(1e-9,p),'1,00e-9');
  p.notation='scientific';assert.equal(formatPresentedNumber(12345,p),'1,23e+4');
  p.notation='engineering';assert.equal(formatPresentedNumber(12345,p),'12,35e+3');
  assert.equal(formatPresentedNumber(999.999,p),'1,00e+3');
  assert.equal(formatPresentedNumber(0.000012345,p),'12,35e-6');
  p.precisionMode='significant';p.precision=3;assert.equal(formatPresentedNumber(-999.999,p),'-1,00e+3');
  p.notation='decimal';assert.equal(formatPresentedNumber(0.0012345,p),'0,00123');
  p.precisionMode='decimals';p.precision=0;assert.equal(formatPresentedNumber(0,p),'0');
});
test('Spanish parsing, incompatible dimensions, micro aliases',()=>{
  assert.equal(parseNumericToken('1.200,5'),1200.5);assert.equal(parseNumericToken('1,2e-3'),0.0012);
  assert.equal(parseNumericToken('1,2,3'),null);assert.equal(parseValueWithUnit('1,2 mA','voltage').ok,false);
  assert.deepEqual(parseValueWithUnit('3 μA','current'),parseValueWithUnit('3 uA','current'));
});
test('Spanish grouped thousands, resistor marks and no silent underflow',()=>{
  assert.equal(parseNumericToken('1.200'),1200);
  assert.equal(parseNumericToken('1.234.567'),1234567);
  assert.equal(parseNumericToken('1,200'),1.2);
  assert.equal(parseNumericToken('0.001'),0.001);
  assert.equal(parseNumericToken('1.200e-3'),0.0012);
  assert.equal(parseNumericToken('1 2'),null);
  assert.equal(parseNumericToken('1e-400'),null);
  assert.equal(parseNumericToken('0e-400'),0);
  assert.equal(parseValueWithUnit('1.200 Ω','resistance').value,1200);
  assert.equal(parseValueWithUnit('4k7','resistance').value,4700);
  assert.equal(parseValueWithUnit('4R7 Ω','resistance').value,4.7);
  assert.equal(parseValueWithUnit('2M2','resistance').value,2200000);
  assert.equal(parseValueWithUnit('4k7','voltage').ok,false);
  assert.equal(parseValueWithUnit('1e-320 nA','current').ok,false);
});
test('finite extremes, underflow/overflow fallback and unknowns',()=>{
  const p=defaultPresentation();
  for(const value of [null,undefined,NaN,Infinity,-Infinity]) assert.equal(formatPresentedQuantity(value,'power',p).full,'—');
  p.units.current='nA';assert.equal(formatPresentedQuantity(Number.MAX_VALUE,'current',p).unit,'A');
  p.units.current='GA';const tiny=formatPresentedQuantity(Number.MIN_VALUE,'current',p);assert.equal(tiny.unit,'A');assert.notEqual(Number(tiny.formattedNumber.replace(',','.')),0);
  for(const value of [Number.MIN_VALUE,Number.MAX_VALUE,-0.12345678901234567,0,1e-300,1e300]){
    const exact=formatPresentedQuantity(value,'current','si-exact');assert.equal(Number(exact.formattedNumber.replace(',','.')),value);assert.equal(exact.unit,'A');
  }
  for(const notation of ['decimal','scientific','engineering']) for(const precisionMode of ['decimals','significant']) for(const precision of [1,4,12]){
    for(const value of [Number.MIN_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE,-Number.MIN_VALUE,1e-300,1e300]){
      const s=formatPresentedNumber(value,{notation,precisionMode,precision});assert.ok(s.length<35);assert.ok(!/NaN|Infinity|^[-]?0(?:,0+)?(?:e[+-]?\d+)?$/.test(s),s);
      if(notation==='engineering')assert.ok(Number(s.split('e')[1])%3===0);
    }
  }
});
test('LaTeX, persistence, invalid storage and exact export',()=>{
  const p=defaultPresentation();p.units.current='µA';p.units.power='mW';p.exportMode='si';p.notation='engineering';
  assert.ok(formatPresentedLatexQuantity(0.0025,'power',p).includes('\\mathrm{mW}'));
  const storage=new Map();const io={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
  assert.equal(savePresentation(p,io),true);assert.deepEqual(loadPresentation(io),p);assert.equal(exportPresentation(p),'si-exact');
  const invalid=normalizePresentation({units:{current:'kΩ',voltage:'mV'},precisionMode:'significant',precision:0,notation:'bad'});
  assert.equal(invalid.units.current,'auto');assert.equal(invalid.units.voltage,'mV');assert.equal(invalid.precision,1);assert.equal(invalid.notation,'decimal');
  assert.deepEqual(loadPresentation({getItem:()=>'{bad'}),defaultPresentation());assert.equal(savePresentation(p,{setItem:()=>{throw Error('blocked')}}),false);
});
