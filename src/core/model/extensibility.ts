import type { AnalysisDomain, CircuitComponent } from './types.ts';

/**
 * Architectural extension points for future domains:
 * AC phasors, impedance (R, L, C), transient response, diodes, BJTs/MOSFETs, op-amps, digital.
 * None of these domains are exposed as active fake simulations in v1 DC.
 */
export interface ComplexNumber {
  re: number;
  im: number;
}

export interface SolverDomainContext {
  domain: AnalysisDomain;
  frequencyHz?: number;
  timeStepSec?: number;
}

export interface MatrixStampAdapter {
  readonly domain: AnalysisDomain;
  readonly supportedTypes: ReadonlyArray<string>;
  stampComponent(
    component: CircuitComponent,
    nodeA: number,
    nodeB: number,
    ctx: SolverDomainContext,
  ): void;
}

export class ExtensionRegistry {
  private readonly adapters = new Map<AnalysisDomain, MatrixStampAdapter>();

  register(adapter: MatrixStampAdapter): void {
    this.adapters.set(adapter.domain, adapter);
  }

  getAdapter(domain: AnalysisDomain): MatrixStampAdapter | undefined {
    return this.adapters.get(domain);
  }

  listSupportedDomains(): AnalysisDomain[] {
    return Array.from(this.adapters.keys());
  }
}

export const domainRegistry = new ExtensionRegistry();
