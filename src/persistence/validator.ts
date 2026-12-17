import {
  MAX_COMPONENTS_PER_DIAGRAM, MAX_JUNCTIONS_PER_DIAGRAM, MAX_POINTS_PER_WIRE, MAX_WIRES_PER_DIAGRAM,
} from '../core/model/geometryBudget.ts';
import { getComponentTerminalSpecs } from '../core/model/terminals.ts';
import { CURRENT_SCHEMA_VERSION, generateUuid } from '../core/model/factory.ts';
import type {
  CircuitComponent,
  CircuitDiagram,
  CircuitWire,
  ComponentType,
  JunctionEntity,
} from '../core/model/types.ts';
import { sha256HexSync } from './sha256.ts';
import type {
  BackupBundle,
  DraftRecord,
  LibraryMetadata,
  SnapshotRecord,
  StoredProjectRecord,
  TrashRecord,
} from './types.ts';

export const MAX_BACKUP_JSON_BYTES = 15 * 1024 * 1024;
export const MAX_CIPHERTEXT_BASE64 = 4 * Math.ceil((MAX_BACKUP_JSON_BYTES + 16) / 3);
export const MAX_ENCRYPTED_FILE_BYTES = MAX_CIPHERTEXT_BASE64 + 4096;

export function assertBackupSize(text: string, limit: number): number {
  const size = text.length <= limit ? new TextEncoder().encode(text).byteLength : text.length;
  if (size > limit) {
    throw new Error(`El archivo supera el límite máximo permitido (${Math.round(limit / (1024 * 1024))} MiB). Usa la copia por partes para una biblioteca grande.`);
  }
  return size;
}
// Bound work before parsing or re-serializing objects from a backup.
export function assertBackupJsonDepth(text: string): void {
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    if (quoted) {
      if (char === 92) i++;
      else if (char === 34) quoted = false;
    } else if (char === 34) quoted = true;
    else if (char === 123 || char === 91) {
      if (++depth > 64) throw new Error('La copia contiene demasiados niveles de datos.');
    } else if (char === 125 || char === 93) {
      if (--depth < 0) throw new Error('El archivo no contiene JSON válido.');
    }
  }
}

export const MAX_NAME_LEN = 200;
export const MAX_DESC_LEN = 4000;
export const MAX_DESIGNATOR_LEN = 32;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_.:-]{1,128}$/;

const VALID_TYPES = new Set<ComponentType>([
  'resistor',
  'capacitor', 'inductor', 'ac_voltage_source', 'ac_current_source',
  'voltage_source',
  'current_source',
  'switch',
  'ground',
  'ammeter',
  'voltmeter',
]);

export function computeSha256HexSync(text: string): string {
  return sha256HexSync(text);
}

export async function computeSha256Hex(text: string): Promise<string> {
  return sha256HexSync(text);
}

export function assertSafeId(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || !SAFE_ID_REGEX.test(raw)) {
    throw new Error(`${label} con identificador inválido o inseguro.`);
  }
  return raw;
}

