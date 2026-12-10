import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createComponent, createEmptyDiagram, createWire } from '../../src/core/model/factory.ts';
import { sanitizeCsvCell } from '../../src/export/csvExport.ts';
import { decryptBackupEnvelope, evaluatePassphraseStrength } from '../../src/persistence/crypto.ts';
import { classifyStorageError, openOhmniaDatabase, StorageQuotaError, transactionDone } from '../../src/persistence/db.ts';
import { STORE_DRAFTS_LEGACY, STORE_PROJECTS } from '../../src/persistence/migrations.ts';
import { OhmniaRepository, RevisionConflictError } from '../../src/persistence/repository.ts';
import { sha256HexSync } from '../../src/persistence/sha256.ts';
import { MAX_BACKUP_JSON_BYTES, validateBackupBundle } from '../../src/persistence/validator.ts';

function makeCircuit(name: string, rVal = 220) {
  const d = createEmptyDiagram(name);
  const v = createComponent('voltage_source', 100, 180, [], { designator: 'V1', value: 12, rotation: 90 });
  const r = createComponent('resistor', 240, 180, [v], { designator: 'R1', value: rVal, rotation: 90 });
  const g = createComponent('ground', 100, 240, [v, r]);
  d.components = [v, r, g];
  d.wires = [
    createWire([{ x: 100, y: 140 }, { x: 240, y: 140 }]),
    createWire([{ x: 100, y: 220 }, { x: 240, y: 220 }]),
  ];
  return d;
}

