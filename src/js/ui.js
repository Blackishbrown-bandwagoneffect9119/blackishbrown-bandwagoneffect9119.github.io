// ==========================================================================
// FilesHelper — Native-Feel iOS UI Primitives (Sheets, Action Sheets, Toasts)
// ==========================================================================

import { Icons } from './icons.js';
import { escapeHtml, t } from './i18n.js';

let activeBackdrop = null;

export function showToast(message, type = 'default', duration = 2600) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const pill = document.createElement('div');
  pill.className = `toast-pill ${type !== 'default' ? type : ''}`;
  pill.textContent = message;
  container.appendChild(pill);

  setTimeout(() => {
    pill.style.transition = 'opacity 220ms ease, transform 220ms ease';
    pill.style.opacity = '0';
    pill.style.transform = 'translateY(-10px) scale(0.96)';
    setTimeout(() => pill.remove(), 240);
  }, duration);
}

export function closeSheet() {
  if (!activeBackdrop) return;
  const el = activeBackdrop;
  activeBackdrop = null;
  el.classList.remove('open');
  document.body.style.overflow = '';
  setTimeout(() => el.remove(), 300);
}

export function openSheet({ title = '', bodyHtml = '', footerHtml = '', large = false, onMount = null, onClose = null }) {
  closeSheet();

  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  backdrop.innerHTML = `
    <div class="sheet-panel ${large ? 'large' : ''}">
      <div class="sheet-handle-wrap"><div class="sheet-handle"></div></div>
      <div class="sheet-header">
        <h2 class="sheet-title">${escapeHtml(title)}</h2>
        <button class="sheet-close-btn" type="button" aria-label="${escapeHtml(t('close'))}">
          ${Icons.close(16)}
        </button>
      </div>
      <div class="sheet-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="sheet-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  const handleClose = () => {
    if (typeof onClose === 'function') onClose();
    closeSheet();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) handleClose();
  });
  backdrop.querySelector('.sheet-close-btn').addEventListener('click', handleClose);

  const onEsc = (e) => {
    if (e.key === 'Escape') {
      document.removeEventListener('keydown', onEsc);
      handleClose();
    }
  };
  document.addEventListener('keydown', onEsc);

  document.body.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  activeBackdrop = backdrop;

  requestAnimationFrame(() => {
    backdrop.classList.add('open');
  });

  if (typeof onMount === 'function') {
    onMount(backdrop, handleClose);
  }
  return { backdrop, close: handleClose };
}

export function openActionSheet(title, groups) {
  const groupsHtml = groups
    .filter((g) => g && g.length > 0)
    .map((group, gi) => `
      <div class="action-group">
        ${group.map((item, ii) => `
          <button type="button" class="action-item ${item.danger ? 'danger' : ''} ${item.selected ? 'selected' : ''}" data-g="${gi}" data-i="${ii}">
            ${item.icon || ''}
            <span>${escapeHtml(item.label)}</span>
            ${item.selected ? '<span class="action-check" aria-hidden="true">✓</span>' : ''}
          </button>
        `).join('')}
      </div>
    `).join('');

  const validGroups = groups.filter((g) => g && g.length > 0);
  openSheet({
    title,
    bodyHtml: groupsHtml,
    onMount(backdrop, close) {
      backdrop.querySelectorAll('.action-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const g = Number(btn.dataset.g);
          const i = Number(btn.dataset.i);
          const action = validGroups[g]?.[i];
          close();
          if (action && typeof action.onClick === 'function') {
            setTimeout(() => action.onClick(), 80);
          }
        });
      });
    },
  });
}

export function openPromptSheet({ title, label = '', value = '', placeholder = '', confirmText = t('confirm') }) {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (val) => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };

    openSheet({
      title,
      bodyHtml: `
        <form id="fh-prompt-form">
          <div class="field-group">
            ${label ? `<label class="field-label" for="fh-prompt-input">${escapeHtml(label)}</label>` : ''}
            <input id="fh-prompt-input" class="field-input" type="text" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" autocorrect="off" spellcheck="false" />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
        <button type="button" class="btn btn-primary" data-act="ok">${escapeHtml(confirmText)}</button>
      `,
      onClose: () => finish(null),
      onMount(backdrop, close) {
        const input = backdrop.querySelector('#fh-prompt-input');
        const submit = () => {
          const val = input.value.trim();
          finish(val || null);
          close();
        };
        backdrop.querySelector('#fh-prompt-form').addEventListener('submit', (e) => {
          e.preventDefault();
          submit();
        });
        backdrop.querySelector('[data-act="ok"]').addEventListener('click', submit);
        backdrop.querySelector('[data-act="cancel"]').addEventListener('click', () => {
          finish(null);
          close();
        });
        setTimeout(() => {
          input.focus();
          // Select filename without extension when renaming
          const dot = value.lastIndexOf('.');
          if (dot > 0) input.setSelectionRange(0, dot);
          else input.select();
        }, 120);
      },
    });
  });
}

export function openConfirmSheet({ title, message, confirmText = t('confirm'), danger = false }) {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (val) => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };
    openSheet({
      title,
      bodyHtml: `<p style="margin:4px 0 6px;font-size:15px;color:var(--text-secondary);line-height:1.55;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${escapeHtml(confirmText)}</button>
      `,
      onClose: () => finish(false),
      onMount(backdrop, close) {
        backdrop.querySelector('[data-act="ok"]').addEventListener('click', () => {
          finish(true);
          close();
        });
        backdrop.querySelector('[data-act="cancel"]').addEventListener('click', () => {
          finish(false);
          close();
        });
      },
    });
  });
}