export function migrateDiagramPayload(raw: unknown, options: { legacyName?: boolean } = {}): CircuitDiagram {
  if (!raw || typeof raw !== 'object') {
    throw new Error('El esquema del circuito no es un objeto válido.');
  }
  const obj = raw as Record<string, unknown>;
  const version = obj.schemaVersion ?? 1;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > CURRENT_SCHEMA_VERSION) {
    throw new Error('Versión del esquema del circuito no admitida.');
  }
  const id = obj.id !== undefined ? assertSafeId(obj.id, 'Proyecto') : generateUuid();
  const nameRaw = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Proyecto importado';
  if (!options.legacyName && nameRaw.length > MAX_NAME_LEN) {
    throw new Error(`El nombre del proyecto excede el límite de ${MAX_NAME_LEN} caracteres.`);
  }
  if (typeof obj.description === 'string' && obj.description.length > MAX_DESC_LEN) {
    throw new Error(`La descripción excede el límite de ${MAX_DESC_LEN} caracteres.`);
  }

  const frequency = obj.acFrequencyHz;
  if (frequency !== undefined && (typeof frequency !== 'number' || !Number.isFinite(frequency) || frequency <= 0)) {
    throw new Error('Frecuencia AC inválida.');
  }
  const components = validateComponents(obj.components);
  const wires = validateWires(obj.wires);
  const junctions = validateJunctions(obj.junctions);
  uniqueKeys([...components, ...wires, ...junctions], (item) => item.id);
  const terminals = new Map(components.map((c) => [c.id, getComponentTerminalSpecs(c.type).map((t) => t.id)]));
  for (const wire of wires) {
    for (const ref of [wire.fromTerminal, wire.toTerminal]) {
      if (ref && !terminals.get(ref.componentId)?.includes(ref.terminalId)) {
        throw new Error(`El cable ${wire.id} referencia un terminal inexistente.`);
      }
    }
  }

  const now = new Date().toISOString();
  return {
    id,
    schemaVersion: Math.max(version, CURRENT_SCHEMA_VERSION),
    name: nameRaw,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    acFrequencyHz: frequency,
    standard: obj.standard === 'ANSI' ? 'ANSI' : 'IEC',
    components,
    wires,
    junctions,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    revision: typeof obj.revision === 'number' && Number.isSafeInteger(obj.revision) && obj.revision >= 0 ? obj.revision : 0,
    tags: Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === 'string' && t.length <= 64).slice(0, 32)
      : undefined,
    difficulty:
      obj.difficulty === 'basico' || obj.difficulty === 'intermedio' || obj.difficulty === 'avanzado'
        ? obj.difficulty
        : undefined,
  };
}

function uniqueKeys<T>(items: T[], keyOf: (item: T) => string): T[] {
  const ids = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    if (ids.has(key)) throw new Error(`Identificador duplicado: ${key}.`);
    ids.add(key);
  }
  return items;
}

function validateComponents(raw: unknown): CircuitComponent[] {
  if (!Array.isArray(raw)) {
    throw new Error('La lista de componentes falta o está corrupta.');
  }
  if (raw.length > MAX_COMPONENTS_PER_DIAGRAM) {
    throw new Error(`El circuito excede el límite de ${MAX_COMPONENTS_PER_DIAGRAM} componentes.`);
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Componente #${idx + 1} corrupto.`);
    }
    const c = item as Record<string, unknown>;
    const id = assertSafeId(c.id, `Componente #${idx + 1}`);
    if (typeof c.designator !== 'string' || !c.designator.trim() || c.designator.length > MAX_DESIGNATOR_LEN) {
      throw new Error(`Componente ${id} con designador inválido.`);
    }
    if (typeof c.type !== 'string' || !VALID_TYPES.has(c.type as ComponentType)) {
      throw new Error(`Tipo de componente no soportado: ${String(c.type)}.`);
    }
    if (typeof c.x !== 'number' || !Number.isFinite(c.x) || typeof c.y !== 'number' || !Number.isFinite(c.y)) {
      throw new Error(`Coordenadas inválidas en ${c.designator}.`);
    }
    if (typeof c.value !== 'number' || !Number.isFinite(c.value)) {
      throw new Error(`Valor numérico inválido en ${c.designator}.`);
    }
    const phase = c.phaseDeg;
    if (phase !== undefined && (typeof phase !== 'number' || !Number.isFinite(phase))) {
      throw new Error('Fase AC inválida.');
    }
    const rot = c.rotation === 0 || c.rotation === 90 || c.rotation === 180 || c.rotation === 270 ? c.rotation : 0;
    return {
      id,
      designator: c.designator.trim(),
      type: c.type as ComponentType,
      x: c.x,
      y: c.y,
      rotation: rot,
      polarityFlipped: Boolean(c.polarityFlipped),
      value: c.value,
      displayUnit: typeof c.displayUnit === 'string' && c.displayUnit.length <= 16 ? c.displayUnit : '',
      phaseDeg: phase,
      closed: typeof c.closed === 'boolean' ? c.closed : undefined,
      known: validateKnownOverrides(c.known),
      unknownTarget:
        c.unknownTarget === 'resistance' ||
        c.unknownTarget === 'voltage' ||
        c.unknownTarget === 'current' ||
        c.unknownTarget === 'power'
          ? c.unknownTarget
          : undefined,
    };
  });
}

