import { cloneDiagram } from '../core/model/factory.ts';
import type { CircuitDiagram } from '../core/model/types.ts';

export class DiagramHistory {
  private undoStack: CircuitDiagram[] = [];
  private redoStack: CircuitDiagram[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 80) {
    this.maxDepth = maxDepth;
  }

  reset(initial?: CircuitDiagram): void {
    this.undoStack = initial ? [cloneDiagram(initial)] : [];
    this.redoStack = [];
  }

  push(snapshot: CircuitDiagram): void {
    this.undoStack.push(cloneDiagram(snapshot));
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(current: CircuitDiagram): CircuitDiagram | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(cloneDiagram(current));
    return cloneDiagram(prev);
  }

  redo(current: CircuitDiagram): CircuitDiagram | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneDiagram(current));
    return cloneDiagram(next);
  }
}
