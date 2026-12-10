import { expect, it } from 'vitest';
import { PRACTICE_EXERCISES } from '../../src/tools/academicContent.ts';

it('keeps the rewritten practice values and describes the unloaded divider', () => {
  const values = PRACTICE_EXERCISES.map(({ id, expectedValue, kind, unitHint }) => [id, expectedValue, kind, unitHint]);
  expect(values).toEqual([
    ['prac-1', 12 / 220, 'current', 'mA'],
    ['prac-2', 10, 'voltage', 'V'],
    ['prac-3', 1200, 'resistance', 'Ω'],
    ['prac-4', 0, 'voltage', 'V'],
  ]);
  const divider = PRACTICE_EXERCISES.find(({ id }) => id === 'prac-2');
  expect(divider?.title).toContain('sin carga');
  expect(divider?.prompt).toContain('voltímetro ideal');
});