function validateKnownOverrides(raw: unknown): CircuitComponent['known'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const k = raw as Record<string, unknown>;
  const out: NonNullable<CircuitComponent['known']> = {};
  for (const field of ['resistance', 'voltage', 'current', 'power'] as const) {
    const val = k[field];
    if (val !== undefined) {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(`Valor conocido inválido en campo ${field}.`);
      }
      out[field] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function validateTerminalRef(raw: unknown): { componentId: string; terminalId: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') throw new Error('Referencia de terminal inválida.');
  const obj = raw as Record<string, unknown>;
  return {
    componentId: assertSafeId(obj.componentId, 'Referencia terminal (componentId)'),
    terminalId: assertSafeId(obj.terminalId, 'Referencia terminal (terminalId)'),
  };
}

function validateWires(raw: unknown): CircuitWire[] {
  if (!Array.isArray(raw)) {
    throw new Error('La lista de cables falta o está corrupta.');
  }
  if (raw.length > MAX_WIRES_PER_DIAGRAM) {
    throw new Error(`El circuito excede el límite de ${MAX_WIRES_PER_DIAGRAM} cables.`);
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object') throw new Error(`Cable #${idx + 1} corrupto.`);
    const w = item as Record<string, unknown>;
    const id = assertSafeId(w.id, `Cable #${idx + 1}`);
    if (!Array.isArray(w.points) || w.points.length < 2 || w.points.length > MAX_POINTS_PER_WIRE) {
      throw new Error(`Cable ${id} con puntos insuficientes o excesivos.`);
    }
    const points = w.points.map((pt) => {
      if (!pt || typeof pt !== 'object') throw new Error(`Punto inválido en cable ${id}.`);
      const p = pt as Record<string, unknown>;
      if (typeof p.x !== 'number' || !Number.isFinite(p.x) || typeof p.y !== 'number' || !Number.isFinite(p.y)) {
        throw new Error(`Coordenadas inválidas en cable ${id}.`);
      }
      return { x: p.x, y: p.y };
    });
    return {
      id,
      points,
      fromTerminal: validateTerminalRef(w.fromTerminal),
      toTerminal: validateTerminalRef(w.toTerminal),
    };
  });
}

function validateJunctions(raw: unknown): JunctionEntity[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('Lista de uniones corrupta.');
  if (raw.length > MAX_JUNCTIONS_PER_DIAGRAM) {
    throw new Error(`El circuito excede el límite de ${MAX_JUNCTIONS_PER_DIAGRAM} uniones.`);
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object') throw new Error(`Unión #${idx + 1} corrupta.`);
    const j = item as Record<string, unknown>;
    const id = assertSafeId(j.id, `Unión #${idx + 1}`);
    if (typeof j.x !== 'number' || !Number.isFinite(j.x) || typeof j.y !== 'number' || !Number.isFinite(j.y)) {
      throw new Error(`Coordenadas inválidas en unión #${idx + 1}.`);
    }
    return { id, x: j.x, y: j.y };
  });
}

export async function validateAndNormalizeProjectRecord(raw: unknown): Promise<StoredProjectRecord> {
  return validateAndNormalizeProjectRecordSync(raw);
}

export function validateAndNormalizeProjectRecordSync(raw: unknown): StoredProjectRecord {
  if (!raw || typeof raw !== 'object') throw new Error('Registro de proyecto inválido.');
  const obj = raw as Record<string, unknown>;

  if (typeof obj.checksum === 'string' && obj.checksum.length > 0 && obj.diagram && typeof obj.diagram === 'object') {
    const rawDigest = sha256HexSync(JSON.stringify(obj.diagram));
    if (obj.checksum !== rawDigest) {
      throw new Error(
        `Checksum de integridad no coincide en el proyecto "${String((obj.diagram as Record<string, unknown>).name ?? 'sin nombre')}". Posible archivo manipulado o corrupto.`,
      );
    }
  }

  const diagram = migrateDiagramPayload(obj.diagram ?? obj, { legacyName: true });
  if (obj.diagram && ((obj.id !== undefined && obj.id !== diagram.id) ||
      (obj.revision !== undefined && obj.revision !== diagram.revision))) {
    throw new Error('El registro de proyecto contradice la identidad o la revisión de su circuito.');
  }
  const computedChecksum = sha256HexSync(JSON.stringify(diagram));

  return {
    id: diagram.id,
    schemaVersion: diagram.schemaVersion,
    name: diagram.name,
    diagram,
    revision: diagram.revision,
    revisionId: obj.revisionId === undefined ? generateUuid() : assertSafeId(obj.revisionId, 'Identidad de revisión'),
    checksum: computedChecksum,
    updatedAt: diagram.updatedAt,
    createdAt: diagram.createdAt,
    lastSavedByTabId: typeof obj.lastSavedByTabId === 'string' && obj.lastSavedByTabId.length <= 128 ? obj.lastSavedByTabId : undefined,
  };
}

