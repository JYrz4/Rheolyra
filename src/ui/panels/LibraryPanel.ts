import { PRODUCT_NAME } from '../../branding.ts';
import { isAc } from '../../core/model/ac.ts';
import type { CircuitDiagram } from '../../core/model/types.ts';
import type { DraftRecord, SnapshotRecord, StoredProjectRecord, TrashRecord } from '../../persistence/types.ts';
import { buildCuratedExamples } from '../../tools/academicContent.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface LibraryState {
  tab: 'saved' | 'examples' | 'trash' | 'snapshots' | 'drafts';
  searchQuery: string;
  difficultyFilter: 'all' | 'basico' | 'intermedio' | 'avanzado';
}

export function renderLibraryPanel(
  container: HTMLElement,
  projects: StoredProjectRecord[],
  trash: TrashRecord[],
  snapshots: SnapshotRecord[],
  drafts: DraftRecord[],
  state: LibraryState,
  callbacks: {
    onStateChange: (next: LibraryState) => void;
    onOpenDiagram: (diagram: CircuitDiagram, asMode?: 'lab' | 'exam') => void;
    onOpenSnapshot: (snapshot: SnapshotRecord) => void;
    onOpenDraft: (draft: DraftRecord) => void;
    onTrashProject: (id: string) => void;
    onRestoreTrash: (id: string) => void;
    onDeleteTrashPermanent: (id: string) => void;
    onOpenBackupModal: () => void;
  },
): void {
  const curated = buildCuratedExamples();
  const q = state.searchQuery.trim().toLowerCase();

  const filterMatch = (name: string, desc = '', tags: string[] = [], diff?: string): boolean => {
    if (state.difficultyFilter !== 'all' && diff && diff !== state.difficultyFilter) return false;
    if (!q) return true;
    return (
      name.toLowerCase().includes(q) ||
      desc.toLowerCase().includes(q) ||
      tags.some((t) => t.toLowerCase().includes(q))
    );
  };

  let bodyHtml = '';
  if (state.tab === 'saved') {
    const filtered = projects.filter((p) =>
      filterMatch(p.name, p.diagram.description ?? '', p.diagram.tags ?? [], p.diagram.difficulty),
    );
    bodyHtml =
      filtered.length === 0
        ? `
          <div class="card">
            <h3>Tu biblioteca personal está vacía</h3>
            <p style="color:var(--text-secondary)">
              ${PRODUCT_NAME} comienza siempre limpio sin proyectos ficticios. Dibuja un circuito en el laboratorio y pulsa <strong>Guardar (Ctrl+S)</strong> para conservarlo aquí, o explora la pestaña <strong>Ejemplos opcionales</strong>.
            </p>
          </div>
        `
        : `<div class="cards-grid">${filtered
            .map(
              (p) => `
            <div class="card">
              <h3>${esc(p.name)}</h3>
              <p style="font-size:12px;color:var(--text-secondary)">
                ${p.diagram.components.length} componentes · rev ${p.revision} · ${new Date(p.updatedAt).toLocaleString('es-ES')}
              </p>
              <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
                <button class="btn btn-primary" data-open-proj="${esc(p.id)}">Abrir en laboratorio</button>
                ${isAc(p.diagram) ? '' : `<button class="btn" data-open-proj-exam="${esc(p.id)}">Modo examen</button>`}
                <button class="btn btn-danger" data-trash-proj="${esc(p.id)}">Mover a papelera</button>
              </div>
            </div>
          `,
            )
            .join('')}</div>`;
  } else if (state.tab === 'examples') {
    const filtered = curated.filter((ex) =>
      filterMatch(ex.name, ex.description ?? '', ex.tags ?? [], ex.difficulty),
    );
    bodyHtml = `<div class="cards-grid">${filtered
      .map(
        (ex) => `
      <div class="card">
        <div style="margin-bottom:4px">
          <span class="badge">${esc(ex.difficulty ?? 'general')}</span>
          ${(ex.tags ?? []).map((t) => `<span class="badge">#${esc(t)}</span>`).join('')}
        </div>
        <h3>${esc(ex.name)}</h3>
        <p style="font-size:12px;color:var(--text-secondary)">${esc(ex.description ?? '')}</p>
        <div style="display:flex;gap:6px;margin-top:8px">
          <button class="btn btn-primary" data-load-ex="${ex.id}">Cargar en laboratorio</button>
          <button class="btn" data-load-ex-exam="${ex.id}">Practicar en examen</button>
        </div>
      </div>
    `,
      )
      .join('')}</div>`;
  } else if (state.tab === 'trash') {
    bodyHtml =
      trash.length === 0
        ? `<div class="card"><p style="color:var(--text-secondary)">La papelera está vacía.</p></div>`
        : `<div class="cards-grid">${trash
            .map(
              (t) => `
            <div class="card">
              <h3>${esc(t.project.name)}</h3>
              <p style="font-size:12px;color:var(--text-muted)">Eliminado el ${new Date(t.deletedAt).toLocaleString('es-ES')}</p>
              <div style="display:flex;gap:6px;margin-top:8px">
                <button class="btn btn-mint" data-restore-trash="${t.id}">Restaurar</button>
                <button class="btn btn-danger" data-perm-delete="${t.id}">Eliminar definitivamente</button>
              </div>
            </div>
          `,
            )
            .join('')}</div>`;
  } else if (state.tab === 'drafts') {
    bodyHtml = drafts.length ? `<div class="cards-grid">${drafts.map((draft, index) => `
      <div class="card"><h3>${esc(draft.diagram.name)}</h3>
        <p>Generación ${draft.generation} · ${esc(new Date(draft.updatedAt).toLocaleString('es-ES'))}</p>
        <button class="btn btn-primary" data-open-draft="${index}">Recuperar este borrador</button>
      </div>`).join('')}</div>` : '<div class="card">No hay borradores protegidos.</div>';
  } else {
    bodyHtml =
      snapshots.length === 0
        ? `<div class="card"><p style="color:var(--text-secondary)">No hay instantáneas guardadas todavía. Se crean al pulsar «Crear instantánea» o guardar copias manuales.</p></div>`
        : `<div class="cards-grid">${snapshots
            .map(
              (s) => `
            <div class="card">
              <h3>${esc(s.diagram.name)} — ${esc(s.label)}</h3>
              <p style="font-size:12px;color:var(--text-muted)">Rev ${s.revision} · ${new Date(s.createdAt).toLocaleString('es-ES')}</p>
              <button class="btn btn-primary" data-open-snap="${s.snapshotId}">Restaurar esta instantánea</button>
            </div>
          `,
            )
            .join('')}</div>`;
  }

  container.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0">Biblioteca de circuitos y copias</h2>
        <p style="margin:2px 0 0;font-size:12px;color:var(--text-secondary)">
          Persistencia local IndexedDB con control de revisiones, papelera recuperable y copias portátiles.
        </p>
      </div>
      <button class="btn btn-primary" data-action="open-backup">Copias de seguridad (JSON / Cifrado)</button>
    </div>

    <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;flex-wrap:wrap">
      <button class="mode-btn ${state.tab === 'saved' ? 'is-active' : ''}" data-lib-tab="saved" aria-pressed="${state.tab === 'saved'}">Mis proyectos (${projects.length})</button>
      <button class="mode-btn ${state.tab === 'examples' ? 'is-active' : ''}" data-lib-tab="examples" aria-pressed="${state.tab === 'examples'}">Ejemplos opcionales (${curated.length})</button>
      <button class="mode-btn ${state.tab === 'trash' ? 'is-active' : ''}" data-lib-tab="trash" aria-pressed="${state.tab === 'trash'}">Papelera (${trash.length})</button>
      <button class="mode-btn ${state.tab === 'drafts' ? 'is-active' : ''}" data-lib-tab="drafts" aria-pressed="${state.tab === 'drafts'}">Borradores (${drafts.length})</button>
      <button class="mode-btn ${state.tab === 'snapshots' ? 'is-active' : ''}" data-lib-tab="snapshots" aria-pressed="${state.tab === 'snapshots'}">Instantáneas (${snapshots.length})</button>
      <input class="input-ctrl" style="max-width:240px;margin-left:auto" aria-label="Buscar por nombre o etiqueta" placeholder="Buscar por nombre o etiqueta..." value="${esc(state.searchQuery)}" data-action="lib-search"/>
      <select class="input-ctrl" style="width:140px" aria-label="Filtrar por dificultad" data-action="lib-diff">
        <option value="all" ${state.difficultyFilter === 'all' ? 'selected' : ''}>Todas las dificultades</option>
        <option value="basico" ${state.difficultyFilter === 'basico' ? 'selected' : ''}>Básico</option>
        <option value="intermedio" ${state.difficultyFilter === 'intermedio' ? 'selected' : ''}>Intermedio</option>
        <option value="avanzado" ${state.difficultyFilter === 'avanzado' ? 'selected' : ''}>Avanzado</option>
      </select>
    </div>

    ${bodyHtml}
  `;

  container.querySelectorAll('[data-lib-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onStateChange({ ...state, tab: btn.getAttribute('data-lib-tab') as LibraryState['tab'] });
    });
  });

  const search = container.querySelector<HTMLInputElement>('[data-action="lib-search"]');
  const updateQuery = () => {
    if (search) callbacks.onStateChange({ ...state, searchQuery: search.value });
  };
  search?.addEventListener('input', (ev) => {
    if (!ev.isComposing) updateQuery();
  });
  search?.addEventListener('compositionend', updateQuery);
  container.querySelector('[data-action="lib-diff"]')?.addEventListener('change', (ev) => {
    callbacks.onStateChange({
      ...state,
      difficultyFilter: (ev.target as HTMLSelectElement).value as LibraryState['difficultyFilter'],
    });
  });
  container.querySelector('[data-action="open-backup"]')?.addEventListener('click', () => {
    callbacks.onOpenBackupModal();
  });

  container.querySelectorAll('[data-open-proj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = projects.find((x) => x.id === btn.getAttribute('data-open-proj'));
      if (p) callbacks.onOpenDiagram(p.diagram, 'lab');
    });
  });
  container.querySelectorAll('[data-open-proj-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = projects.find((x) => x.id === btn.getAttribute('data-open-proj-exam'));
      if (p) callbacks.onOpenDiagram(p.diagram, 'exam');
    });
  });
  container.querySelectorAll('[data-trash-proj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-trash-proj');
      if (id) callbacks.onTrashProject(id);
    });
  });

  container.querySelectorAll('[data-load-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = curated.find((x) => x.id === btn.getAttribute('data-load-ex'));
      if (ex) callbacks.onOpenDiagram(ex, 'lab');
    });
  });
  container.querySelectorAll('[data-load-ex-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = curated.find((x) => x.id === btn.getAttribute('data-load-ex-exam'));
      if (ex) callbacks.onOpenDiagram(ex, 'exam');
    });
  });

  container.querySelectorAll('[data-restore-trash]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-restore-trash');
      if (id) callbacks.onRestoreTrash(id);
    });
  });
  container.querySelectorAll('[data-perm-delete]').forEach((btn) => {
    // Irreversible: the first press only arms the button, and leaving it disarms it.
    btn.addEventListener('blur', () => {
      btn.removeAttribute('data-armed');
      btn.textContent = 'Eliminar definitivamente';
    });
    btn.addEventListener('click', () => {
      if (!btn.hasAttribute('data-armed')) {
        btn.setAttribute('data-armed', '');
        btn.textContent = 'Pulsa otra vez: no se puede deshacer';
        return;
      }
      const id = btn.getAttribute('data-perm-delete');
      if (id) callbacks.onDeleteTrashPermanent(id);
    });
  });
  container.querySelectorAll('[data-open-draft]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const draft = drafts[Number(btn.getAttribute('data-open-draft'))];
      if (draft) callbacks.onOpenDraft(draft);
    });
  });
  container.querySelectorAll('[data-open-snap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const snap = snapshots.find((s) => s.snapshotId === btn.getAttribute('data-open-snap'));
      if (snap) callbacks.onOpenSnapshot(snap);
    });
  });
}
