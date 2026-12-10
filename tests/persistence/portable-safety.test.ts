import { describe, expect, it } from 'vitest';
import { sanitizeCsvCell } from '../../src/export/csvExport.ts';
import { safeDownloadName } from '../../src/export/svgPngExport.ts';
import { assertBackupJsonDepth, validateBackupBundle } from '../../src/persistence/validator.ts';
import { inspectEditorGeometry } from '../../src/core/model/geometryBudget.ts';
import { createEmptyDiagram } from '../../src/core/model/factory.ts';

describe('Portable data safety', () => {
  it('caps JSON nesting without counting delimiters inside escaped strings', () => {
    const ordinary = JSON.stringify({ text: '"\\' + '[{'.repeat(100) });
    expect(() => assertBackupJsonDepth(ordinary)).not.toThrow();
    expect(() => assertBackupJsonDepth('['.repeat(65) + '0' + ']'.repeat(65))).toThrow(/niveles/);
  });

  it('keeps oversized drawings valid as data while refusing their execution in the editor', async () => {
    const diagram = createEmptyDiagram('Synthetic geometry');
    for (let wire = 0; wire < 6; wire++) {
      diagram.wires.push({
        id: 'W' + wire,
        points: Array.from({ length: 490 }, (_, point) => ({ x: point * 20, y: wire * 20 })),
      });
    }
    const backup = { format: 'ohmnia-backup', encrypted: false, projects: [diagram] };
    await expect(validateBackupBundle(backup)).resolves.toMatchObject({ projects: [{ id: diagram.id }] });
    expect(inspectEditorGeometry(diagram).kind).toBe('work');
    expect(inspectEditorGeometry({ ...diagram, wires: diagram.wires.slice(0, 2) }).kind).toBe('ready');
  });

  it('keeps negative numbers and guards spreadsheet text after ignored characters', () => {
    expect(sanitizeCsvCell('-12,5')).toBe('"-12,5"');
    expect(sanitizeCsvCell('\t42')).toBe('"\'\t42"');
    expect(sanitizeCsvCell('\u200B＝nota')).toBe('"\'\u200B＝nota"');
  });

  it('preserves the export suffix with a reserved name or a long label', () => {
    expect(safeDownloadName('AUX.csv')).toBe('_AUX.csv');
    expect(safeDownloadName('..\\Informe\u202E.svg')).toBe('-Informe-.svg');
    expect(safeDownloadName('a'.repeat(160) + '.png')).toBe('a'.repeat(100) + '.png');
  });
});