export function validateTrashRecordSync(raw: unknown, idx: number): TrashRecord {
  if (!raw || typeof raw !== 'object') throw new Error(`Elemento de papelera #${idx + 1} corrupto.`);
  const t = raw as Record<string, unknown>;
  const project = validateAndNormalizeProjectRecordSync(t.project);
  if (t.id !== undefined && t.id !== project.id) throw new Error('La papelera contiene un proyecto con otro identificador.');
  return {
    id: project.id,
    project,
    deletedAt: typeof t.deletedAt === 'string' ? t.deletedAt : new Date().toISOString(),
  };
}

export function validateSnapshotRecordSync(raw: unknown, idx: number): SnapshotRecord {
  if (!raw || typeof raw !== 'object') throw new Error(`Instantánea #${idx + 1} corrupta.`);
  const s = raw as Record<string, unknown>;
  const snapshotId = assertSafeId(s.snapshotId, `Instantánea #${idx + 1}`);
  if (typeof s.checksum === 'string' && s.checksum.length > 0 && s.diagram) {
    if (sha256HexSync(JSON.stringify(s.diagram)) !== s.checksum) {
      throw new Error(`Checksum de instantánea #${idx + 1} no coincide.`);
    }
  }
  const diagram = migrateDiagramPayload(s.diagram, { legacyName: true });
  if (s.projectId !== undefined && s.projectId !== diagram.id) throw new Error('La instantánea pertenece a otro circuito.');
  const checksum = sha256HexSync(JSON.stringify(diagram));
  return {
    snapshotId,
    projectId: diagram.id,
    label: typeof s.label === 'string' && s.label.trim() ? s.label.trim().slice(0, 120) : 'Instantánea',
    diagram,
    revision: typeof s.revision === 'number' && Number.isInteger(s.revision) && s.revision >= 1 ? s.revision : diagram.revision,
    checksum,
    createdAt: typeof s.createdAt === 'string' ? s.createdAt : diagram.updatedAt,
  };
}

export function validateDraftRecordSync(raw: unknown, idx: number): DraftRecord {
  if (!raw || typeof raw !== 'object') throw new Error(`Borrador #${idx + 1} corrupto.`);
  const d = raw as Record<string, unknown>;
  const diagram = migrateDiagramPayload(d.diagram, { legacyName: true });
  if (d.projectId !== undefined && d.projectId !== diagram.id) throw new Error('El borrador pertenece a otro circuito.');
  const tabId = typeof d.tabId === 'string' && SAFE_ID_REGEX.test(d.tabId) ? d.tabId : 'restored';
  const draftKey =
    typeof d.draftKey === 'string' && /^[a-zA-Z0-9_.:-]{1,256}$/.test(d.draftKey)
      ? d.draftKey
      : `${diagram.id}::${tabId}`;
  return {
    draftKey,
    projectId: diagram.id,
    tabId,
    writerId: d.writerId === undefined ? generateUuid() : assertSafeId(d.writerId, 'Escritor del borrador'),
    versionId: d.versionId === undefined ? generateUuid() : assertSafeId(d.versionId, 'Versión del borrador'),
    contentChecksum: sha256HexSync(JSON.stringify(diagram)),
    generation: typeof d.generation === 'number' && Number.isInteger(d.generation) && d.generation >= 1 ? d.generation : 1,
    diagram,
    baseRevision: typeof d.baseRevision === 'number' && Number.isInteger(d.baseRevision) && d.baseRevision >= 0 ? d.baseRevision : 0,
    baseRevisionId: d.baseRevisionId === undefined ? undefined : assertSafeId(d.baseRevisionId, 'Base del borrador'),
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
    reason:
      d.reason === 'conflict_preserved' || d.reason === 'migrated_v1' || d.reason === 'edit'
        ? d.reason
        : 'edit',
  };
}

