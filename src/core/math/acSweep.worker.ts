import { sweepCircuit, type SweepSpec } from './acFrequency.ts';
import type { CircuitDiagram } from '../model/types.ts';

self.addEventListener('message', (event: MessageEvent<{ diagram: CircuitDiagram; spec: SweepSpec }>) => {
  const started = performance.now();
  try {
    const points = sweepCircuit(event.data.diagram, event.data.spec, done => self.postMessage({ kind: 'progress', done }));
    self.postMessage({ kind: 'complete', points, elapsed: performance.now() - started });
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : 'El barrido no se pudo completar.' });
  }
});
