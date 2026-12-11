import { generateUuid } from '../core/model/factory.ts';
import type { QuarantinedRecord } from './types.ts';
import {
  validateAndNormalizeProjectRecordSync, validateDraftRecordSync,
  validateSnapshotRecordSync, validateTrashRecordSync,
} from './validator.ts';

// The 1.4 family (development, RC and stable) uses this same namespace.
// Keep the historical suffix so prerelease projects reopen without a copy or migration.
export const DB_NAME = 'rheolyra_1_4_development';
export const DB_VERSION = 4;
export const STORE_PROJECTS = 'projects';
export const STORE_DRAFTS_LEGACY = 'drafts';
export const STORE_DRAFTS = 'drafts_v3';
export const STORE_TRASH = 'trash';
export const STORE_SNAPSHOTS = 'snapshots';
export const STORE_META = 'meta';
export const STORE_QUARANTINE = 'quarantine';

/**
 * Versioned IndexedDB migrations preserving existing student projects, drafts,
 * and recalculating canonical SHA-256 checksums after schema upgrades.
 */
export function runDatabaseUpgrade(
  db: IDBDatabase,
  tx: IDBTransaction,
  oldVersion: number,
  newVersion: number | null,
): void {
  const targetVersion = newVersion ?? DB_VERSION;

  if (oldVersion < 1) {
    const projStore = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
    projStore.createIndex('updatedAt', 'updatedAt', { unique: false });

    db.createObjectStore(STORE_DRAFTS_LEGACY, { keyPath: 'projectId' });

    const trashStore = db.createObjectStore(STORE_TRASH, { keyPath: 'id' });
    trashStore.createIndex('deletedAt', 'deletedAt', { unique: false });

    db.createObjectStore(STORE_META, { keyPath: 'key' });
  }

  if (oldVersion < 2 && targetVersion >= 2) {
    if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
      const snapStore = db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'snapshotId' });
      snapStore.createIndex('projectId', 'projectId', { unique: false });
    }
  }

  if (oldVersion < 3 && targetVersion >= 3) {
    if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
      const draftStore = db.createObjectStore(STORE_DRAFTS, { keyPath: 'draftKey' });
      draftStore.createIndex('projectId', 'projectId', { unique: false });
      draftStore.createIndex('tabId', 'tabId', { unique: false });
      draftStore.createIndex('updatedAt', 'updatedAt', { unique: false });
    }

  }

  if (oldVersion < 4 && targetVersion >= 4) {
    const quarantine = db.createObjectStore(STORE_QUARANTINE, { keyPath: 'id' });
    const upgrade = (name: string, transform: (raw: unknown) => object, destination?: string) => {
      const cursorRequest = tx.objectStore(name).openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        try {
          const result = transform(cursor.value);
          if (destination) {
            tx.objectStore(destination).add(result);
            cursor.delete();
          } else {
            cursor.update(result);
          }
        } catch (err) {
          const entry: QuarantinedRecord = {
            id: generateUuid(), store: name, key: cursor.primaryKey, raw: cursor.value,
            message: err instanceof Error ? err.message : 'Registro histórico inválido.',
          };
          quarantine.add(entry);
          cursor.delete();
        }
        cursor.continue();
      };
    };
    if (oldVersion >= 1) {
      upgrade(STORE_PROJECTS, (raw) => {
        if (oldVersion >= 3 || !raw || typeof raw !== 'object') return validateAndNormalizeProjectRecordSync(raw);
        const record = raw as { checksum?: string; revision?: number; diagram?: Record<string, unknown> };
        // Legacy releases stored the revision separately and sometimes kept obsolete checksums.
        return validateAndNormalizeProjectRecordSync({
          ...record,
          checksum: undefined,
          diagram: record.diagram && { ...record.diagram, revision: record.revision ?? record.diagram.revision },
        });
      });
      upgrade(STORE_TRASH, (raw) => validateTrashRecordSync(raw, 0));
      upgrade(STORE_SNAPSHOTS, (raw) => validateSnapshotRecordSync(raw, 0));
      upgrade(STORE_DRAFTS, (raw) => validateDraftRecordSync(raw, 0));
      if (oldVersion < 3) {
        upgrade(STORE_DRAFTS_LEGACY, (raw) => {
          if (!raw || typeof raw !== 'object') throw new Error('Borrador histórico inválido.');
          const record = raw as { tabId?: string };
          return validateDraftRecordSync({ ...record, tabId: record.tabId || 'legacy', reason: 'migrated_v1' }, 0);
        }, STORE_DRAFTS);
      }
    }
  }

  const metaStore = tx.objectStore(STORE_META);
  metaStore.put({
    key: 'schemaVersion',
    value: targetVersion,
    migratedAt: new Date().toISOString(),
  });
}
