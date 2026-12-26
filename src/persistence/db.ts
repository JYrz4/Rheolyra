import { DB_NAME, DB_VERSION, runDatabaseUpgrade } from './migrations.ts';

export class StorageQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

export function classifyStorageError(err: unknown, fallback = 'Error al acceder al almacenamiento local IndexedDB.'): Error {
  if (err instanceof StorageQuotaError) return err;
  const domErr = err as { name?: string; message?: string } | undefined;
  const msg = domErr?.message ?? '';
  if (domErr?.name === 'QuotaExceededError' || /quota/i.test(msg)) {
    return new StorageQuotaError(
      'Cuota de almacenamiento del navegador excedida. Exporta una copia de seguridad y vacía la papelera de proyectos que no necesites.',
    );
  }
  if (err instanceof Error) return err;
  return new Error(fallback);
}

export function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(classifyStorageError(req.error, 'Error en petición IndexedDB.'));
  });
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Error en transacción IndexedDB.'));
    tx.onabort = () => reject(classifyStorageError(tx.error, 'Transacción IndexedDB abortada.'));
  });
}

export interface DbOpenOptions {
  dbName?: string;
  version?: number;
  factory?: IDBFactory;
}

export function openOhmniaDatabase(options: DbOpenOptions = {}): Promise<IDBDatabase> {
  const factory = options.factory ?? globalThis.indexedDB;
  if (!factory) {
    return Promise.reject(new Error('IndexedDB no está disponible en este navegador o entorno.'));
  }

  const name = options.dbName ?? DB_NAME;
  const version = options.version ?? DB_VERSION;

  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, version);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const tx = req.transaction!;
      runDatabaseUpgrade(db, tx, ev.oldVersion, ev.newVersion);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.addEventListener('versionchange', () => db.close());
      resolve(db);
    };
    req.onerror = () => reject(classifyStorageError(req.error, 'No se pudo abrir la base de datos IndexedDB.'));
    req.onblocked = () =>
      reject(new Error('La actualización de la base de datos está bloqueada por otra pestaña abierta.'));
  });
}