function validateBackupPart(raw: unknown): BackupBundle['part'] {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object') throw new Error('Cabecera de copia por partes inválida.');
  const { setId, index, count } = raw as { setId: unknown; index: number; count: number };
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 2 || index < 1 || index > count) {
    throw new Error('Numeración de copia por partes inválida.');
  }
  return { setId: assertSafeId(setId, 'Conjunto de copia'), index, count };
}

// Backups preserve valid records even when their drawings exceed the interactive editor budget.
export async function validateBackupBundle(raw: unknown): Promise<BackupBundle> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('El archivo de copia de seguridad no tiene formato JSON válido.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'ohmnia-backup' || obj.encrypted !== false) {
    throw new Error('Cabecera de copia de seguridad no reconocida.');
  }
  const bundleVersion = obj.bundleVersion ?? 1;
  if (typeof bundleVersion !== 'number' || !Number.isInteger(bundleVersion) || bundleVersion < 1 || bundleVersion > 3) {
    throw new Error('Versión de copia de biblioteca no admitida.');
  }
  if (!Array.isArray(obj.projects)) {
    throw new Error('La copia de seguridad no contiene una lista válida de proyectos.');
  }

  const rawTrash = obj.trash === undefined ? [] : obj.trash;
  const rawSnapshots = obj.snapshots === undefined ? [] : obj.snapshots;
  const rawDrafts = obj.drafts === undefined ? [] : obj.drafts;
  const rawMetadata = obj.metadata === undefined ? [] : obj.metadata;

  if (!Array.isArray(rawTrash) || !Array.isArray(rawSnapshots) || !Array.isArray(rawDrafts) || !Array.isArray(rawMetadata)) {
    throw new Error('Las secciones trash/snapshots/drafts de la copia tienen formato inválido.');
  }

  const part = validateBackupPart(obj.part);
  // Verify global bundle checksum BEFORE normalizing records
  if (typeof obj.checksum === 'string' && obj.checksum.length > 0) {
    const canonicalBody = {
      projects: obj.projects, trash: rawTrash, snapshots: rawSnapshots,
      ...(obj.drafts === undefined ? {} : { drafts: rawDrafts }),
      ...(obj.metadata === undefined ? {} : { metadata: rawMetadata }),
      ...(part ? { part } : {}),
    };
    const bodyHash = sha256HexSync(JSON.stringify(canonicalBody));
    if (bodyHash !== obj.checksum) {
      throw new Error('El checksum global de la copia de seguridad no coincide; el archivo puede estar corrupto o truncado.');
    }
  }

  const projects = uniqueKeys(obj.projects.map(validateAndNormalizeProjectRecordSync), (p) => p.id);
  const trash = uniqueKeys(rawTrash.map(validateTrashRecordSync), (t) => t.id);
  const snapshots = uniqueKeys(rawSnapshots.map(validateSnapshotRecordSync), (s) => s.snapshotId);
  const drafts = uniqueKeys(rawDrafts.map(validateDraftRecordSync), (d) => d.draftKey);
  const metadata = uniqueKeys(rawMetadata.map((item): LibraryMetadata => {
    if (!item || typeof item !== 'object') throw new Error('Metadato de biblioteca inválido.');
    const key = assertSafeId(item.key, 'Metadato');
    if (!key.startsWith('library:')) throw new Error('La copia contiene un metadato reservado.');
    return { key, value: item.value };
  }), (m) => m.key);

  return {
    format: 'ohmnia-backup',
    bundleVersion,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    appVersion: typeof obj.appVersion === 'string' ? obj.appVersion : '1.0.0',
    encrypted: false,
    checksum: typeof obj.checksum === 'string' ? obj.checksum : '',
    projects,
    trash,
    snapshots,
    drafts,
    metadata,
    part,
  };
}