describe('Ohmnia v1.1 Concurrency, Drafts, Migrations, Crypto & Security', () => {
  it('sha256HexSync matches Web Crypto SHA-256 byte-for-byte including Unicode Ω and µ', async () => {
    const samples = ['', 'ohmnia', 'R1 = 4,7 kΩ · I = 54,55 mA · µA · áéíóúñ'];
    for (const s of samples) {
      const syncHex = sha256HexSync(s);
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
      const webHex = Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      expect(syncHex).toBe(webHex);
    }
  });

  it('handles TRUE simultaneous saves via Promise.allSettled with zero TOCTOU race and preserves rejected draft', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_v11_concurrent_save';
    const tab1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-alpha' });
    const tab2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-beta' });
    const tab3 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-gamma' });
    await Promise.all([tab1.init(), tab2.init(), tab3.init()]);

    const base = makeCircuit('Concurrent Base', 100);
    const rev1 = await tab1.saveProject(base);
    expect(rev1.revision).toBe(1);

    // Prepare 3 divergent edits all claiming expectedRevision = 1 and launch simultaneously!
    const d1 = structuredClone(rev1.diagram);
    d1.components[1]!.value = 111;
    const d2 = structuredClone(rev1.diagram);
    d2.components[1]!.value = 222;
    const d3 = structuredClone(rev1.diagram);
    d3.components[1]!.value = 333;

    const settled = await Promise.allSettled([
      tab1.saveProject(d1, { expectedRevision: 1, expectedRevisionId: rev1.revisionId, committedGeneration: 2 }),
      tab2.saveProject(d2, { expectedRevision: 1, expectedRevisionId: rev1.revisionId, committedGeneration: 3 }),
      tab3.saveProject(d3, { expectedRevision: 1, expectedRevisionId: rev1.revisionId, committedGeneration: 4 }),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(RevisionConflictError);
    }

    // Stored record must be rev 2 of the single winner, never overwritten silently
    const stored = await tab1.getProject(base.id);
    expect(stored!.revision).toBe(2);

    // The 2 rejected tabs must have their conflict drafts preserved in drafts_v3!
    const drafts = await tab1.listDrafts(base.id);
    expect(drafts).toHaveLength(2);
    expect(drafts.every((d) => d.reason === 'conflict_preserved')).toBe(true);

    tab1.close();
    tab2.close();
    tab3.close();
  });

  it('isolates drafts by (projectId, tabId) and generation so saving older generation never deletes newer edit or foreign draft', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_v11_draft_isolation';
    const tab1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-1' });
    const tab2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-2' });
    await Promise.all([tab1.init(), tab2.init()]);

    const base = makeCircuit('MultiDraft', 100);
    const rev1 = await tab1.saveProject(base);

    // Tab 2 creates an uncommitted draft
    const foreignEdit = structuredClone(rev1.diagram);
    foreignEdit.components[1]!.value = 999;
    await tab2.saveDraft(foreignEdit, 1, 1);

    // Tab 1 writes gen 1, then starts saving gen 1 while gen 2 is also drafted
    const gen1 = structuredClone(rev1.diagram);
    gen1.components[1]!.value = 200;
    const gen2 = structuredClone(rev1.diagram);
    gen2.components[1]!.value = 300;

    await tab1.saveDraft(gen1, 1, 1);
    await tab1.saveDraft(gen2, 1, 2);

    // Attempting to save an older generation (gen 1) must NOT delete gen 2's draft or tab-2's draft!
    const rev2 = await tab1.saveProject(gen1, { expectedRevision: 1, expectedRevisionId: rev1.revisionId, committedGeneration: 1 });

    const tab1Draft = await tab1.getDraft(base.id, 'tab-1');
    const tab2Draft = await tab2.getDraft(base.id, 'tab-2');
    expect(tab1Draft).toBeDefined();
    expect(tab1Draft!.generation).toBe(2);
    expect(tab1Draft!.diagram.components[1]!.value).toBe(300);
    expect(tab2Draft).toBeDefined();
    expect(tab2Draft!.diagram.components[1]!.value).toBe(999);

    // Confirming gen 2 deletes tab-1's draft while still preserving tab-2's draft!
    await tab1.saveProject(gen2, { expectedRevision: 2, expectedRevisionId: rev2.revisionId, committedGeneration: 2 });
    expect(await tab1.getDraft(base.id, 'tab-1')).toBeUndefined();
    expect(await tab2.getDraft(base.id, 'tab-2')).toBeDefined();

    tab1.close();
    tab2.close();
  });

  it('handles concurrent moveToTrash + saveProject via Promise.allSettled safely', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_v11_trash_race';
    const tab1 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-1' });
    const tab2 = new OhmniaRepository({ factory: idb, dbName, tabId: 'tab-2' });
    await Promise.all([tab1.init(), tab2.init()]);

    const proj = makeCircuit('TrashRace', 500);
    const saved = await tab1.saveProject(proj);

    const edited = structuredClone(proj);
    edited.components[1]!.value = 750;

    const [saveRes, trashRes] = await Promise.allSettled([
      tab1.saveProject(edited, { expectedRevision: 1, expectedRevisionId: saved.revisionId, committedGeneration: 2 }),
      tab2.moveToTrash(proj.id, saved),
    ]);

    // Either save won (trash got RevisionConflictError) OR trash won (save preserved draft and got RevisionConflictError)
    const active = await tab1.getProject(proj.id);
    const trash = await tab1.listTrash();
    if (saveRes.status === 'fulfilled') {
      expect(trashRes.status).toBe('rejected');
      expect(active?.diagram.components[1]!.value).toBe(750);
      expect(trash).toHaveLength(0);
    } else {
      expect(trashRes.status).toBe('fulfilled');
      expect(active).toBeUndefined();
      expect(trash).toHaveLength(1);
      expect(await tab1.getDraft(proj.id, 'tab-1')).toBeDefined();
    }

    tab1.close();
    tab2.close();
  });

  it('migrates v1/v2 database including legacy drafts and recalculates coherent SHA-256 checksums', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_v11_full_migration';

    // Simulate v1.0 database at version 2 with both a stored project and an uncommitted legacy draft
    const dbV2 = await openOhmniaDatabase({ factory: idb, dbName, version: 2 });
    const p1 = makeCircuit('V10 Project', 330);
    p1.schemaVersion = 2;
    const d1 = makeCircuit('V10 Unsaved Draft', 440);
    const tx = dbV2.transaction([STORE_PROJECTS, STORE_DRAFTS_LEGACY], 'readwrite');
    tx.objectStore(STORE_PROJECTS).put({
      id: p1.id,
      schemaVersion: 2,
      name: p1.name,
      diagram: p1,
      revision: 1,
      checksum: 'stale-or-old-checksum',
      updatedAt: p1.updatedAt,
      createdAt: p1.createdAt,
    });
    tx.objectStore(STORE_DRAFTS_LEGACY).put({
      projectId: d1.id,
      diagram: d1,
      baseRevision: 0,
      updatedAt: new Date().toISOString(),
      tabId: 'old-tab',
    });
    await transactionDone(tx);
    dbV2.close();

    // Open with v1.1 repository (DB_VERSION = 3)
    const repoV3 = new OhmniaRepository({ factory: idb, dbName });
    await repoV3.init();

    const migratedProj = await repoV3.getProject(p1.id);
    expect(migratedProj).toBeDefined();
    expect(migratedProj!.checksum).toBe(sha256HexSync(JSON.stringify(migratedProj!.diagram)));

    const migratedDrafts = await repoV3.listDrafts();
    expect(migratedDrafts).toHaveLength(1);
    expect(migratedDrafts[0]!.projectId).toBe(d1.id);
    expect(migratedDrafts[0]!.reason).toBe('migrated_v1');
    expect(migratedDrafts[0]!.draftKey).toBe(`${d1.id}::old-tab`);

    repoV3.close();
  });

  it('handles backup export consistency, collision strategies, and refuses unconfirmed destructive replace', async () => {
    const idb = new IDBFactory();
    const dbName = 'ohmnia_v11_backup_collisions';
    const repo = new OhmniaRepository({ factory: idb, dbName });
    await repo.init();

    const orig = makeCircuit('Original Lab', 100);
    const original = await repo.saveProject(orig);

    const backupObj = await repo.exportBackup();
    const backupJson = JSON.stringify(backupObj);

    // Modify local project so it diverges from backup
    const modified = structuredClone(orig);
    modified.components[1]!.value = 999;
    await repo.saveProject(modified, { expectedRevision: 1, expectedRevisionId: original.revisionId });

    // 1. Destructive replace MUST fail without confirmDestructive: true
    await expect(repo.restoreBackup(backupJson, { mode: 'replace' })).rejects.toThrow(/confirmación explícita/i);

    // 2. Merge with collisionStrategy: 'reject' aborts without changing local
    await expect(
      repo.restoreBackup(backupJson, { mode: 'merge', collisionStrategy: 'reject' }),
    ).rejects.toThrow(/Colisión/i);
    expect((await repo.getProject(orig.id))!.diagram.components[1]!.value).toBe(999);

    // 3. Merge with collisionStrategy: 'keep_both' preserves existing AND imports copy under new UUID
    const summary = await repo.restoreBackup(backupJson, { mode: 'merge', collisionStrategy: 'keep_both' });
    expect(summary.renamedCollisions).toBe(1);
    const all = await repo.listProjects();
    expect(all).toHaveLength(2);
    expect(all.some((p) => p.id === orig.id && p.diagram.components[1]!.value === 999)).toBe(true);
    expect(all.some((p) => p.id !== orig.id && p.name.includes('(Importado)') && p.diagram.components[1]!.value === 100)).toBe(true);

    repo.close();
  });

  it('enforces hardened PBKDF2/AES-GCM crypto, iteration bounds, backward compatibility, and tamper rejection', async () => {
    const idb = new IDBFactory();
    const repo = new OhmniaRepository({ factory: idb, dbName: 'ohmnia_v11_crypto' });
    await repo.init();
    await repo.saveProject(makeCircuit('Crypto Circuit', 1000));

    // Weak passphrase rejected
    expect(evaluatePassphraseStrength('12345').ok).toBe(false);
    expect(evaluatePassphraseStrength('abcdefghij').ok).toBe(false); // 10 chars, only 1 class
    await expect(repo.exportBackup({ passphrase: 'weak' })).rejects.toThrow();

    // Strong passphrase succeeds with 600,000 iterations
    const strongPass = 'OhmniaLab#2026!';
    const enc = await repo.exportBackup({ passphrase: strongPass });
    expect(enc.encrypted).toBe(true);
    if (enc.encrypted) {
      expect(enc.iterations).toBe(600_000);

      // Tampering ciphertext / IV / iteration downgrade / iteration bomb must fail
      const flippedChar = enc.ciphertextBase64[0] === 'A' ? 'B' : 'A';
      const tamperedCipher = { ...enc, ciphertextBase64: flippedChar + enc.ciphertextBase64.slice(1) };
      await expect(decryptBackupEnvelope(tamperedCipher, strongPass)).rejects.toThrow();

      const downgrade = { ...enc, iterations: 1000 };
      await expect(decryptBackupEnvelope(downgrade, strongPass)).rejects.toThrow(/fuera de rango/i);

      const dosBomb = { ...enc, iterations: 50_000_000 };
      await expect(decryptBackupEnvelope(dosBomb, strongPass)).rejects.toThrow(/fuera de rango/i);

      // Simulate v1.0 legacy 210,000-iteration encrypted backup -> still accepted for backward compatibility
      const plainBundle = (await repo.exportBackup()) as any;
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode('v1pass'), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 210_000, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt'],
      );
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(plainBundle)));
      const legacyEnv = {
        format: 'ohmnia-backup' as const,
        bundleVersion: 1,
        exportedAt: new Date().toISOString(),
        appVersion: '1.0.0',
        encrypted: true as const,
        kdf: 'PBKDF2-SHA256' as const,
        iterations: 210_000,
        cipher: 'AES-GCM-256' as const,
        saltBase64: btoa(String.fromCharCode(...salt)),
        ivBase64: btoa(String.fromCharCode(...iv)),
        ciphertextBase64: btoa(String.fromCharCode(...new Uint8Array(cipherBuf))),
        note: 'legacy v1.0',
      };
      const decryptedLegacy = await decryptBackupEnvelope(legacyEnv, 'v1pass');
      expect(decryptedLegacy.projects).toHaveLength(1);
    }

    repo.close();
  });

  it('classifies QuotaExceededError, rejects oversized backups, unsafe IDs, and leading-space CSV formula payloads', async () => {
    const quotaErr = classifyStorageError({ name: 'QuotaExceededError', message: 'Quota exceeded' });
    expect(quotaErr).toBeInstanceOf(StorageQuotaError);

    const idb = new IDBFactory();
    const repo = new OhmniaRepository({ factory: idb, dbName: 'ohmnia_v11_limits' });
    await repo.init();
    const huge = ' '.repeat(MAX_BACKUP_JSON_BYTES + 10);
    await expect(repo.restoreBackup(huge)).rejects.toThrow(/límite máximo/i);
    repo.close();

    // Unsafe attribute-injection ID rejected by validator
    await expect(
      validateBackupBundle({
        format: 'ohmnia-backup',
        encrypted: false,
        projects: [
          {
            id: 'bad" onclick="alert(1)',
            name: 'XSS',
            components: [],
            wires: [],
            junctions: [],
          },
        ],
      }),
    ).rejects.toThrow(/identificador inválido/i);

    // CSV formula injection with leading whitespace or pipe neutralized
    expect(sanitizeCsvCell('  =CMD()')).toBe('"\'  =CMD()"');
    expect(sanitizeCsvCell('|calc')).toBe('"\'|calc"');
    expect(sanitizeCsvCell('-12,34')).toBe('"-12,34"');
  });
});
