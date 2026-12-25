import { wireModal } from './HelpGuide.ts';
import { MAX_ENCRYPTED_FILE_BYTES } from '../../persistence/validator.ts';
import type { PortableBackupPayload, QuarantinedRecord } from '../../persistence/types.ts';
import { triggerDownload } from '../../export/svgPngExport.ts';
import { evaluatePassphraseStrength } from '../../persistence/crypto.ts';
import type { RestoreCollisionStrategy, RestoreSummary } from '../../persistence/types.ts';

export function openBackupModal(
  root: HTMLElement,
  callbacks: {
    onExportBackup: (passphrase: string) => Promise<void>;
    onExportParts: (passphrase: string) => Promise<PortableBackupPayload[]>;
    onReadQuarantine: () => Promise<QuarantinedRecord[]>;
    onImportBackup: (
      jsonText: string,
      passphrase: string,
      mode: 'merge' | 'replace',
      collisionStrategy: RestoreCollisionStrategy,
      confirmDestructive: boolean,
    ) => Promise<RestoreSummary>;
  },
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Copias de seguridad y recuperación">
      <div class="modal-header">
        <strong>Copias de seguridad portátiles e IndexedDB</strong>
        <button class="btn" data-close-modal>Cerrar</button>
      </div>
      <div class="modal-body" tabindex="0" role="region" aria-label="Opciones de copia de seguridad">
        <div class="why-box" style="margin-bottom:12px">
          <strong>Límites de IndexedDB y alcance del cifrado:</strong>
          IndexedDB almacena tus circuitos localmente por navegador y origen (sin nube). Si borras los datos del sitio o cambias de equipo/puerto, esos datos locales no estarán disponibles. El cifrado opcional protege <strong>únicamente</strong> el archivo <code>.json</code> exportado; la base IndexedDB local no está cifrada por Rheolyra.
        </div>

        <p>La biblioteca de 1.4 está separada de 1.3.1. Para actualizar desde 1.3.1, importa una copia con «Combinar» y conserva intacto el archivo original. Las versiones compatibles de la familia 1.4 comparten su biblioteca en este origen. Para volver a 1.3.1, abre su biblioteca anterior o restaura la copia creada antes de actualizar.</p>
        <h4>1. Exportar copia de seguridad completa</h4>
        <p style="font-size:12px;color:var(--text-secondary)">
          Exporta JSON portable (proyectos, papelera, instantáneas y borradores) o cífralo opcionalmente con <strong>AES-GCM-256 + PBKDF2-SHA256 (600 000 iteraciones)</strong>. La contraseña nunca se almacena junto al contenido cifrado.
        </p>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px">
          <input type="password" class="input-ctrl" id="bk-export-pass" aria-label="Contraseña opcional de la copia" placeholder="Contraseña opcional (mín. 10 car., 2 tipos)..." style="max-width:310px"/>
          <button class="btn btn-primary" id="bk-export-btn">Descargar copia (.json)</button>
          <button class="btn" id="bk-parts-btn">Preparar copia por partes</button>
          <button class="btn" id="bk-quarantine-btn">Exportar cuarentena</button>
        </div>
        <div id="bk-parts" aria-live="polite"></div>
        <div id="bk-pass-strength" style="font-size:11.5px;margin-bottom:14px;color:var(--text-muted)">Sin contraseña: copia JSON estándar portable.</div>

        <h4>2. Importar circuito o restaurar biblioteca</h4>
        <p style="font-size:12px;color:var(--text-secondary)">
          Toda copia se valida íntegramente (límites, esquema y checksum SHA-256) antes de modificar IndexedDB. Los proyectos existentes no se sobrescriben silenciosamente.
        </p>
        <div style="display:flex;flex-direction:column;gap:8px">
          <input type="file" id="bk-import-file" aria-label="Archivo de copia o circuito (.json)" accept=".json,application/json"/>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input type="password" class="input-ctrl" id="bk-import-pass" aria-label="Contraseña de la copia cifrada" placeholder="Contraseña (solo si la copia está cifrada)" style="max-width:250px"/>
            <select class="input-ctrl" id="bk-import-mode" aria-label="Modo de restauración" style="width:auto">
              <option value="merge">Combinar sin sobrescribir</option>
              <option value="replace">Reemplazar biblioteca completa (destructivo)</option>
            </select>
            <select class="input-ctrl" id="bk-collision-strategy" aria-label="Qué hacer si hay colisión" style="width:auto">
              <option value="keep_both">Si hay colisión: conservar ambos</option>
              <option value="skip">Si hay colisión: omitir importado</option>
              <option value="reject">Si hay colisión: cancelar</option>
            </select>
          </div>

          <div id="bk-destructive-box" style="display:none;padding:8px 10px;border:1px solid var(--accent-red);border-radius:6px;background:rgba(248,113,113,0.1)">
            <div style="font-size:12px;margin-bottom:6px">
              <strong>Advertencia destructiva:</strong> Se reemplazarán proyectos, instantáneas, papelera y metadatos de biblioteca. Se conservarán los borradores locales.
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button class="btn" id="bk-pre-backup-btn" type="button">Descargar copia de seguridad previa</button>
              <label style="font-size:12px;display:flex;align-items:center;gap:5px">
                <input type="checkbox" id="bk-confirm-replace"/>
                Confirmo reemplazar la biblioteca actual
              </label>
            </div>
          </div>

          <div style="display:flex;gap:8px;align-items:center">
            <button class="btn btn-mint" id="bk-import-btn">Validar y restaurar</button>
          </div>
          <div id="bk-msg" style="font-size:12px;margin-top:4px"></div>
        </div>
      </div>
    </div>
  `;

  root.appendChild(backdrop);
  wireModal(backdrop, () => backdrop.remove());

  const msgEl = backdrop.querySelector('#bk-msg') as HTMLElement;
  const passInput = backdrop.querySelector('#bk-export-pass') as HTMLInputElement;
  const strengthEl = backdrop.querySelector('#bk-pass-strength') as HTMLElement;
  const modeSelect = backdrop.querySelector('#bk-import-mode') as HTMLSelectElement;
  const collisionSelect = backdrop.querySelector('#bk-collision-strategy') as HTMLSelectElement;
  const destructiveBox = backdrop.querySelector('#bk-destructive-box') as HTMLElement;
  const confirmReplaceChk = backdrop.querySelector('#bk-confirm-replace') as HTMLInputElement;

  const setMsg = (text: string, colorVar: string) => {
    msgEl.textContent = text;
    msgEl.style.color = colorVar;
  };

  passInput.addEventListener('input', () => {
    const val = passInput.value;
    if (!val) {
      strengthEl.textContent = 'Sin contraseña: copia JSON estándar portable.';
      strengthEl.style.color = 'var(--text-muted)';
      return;
    }
    const st = evaluatePassphraseStrength(val);
    strengthEl.textContent = st.message;
    strengthEl.style.color = st.ok ? 'var(--accent-mint)' : 'var(--accent-amber)';
  });

  modeSelect.addEventListener('change', () => {
    const isReplace = modeSelect.value === 'replace';
    destructiveBox.style.display = isReplace ? 'block' : 'none';
    collisionSelect.style.display = isReplace ? 'none' : 'inline-block';
    if (!isReplace) confirmReplaceChk.checked = false;
  });

  backdrop.querySelector('#bk-pre-backup-btn')?.addEventListener('click', async () => {
    try {
      await callbacks.onExportBackup('');
      setMsg('Copia previa descargada correctamente.', 'var(--accent-mint)');
    } catch (err) {
      setMsg((err as Error).message, 'var(--accent-red)');
    }
  });

  backdrop.querySelector('#bk-export-btn')?.addEventListener('click', async () => {
    try {
      await callbacks.onExportBackup(passInput.value);
      setMsg('Copia de seguridad exportada correctamente.', 'var(--accent-mint)');
    } catch (err) {
      setMsg((err as Error).message, 'var(--accent-red)');
    }
  });

  backdrop.querySelector('#bk-parts-btn')?.addEventListener('click', async () => {
    const host = backdrop.querySelector('#bk-parts')!;
    host.replaceChildren();
    try {
      const parts = await callbacks.onExportParts(passInput.value);
      parts.forEach((part, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn';
        button.textContent = `Descargar parte ${index + 1} de ${parts.length}`;
        button.addEventListener('click', () => triggerDownload(
          new Blob([JSON.stringify(part)], { type: 'application/json' }), `rheolyra-parte-${index + 1}.json`,
        ));
        host.append(button);
      });
      setMsg('Importa las partes en orden con Combinar. Si hay una colisión, usa una biblioteca vacía en otro perfil.', 'var(--accent-mint)');
    } catch (err) {
      setMsg((err as Error).message, 'var(--accent-red)');
    }
  });

  backdrop.querySelector('#bk-quarantine-btn')?.addEventListener('click', async () => {
    try {
      const records = await callbacks.onReadQuarantine();
      if (!records.length) {
        setMsg('No hay registros históricos en cuarentena.', 'var(--text-secondary)');
        return;
      }
      triggerDownload(new Blob([JSON.stringify(records)], { type: 'application/json' }), 'rheolyra-cuarentena.json');
      setMsg('Cuarentena exportada para revisión manual.', 'var(--accent-mint)');
    } catch (err) {
      setMsg((err as Error).message, 'var(--accent-red)');
    }
  });

  const importButton = backdrop.querySelector<HTMLButtonElement>('#bk-import-btn');
  importButton?.addEventListener('click', async () => {
    if (!importButton || importButton.disabled) return;
    const fileInput = backdrop.querySelector('#bk-import-file') as HTMLInputElement;
    const file = fileInput.files?.[0];
    if (!file) {
      setMsg('Selecciona un archivo .json primero.', 'var(--accent-amber)');
      return;
    }
    const mode = modeSelect.value as 'merge' | 'replace';
    if (mode === 'replace' && !confirmReplaceChk.checked) {
      setMsg('Marca la casilla de confirmación antes de ejecutar una restauración destructiva.', 'var(--accent-red)');
      return;
    }
    const password = backdrop.querySelector('#bk-import-pass') as HTMLInputElement;
    const pass = password.value;
    const confirmed = confirmReplaceChk.checked;
    const strategy = collisionSelect.value as RestoreCollisionStrategy;
    importButton.disabled = true;
    password.value = '';
    try {
      if (file.size > MAX_ENCRYPTED_FILE_BYTES) throw new Error('El archivo supera el límite máximo permitido.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const summary = await callbacks.onImportBackup(text, pass, mode, strategy, confirmed);
      setMsg(
        `Restauración completada: ${summary.restoredProjects} proyecto(s) (${summary.renamedCollisions} renombrado(s) por colisión, ${summary.skippedCollisions} omitido(s)), ${summary.restoredTrash} en papelera, ${summary.restoredDrafts} borrador(es).`,
        'var(--accent-mint)',
      );
    } catch (err) {
      setMsg(`Error de validación: ${(err as Error).message}`, 'var(--accent-red)');
    } finally {
      importButton.disabled = false;
    }
  });
}

export function openReportModal(root: HTMLElement, reportHtml: string): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop report-preview';
  backdrop.innerHTML = `
    <div class="modal-card" style="max-width:960px" role="dialog" aria-modal="true" aria-label="Informe académico imprimible">
      <div class="modal-header no-print">
        <strong>Informe académico imprimible / PDF</strong>
        <div style="display:flex;gap:6px">
          <button class="btn btn-primary" id="rep-print-btn">Imprimir / Guardar PDF</button>
          <button class="btn" data-close-modal>Cerrar</button>
        </div>
      </div>
      <div class="modal-body printable-report-root" tabindex="0" role="region" aria-label="Vista previa del informe imprimible">
        ${reportHtml}
      </div>
    </div>
  `;
  root.appendChild(backdrop);
  wireModal(backdrop, () => backdrop.remove());
  backdrop.querySelector('#rep-print-btn')?.addEventListener('click', () => window.print());
}
