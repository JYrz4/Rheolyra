import type { CircuitDiagram } from '../core/model/types.ts';

export type SaveStatus =
  | 'clean'
  | 'draft_pending'
  | 'draft_protected'
  | 'saving'
  | 'saved'
  | 'conflict'
  | 'error';

export interface StoredProjectRecord {
  id: string;
  schemaVersion: number;
  name: string;
  diagram: CircuitDiagram;
  revision: number;
  revisionId: string;
  checksum: string;
  updatedAt: string;
  createdAt: string;
  lastSavedByTabId?: string;
}

export interface DraftIdentity {
  draftKey: string;
  projectId: string;
  tabId: string;
  writerId: string;
  generation: number;
  versionId: string;
  contentChecksum: string;
}

export interface DraftRecord extends DraftIdentity {
  diagram: CircuitDiagram;
  baseRevision: number;
  baseRevisionId?: string;
  updatedAt: string;
  reason?: 'edit' | 'conflict_preserved' | 'migrated_v1';
}

export interface LegacyDraftRecord {
  projectId: string;
  diagram: CircuitDiagram;
  baseRevision: number;
  updatedAt: string;
  tabId?: string;
}

export interface TrashRecord {
  id: string;
  project: StoredProjectRecord;
  deletedAt: string;
}

export interface SnapshotRecord {
  snapshotId: string;
  projectId: string;
  label: string;
  diagram: CircuitDiagram;
  revision: number;
  checksum: string;
  createdAt: string;
}

export interface BackupBundle {
  format: 'ohmnia-backup';
  bundleVersion: number;
  exportedAt: string;
  appVersion: string;
  encrypted: false;
  checksum: string;
  projects: StoredProjectRecord[];
  trash: TrashRecord[];
  snapshots: SnapshotRecord[];
  drafts?: DraftRecord[];
  metadata?: LibraryMetadata[];
  part?: { setId: string; index: number; count: number };
}

export interface LibraryMetadata {
  key: string;
  value: unknown;
}

export interface QuarantinedRecord {
  id: string;
  store: string;
  key: IDBValidKey;
  raw: unknown;
  message: string;
}

export interface EncryptedBackupEnvelope {
  format: 'ohmnia-backup';
  bundleVersion: number;
  exportedAt: string;
  appVersion: string;
  encrypted: true;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  aadVersion?: 1;
  cipher: 'AES-GCM-256';
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
  note: string;
}

export type PortableBackupPayload = BackupBundle | EncryptedBackupEnvelope;

export type RestoreCollisionStrategy = 'keep_both' | 'skip' | 'reject';

export interface RestoreSummary {
  restoredProjects: number;
  renamedCollisions: number;
  skippedCollisions: number;
  restoredTrash: number;
  restoredSnapshots: number;
  restoredDrafts: number;
  restoredMetadata: number;
}

export interface ConflictInfo {
  projectId: string;
  localRevision: number;
  remoteRevision: number;
  remoteRecord: StoredProjectRecord | null;
  preservedDraftKey?: string;
  message: string;
}
