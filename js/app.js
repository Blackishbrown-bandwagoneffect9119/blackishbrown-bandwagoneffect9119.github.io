// ==========================================================================
// FilesHelper — Main iPhone-Optimized PWA Application Controller
// Edge-to-Edge High-Density Layout + Image / Video / PDF Thumbnails
// Domain: fileshelper.github.io
// ==========================================================================

import {
  COLOR_TAGS, t, getLang, setLang, formatBytes, formatDate,
  getFileCategory, isEditableText, escapeHtml, getExtension, splitFilename
} from './i18n.js';
import { Icons, categoryIcon } from './icons.js';
import * as Storage from './storage.js';
import * as Thumbnails from './thumbnails.js';
import { createZipBlob, parseZip, extractZipEntry } from './zip.js';
import { computeBatchRename, optimizeImageBlob, renderMarkdownSafe, shareOrDownloadFiles } from './tools.js';
import { showToast, openSheet, openActionSheet, openPromptSheet, openConfirmSheet } from './ui.js';

const VALID_VIEWS = ['grid3', 'grid2', 'list'];

const state = {
  tab: 'files',            // 'files' | 'recent' | 'tools' | 'manage'
  currentFolderId: null,   // null = root vault
  searchOpen: false,
  searchQuery: '',
  tagsOpen: false,
  tagFilter: null,         // null or color tag id
  recentSegment: 'recent', // 'recent' | 'starred' | 'categories'
  categoryFilter: null,
  viewMode: (() => {
    const saved = localStorage.getItem('fh_view');
    if (VALID_VIEWS.includes(saved)) return saved;
    if (saved === 'grid') return 'grid3';
    return 'grid3'; // Default to high-density 3-column visual thumbnail grid!
  })(),
  sortBy: localStorage.getItem('fh_sort') || 'date',
  selectMode: false,
  selectedIds: new Set(),
  allItems: [],
  stats: null,
  installDismissed: localStorage.getItem('fh_install_dismissed') === '1',
};

function isIosSafariNotStandalone() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return isIOS && !isStandalone;
}

// ==========================================================================
// Thumbnail Hydration (Images, Videos, PDFs)
// ==========================================================================

function renderThumbInner(item, cat, thumb, isGrid) {
  if (!thumb || !thumb.url) {
    return categoryIcon(cat, isGrid ? (state.viewMode === 'grid2' ? 38 : 30) : 21);
  }

  if (cat === 'video') {
    const dur = Thumbnails.formatDuration(thumb.duration);
    if (isGrid) {
      return `
        <img src="${thumb.url}" alt="" loading="lazy" />
        <div class="thumb-center-play">${Icons.playFill(13)}</div>
        ${dur ? `<span class="thumb-badge">${Icons.playFill(8)} ${escapeHtml(dur)}</span>` : `<span class="thumb-badge">VIDEO</span>`}
      `;
    }
    return `
      <img src="${thumb.url}" alt="" loading="lazy" />
      <div class="thumb-mini-play"><span class="thumb-mini-play-circle">${Icons.playFill(9)}</span></div>
    `;
  }

  if (cat === 'pdf') {
    const pages = thumb.pageCount > 0 ? `${thumb.pageCount}p` : '';
    if (isGrid) {
      return `
        <img src="${thumb.url}" alt="" loading="lazy" />
        <span class="thumb-badge pdf">PDF${pages ? ` · ${pages}` : ''}</span>
      `;
    }
    return `
      <img src="${thumb.url}" alt="" loading="lazy" />
      <span class="thumb-mini-pdf-tag">PDF</span>
    `;
  }

  // Image
  return `<img src="${thumb.url}" alt="" loading="lazy" />`;
}

function hydrateThumbnails(items) {
  const candidates = items.filter((it) => Thumbnails.isThumbnailSupported(it));
  if (candidates.length === 0) return;

  for (const item of candidates) {
    const cached = Thumbnails.getCachedThumbSync(item);
    if (cached) continue;

    Thumbnails.ensureThumbnail(item).then((thumb) => {
      if (!thumb || !thumb.url) return;
      const cat = getFileCategory(item);
      document.querySelectorAll(`[data-thumb-id="${item.id}"]`).forEach((slot) => {
        const isGrid = slot.dataset.thumbKind === 'grid';
        slot.innerHTML = renderThumbInner(item, cat, thumb, isGrid);
      });
      // Also update subtle metadata subtitle in list view (duration / page count)
      if (cat === 'video' && thumb.duration > 0) {
        const dur = Thumbnails.formatDuration(thumb.duration);
        document.querySelectorAll(`[data-meta-extra="${item.id}"]`).forEach((el) => {
          el.textContent = `• ${dur}`;
        });
      } else if (cat === 'pdf' && thumb.pageCount > 0) {
        document.querySelectorAll(`[data-meta-extra="${item.id}"]`).forEach((el) => {
          el.textContent = `• ${thumb.pageCount}p`;
        });
      }
    });
  }
}

// ==========================================================================
// Data Refresh & Sorting
// ==========================================================================

async function refreshData() {
  const [allItems, stats] = await Promise.all([
    Storage.getAllItems(),
    Storage.getStorageStats(),
  ]);
  state.allItems = allItems;
  state.stats = stats;
  render();
}

function sortItems(list) {
  const copy = [...list];
  copy.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    switch (state.sortBy) {
      case 'name':
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      case 'size':
        return (b.size || 0) - (a.size || 0);
      case 'type':
        return getExtension(a.name).localeCompare(getExtension(b.name)) || a.name.localeCompare(b.name);
      case 'date':
      default:
        return (b.updatedAt || 0) - (a.updatedAt || 0);
    }
  });
  return copy;
}

function getVisibleFilesForBrowse() {
  const active = state.allItems.filter((i) => !i.trashed);
  const q = state.searchQuery.trim().toLowerCase();

  let filtered;
  if (q) {
    filtered = active.filter((i) => {
      const tagNames = (i.tags || []).map((tid) => {
        const tg = COLOR_TAGS.find((c) => c.id === tid);
        return tg ? `${tg.vi} ${tg.en}`.toLowerCase() : '';
      }).join(' ');
      return i.name.toLowerCase().includes(q) || tagNames.includes(q);
    });
  } else if (state.tagFilter) {
    filtered = active.filter((i) => (i.tags || []).includes(state.tagFilter));
  } else {
    filtered = active.filter((i) => (i.parentId ?? null) === (state.currentFolderId ?? null));
  }
  return sortItems(filtered);
}

function countFolderChildren(folderId) {
  return state.allItems.filter((i) => !i.trashed && i.parentId === folderId).length;
}

function viewModeIcon(mode) {
  if (mode === 'grid3') return Icons.grid3(17);
  if (mode === 'grid2') return Icons.grid(17);
  return Icons.list(17);
}

function cycleViewMode() {
  const idx = VALID_VIEWS.indexOf(state.viewMode);
  state.viewMode = VALID_VIEWS[(idx + 1) % VALID_VIEWS.length];
  try { localStorage.setItem('fh_view', state.viewMode); } catch {}
  render();
}

// ==========================================================================
// Rendering Engine
// ==========================================================================

function render() {
  renderTopNav();
  renderMain();
  renderSelectionBar();
  renderBottomTabs();
}

function renderTopNav() {
  const el = document.getElementById('top-nav-inner');
  const inSubfolder = state.tab === 'files' && state.currentFolderId !== null && !state.searchQuery && !state.tagFilter;

  if (state.selectMode) {
    const visible = getCurrentSelectableItems();
    const allSelected = visible.length > 0 && visible.every((i) => state.selectedIds.has(i.id));
    el.innerHTML = `
      <div class="nav-left">
        <button type="button" class="pill-btn subtle" id="btn-cancel-select">${escapeHtml(t('cancel'))}</button>
      </div>
      <div class="nav-title">${escapeHtml(t('selectedCount', state.selectedIds.size))}</div>
      <div class="nav-right">
        <button type="button" class="pill-btn" id="btn-toggle-select-all">${escapeHtml(allSelected ? t('cancel') : t('selectAll'))}</button>
      </div>
    `;
    el.querySelector('#btn-cancel-select').addEventListener('click', exitSelectMode);
    el.querySelector('#btn-toggle-select-all').addEventListener('click', () => {
      if (allSelected) state.selectedIds.clear();
      else visible.forEach((i) => state.selectedIds.add(i.id));
      render();
    });
    return;
  }

  let leftHtml = `
    <div class="nav-brand">
      <img class="nav-brand-logo" src="icons/icon-180.png" alt="FilesHelper" />
      <span class="nav-title">FilesHelper</span>
    </div>
  `;

  if (inSubfolder) {
    const curFolder = state.allItems.find((i) => i.id === state.currentFolderId);
    leftHtml = `
      <button type="button" class="nav-back-btn" id="btn-nav-back">
        ${Icons.chevronLeft(20)}
        <span style="max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(curFolder?.name || t('rootName'))}</span>
      </button>
    `;
  }

  const rightHtml = state.tab === 'files' ? `
    <button type="button" class="icon-btn ${state.searchOpen || state.searchQuery ? 'active' : ''}" id="btn-toggle-search" aria-label="Search">
      ${Icons.search(18)}
    </button>
    <button type="button" class="icon-btn" id="btn-top-sort" aria-label="Sort">
      ${Icons.sort(18)}
    </button>
    <button type="button" class="icon-btn" id="btn-top-view" aria-label="View mode">
      ${viewModeIcon(state.viewMode)}
    </button>
    <button type="button" class="icon-btn" id="btn-quick-select" aria-label="${escapeHtml(t('select'))}">
      ${Icons.check(17)}
    </button>
    <button type="button" class="icon-btn primary" id="btn-top-add" aria-label="${escapeHtml(t('qaImport'))}">
      ${Icons.plus(19)}
    </button>
  ` : (state.tab === 'recent' ? `
    <button type="button" class="icon-btn" id="btn-top-view" aria-label="View mode">
      ${viewModeIcon(state.viewMode)}
    </button>
    <button type="button" class="pill-btn subtle" id="btn-lang-quick">${getLang().toUpperCase()}</button>
  ` : `
    <button type="button" class="pill-btn subtle" id="btn-lang-quick">${getLang().toUpperCase()}</button>
  `);

  el.innerHTML = `
    <div class="nav-left">${leftHtml}</div>
    <div class="nav-right">${rightHtml}</div>
  `;

  el.querySelector('#btn-nav-back')?.addEventListener('click', () => {
    const cur = state.allItems.find((i) => i.id === state.currentFolderId);
    state.currentFolderId = cur?.parentId ?? null;
    render();
  });
  el.querySelector('#btn-toggle-search')?.addEventListener('click', () => {
    state.searchOpen = !state.searchOpen;
    if (!state.searchOpen && state.searchQuery) {
      state.searchQuery = '';
    }
    render();
    if (state.searchOpen) {
      setTimeout(() => document.getElementById('fh-search-input')?.focus(), 40);
    }
  });
  el.querySelector('#btn-top-sort')?.addEventListener('click', openSortSheet);
  el.querySelector('#btn-top-view')?.addEventListener('click', cycleViewMode);
  el.querySelector('#btn-quick-select')?.addEventListener('click', () => {
    state.selectMode = true;
    state.selectedIds.clear();
    render();
  });
  el.querySelector('#btn-top-add')?.addEventListener('click', openAddActionSheet);
  el.querySelector('#btn-lang-quick')?.addEventListener('click', () => {
    setLang(getLang() === 'vi' ? 'en' : 'vi');
    render();
  });
}

function renderMain() {
  const main = document.getElementById('main-content');
  if (state.tab === 'files') {
    renderFilesTab(main);
  } else if (state.tab === 'recent') {
    renderRecentTab(main);
  } else if (state.tab === 'tools') {
    renderToolsTab(main);
  } else {
    renderManageTab(main);
  }
}

// ---------- TAB 1: FILES (Maximized Screen Space!) ----------
function renderFilesTab(container) {
  const items = getVisibleFilesForBrowse();
  const showInstall = isIosSafariNotStandalone() && !state.installDismissed;
  const showSearch = state.searchOpen || Boolean(state.searchQuery);
  const showTags = state.tagsOpen || Boolean(state.tagFilter);

  const trail = [];
  if (state.currentFolderId && !state.searchQuery && !state.tagFilter) {
    const map = new Map(state.allItems.map((i) => [i.id, i]));
    let cur = state.currentFolderId;
    const guard = new Set();
    while (cur && map.has(cur) && !guard.has(cur)) {
      guard.add(cur);
      const node = map.get(cur);
      trail.unshift(node);
      cur = node.parentId;
    }
  }

  const activeTagObj = state.tagFilter ? COLOR_TAGS.find((c) => c.id === state.tagFilter) : null;

  container.innerHTML = `
    ${showInstall ? `
      <div class="install-banner">
        <img class="install-banner-icon" src="icons/icon-180.png" alt="FilesHelper" />
        <div class="install-banner-body">
          <div class="install-banner-title">${escapeHtml(t('installBannerTitle'))}</div>
          <div class="install-banner-desc">${escapeHtml(t('installBannerDesc'))}</div>
        </div>
        <button type="button" class="pill-btn solid" id="btn-banner-guide" style="height:26px;font-size:12px;">${escapeHtml(t('installGuideBtn'))}</button>
        <button type="button" class="icon-btn" id="btn-banner-close" aria-label="Close" style="width:26px;height:26px;min-width:26px;">
          ${Icons.close(14)}
        </button>
      </div>
    ` : ''}

    ${showSearch ? `
      <div class="search-drawer">
        <div class="search-box">
          ${Icons.search(16)}
          <input id="fh-search-input" class="search-input" type="search" value="${escapeHtml(state.searchQuery)}" placeholder="${escapeHtml(t('searchPlaceholder'))}" autocomplete="off" />
          <button type="button" class="search-clear" id="btn-clear-search" aria-label="Clear" style="${state.searchQuery ? '' : 'display:none;'}">&times;</button>
        </div>
      </div>
    ` : ''}

    <div class="context-strip">
      <div class="context-left">
        ${trail.length > 0 ? `
          <button type="button" class="crumb-btn" data-crumb-id="">${escapeHtml(t('rootName'))}</button>
          ${trail.map((node, idx) => `
            <span class="crumb-sep">${Icons.chevronRight(12)}</span>
            <button type="button" class="crumb-btn ${idx === trail.length - 1 ? 'active' : ''}" data-crumb-id="${node.id}">
              ${escapeHtml(node.name)}
            </button>
          `).join('')}
        ` : `
          <span class="count-pill" id="files-count-label">${escapeHtml(t('itemsCount', items.length))}</span>
        `}
      </div>
      <div class="context-right">
        <button type="button" class="micro-btn ${showTags ? 'active' : ''}" id="btn-toggle-tags">
          ${activeTagObj ? `<span class="chip-dot" style="background:${activeTagObj.color};"></span>` : Icons.tag(13)}
          <span>${escapeHtml(activeTagObj ? (getLang() === 'vi' ? activeTagObj.vi : activeTagObj.en) : (getLang() === 'vi' ? 'Thẻ' : 'Tags'))}</span>
        </button>
        <button type="button" class="micro-btn accent" id="btn-strip-import">
          ${Icons.upload(13)}
          <span>${escapeHtml(t('qaImport'))}</span>
        </button>
      </div>
    </div>

    ${showTags ? `
      <div class="chip-strip">
        <button type="button" class="chip ${state.tagFilter === null ? 'active' : ''}" data-tag-filter="">
          ${escapeHtml(t('all'))}
        </button>
        ${COLOR_TAGS.map((tg) => `
          <button type="button" class="chip ${state.tagFilter === tg.id ? 'active' : ''}" data-tag-filter="${tg.id}">
            <span class="chip-dot" style="background:${tg.color};"></span>
            <span>${escapeHtml(getLang() === 'vi' ? tg.vi : tg.en)}</span>
          </button>
        `).join('')}
      </div>
    ` : ''}

    <div id="files-region">
      ${items.length === 0 ? renderEmptyState() : renderItemsCollection(items)}
    </div>
  `;

  // Live search without losing focus
  const searchInput = container.querySelector('#fh-search-input');
  const clearBtn = container.querySelector('#btn-clear-search');
  searchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    if (clearBtn) clearBtn.style.display = state.searchQuery ? '' : 'none';
    const region = document.getElementById('files-region');
    const updated = getVisibleFilesForBrowse();
    const countEl = document.getElementById('files-count-label');
    if (countEl) countEl.textContent = t('itemsCount', updated.length);
    if (region) {
      region.innerHTML = updated.length === 0 ? renderEmptyState() : renderItemsCollection(updated);
      bindItemEvents(region);
      hydrateThumbnails(updated);
    }
  });
  clearBtn?.addEventListener('click', () => {
    state.searchQuery = '';
    render();
    setTimeout(() => document.getElementById('fh-search-input')?.focus(), 30);
  });

  // Install banner
  container.querySelector('#btn-banner-guide')?.addEventListener('click', openInstallGuideSheet);
  container.querySelector('#btn-banner-close')?.addEventListener('click', () => {
    state.installDismissed = true;
    try { localStorage.setItem('fh_install_dismissed', '1'); } catch {}
    render();
  });

  // Context strip controls
  container.querySelectorAll('[data-crumb-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.currentFolderId = btn.dataset.crumbId || null;
      render();
    });
  });

  container.querySelector('#btn-toggle-tags')?.addEventListener('click', () => {
    state.tagsOpen = !state.tagsOpen;
    if (!state.tagsOpen) state.tagFilter = null;
    render();
  });

  container.querySelector('#btn-strip-import')?.addEventListener('click', () => triggerFileInput('input-files'));

  container.querySelectorAll('[data-tag-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.tagFilter || null;
      state.tagFilter = state.tagFilter === val ? null : val;
      render();
    });
  });

  const region = container.querySelector('#files-region');
  bindItemEvents(region);
  hydrateThumbnails(items);
}

function renderEmptyState() {
  const isFiltered = Boolean(state.searchQuery || state.tagFilter);
  return `
    <div class="empty-state">
      <div class="empty-icon">${isFiltered ? Icons.search(26) : Icons.folder(28)}</div>
      <h3 class="empty-title">${escapeHtml(isFiltered ? t('emptySearchTitle') : t('emptyFolderTitle'))}</h3>
      <p class="empty-desc">${escapeHtml(isFiltered ? t('emptySearchDesc') : t('emptyFolderDesc'))}</p>
      ${!isFiltered ? `
        <div class="empty-actions">
          <button type="button" class="pill-btn solid" data-empty-act="import">${Icons.upload(15)} ${escapeHtml(t('importFilesBtn'))}</button>
          <button type="button" class="pill-btn" data-empty-act="photos">${Icons.image(15)} ${escapeHtml(t('qaPhotos'))}</button>
          <button type="button" class="pill-btn subtle" data-empty-act="demo">${Icons.sparkles(15)} ${escapeHtml(t('loadDemoBtn'))}</button>
        </div>
      ` : ''}
    </div>
  `;
}

function renderItemsCollection(items) {
  if (state.viewMode === 'grid3' || state.viewMode === 'grid2') {
    const isGrid2 = state.viewMode === 'grid2';
    return `
      <div class="file-grid ${isGrid2 ? 'grid-2' : ''}">
        ${items.map((item) => {
          const cat = getFileCategory(item);
          const selected = state.selectedIds.has(item.id);
          const thumb = Thumbnails.getCachedThumbSync(item);
          const subText = item.type === 'folder'
            ? t('itemsCount', countFolderChildren(item.id))
            : formatBytes(item.size);
          return `
            <div class="file-card ${selected ? 'selected' : ''}" data-item-id="${item.id}">
              <div class="file-card-preview ${cat}">
                ${state.selectMode ? `
                  <div class="card-check-overlay">
                    <span class="select-check ${selected ? 'checked' : ''}">${selected ? Icons.check(12) : ''}</span>
                  </div>
                ` : `
                  <button type="button" class="card-more-overlay" data-more-id="${item.id}" aria-label="Actions">
                    ${Icons.more(14)}
                  </button>
                `}
                <div data-thumb-id="${item.id}" data-thumb-kind="grid" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;position:relative;">
                  ${renderThumbInner(item, cat, thumb, true)}
                </div>
              </div>
              <div class="file-card-body">
                <div class="file-card-name">${escapeHtml(item.name)}</div>
                <div class="file-card-meta">
                  <span>${escapeHtml(subText)}</span>
                  <span class="tag-dots">
                    ${item.starred ? `<span class="star-badge">${Icons.star(10, true)}</span>` : ''}
                    ${renderTagDots(item.tags)}
                  </span>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  return `
    <div class="ios-card file-list">
      ${items.map((item) => {
        const cat = getFileCategory(item);
        const selected = state.selectedIds.has(item.id);
        const thumb = Thumbnails.getCachedThumbSync(item);
        const sizeLabel = item.type === 'folder'
          ? t('itemsCount', countFolderChildren(item.id))
          : formatBytes(item.size);
        let extraMeta = '';
        if (cat === 'video' && thumb?.duration > 0) extraMeta = `• ${Thumbnails.formatDuration(thumb.duration)}`;
        else if (cat === 'pdf' && thumb?.pageCount > 0) extraMeta = `• ${thumb.pageCount}p`;
        return `
          <div class="file-row ${selected ? 'selected' : ''}" data-item-id="${item.id}">
            ${state.selectMode ? `<span class="select-check ${selected ? 'checked' : ''}">${selected ? Icons.check(12) : ''}</span>` : ''}
            <div class="file-thumb ${cat}" data-thumb-id="${item.id}" data-thumb-kind="list">
              ${renderThumbInner(item, cat, thumb, false)}
            </div>
            <div class="file-info">
              <div class="file-name-line">
                <span class="file-name">${escapeHtml(item.name)}</span>
                ${item.starred ? `<span class="star-badge">${Icons.star(12, true)}</span>` : ''}
              </div>
              <div class="file-sub">
                <span>${escapeHtml(sizeLabel)}</span>
                <span data-meta-extra="${item.id}">${escapeHtml(extraMeta)}</span>
                <span>•</span>
                <span>${escapeHtml(formatDate(item.updatedAt))}</span>
                ${item.tags && item.tags.length ? `<span class="tag-dots">${renderTagDots(item.tags)}</span>` : ''}
              </div>
            </div>
            ${!state.selectMode ? `
              <button type="button" class="row-more-btn" data-more-id="${item.id}" aria-label="Actions">
                ${Icons.more(17)}
              </button>
            ` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderTagDots(tags = []) {
  return tags.map((tid) => {
    const tg = COLOR_TAGS.find((c) => c.id === tid);
    return tg ? `<span class="tag-dot" style="background:${tg.color};"></span>` : '';
  }).join('');
}

function bindItemEvents(rootEl) {
  if (!rootEl) return;
  rootEl.querySelector('[data-empty-act="import"]')?.addEventListener('click', () => triggerFileInput('input-files'));
  rootEl.querySelector('[data-empty-act="photos"]')?.addEventListener('click', () => triggerFileInput('input-media'));
  rootEl.querySelector('[data-empty-act="demo"]')?.addEventListener('click', handleLoadDemo);

  rootEl.querySelectorAll('[data-more-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = state.allItems.find((i) => i.id === btn.dataset.moreId);
      if (item) openItemActionSheet(item);
    });
  });

  rootEl.querySelectorAll('[data-item-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.itemId;
      const item = state.allItems.find((i) => i.id === id);
      if (!item) return;

      if (state.selectMode) {
        if (state.selectedIds.has(id)) state.selectedIds.delete(id);
        else state.selectedIds.add(id);
        render();
        return;
      }

      if (item.type === 'folder') {
        state.tab = 'files';
        state.searchQuery = '';
        state.searchOpen = false;
        state.tagFilter = null;
        state.currentFolderId = item.id;
        render();
      } else {
        openItemPreview(item);
      }
    });
  });
}

// ---------- TAB 2: RECENTS & STARRED ----------
function renderRecentTab(container) {
  const activeFiles = state.allItems.filter((i) => !i.trashed && i.type === 'file');
  const activeAll = state.allItems.filter((i) => !i.trashed);

  let bodyHtml = '';
  let listToBind = [];

  if (state.recentSegment === 'recent') {
    listToBind = [...activeFiles].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 60);
    bodyHtml = listToBind.length ? renderItemsCollection(listToBind) : renderEmptyState();
  } else if (state.recentSegment === 'starred') {
    listToBind = activeAll.filter((i) => i.starred).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    bodyHtml = listToBind.length ? renderItemsCollection(listToBind) : `
      <div class="empty-state">
        <div class="empty-icon">${Icons.star(26)}</div>
        <h3 class="empty-title">${escapeHtml(getLang() === 'vi' ? 'Chưa có mục gắn sao' : 'No Starred Items')}</h3>
        <p class="empty-desc">${escapeHtml(getLang() === 'vi' ? 'Chạm biểu tượng ••• ở bất kỳ tệp nào để gắn sao truy cập nhanh.' : 'Tap ••• on any file or folder to star it for quick access.')}</p>
      </div>
    `;
  } else {
    const cats = [
      { id: 'image',   label: t('catImage'),   color: '#0EA5E9' },
      { id: 'video',   label: t('catVideo'),   color: '#AF52DE' },
      { id: 'audio',   label: t('catAudio'),   color: '#FF2D55' },
      { id: 'pdf',     label: t('catPdf'),     color: '#FF3B30' },
      { id: 'archive', label: t('catArchive'), color: '#F59E0B' },
      { id: 'code',    label: t('catCode'),    color: '#5856D6' },
      { id: 'doc',     label: t('catDoc'),     color: '#24B47E' },
      { id: 'other',   label: t('catOther'),   color: '#8E8E93' },
    ];
    const counts = {};
    for (const f of activeFiles) {
      const c = getFileCategory(f);
      if (!counts[c]) counts[c] = { n: 0, size: 0 };
      counts[c].n++;
      counts[c].size += f.size || 0;
    }

    if (state.categoryFilter) {
      listToBind = activeFiles
        .filter((f) => getFileCategory(f) === state.categoryFilter)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const catMeta = cats.find((c) => c.id === state.categoryFilter);
      bodyHtml = `
        <div class="list-toolbar">
          <button type="button" class="pill-btn subtle" id="btn-cat-back">${Icons.chevronLeft(15)} ${escapeHtml(catMeta?.label || '')}</button>
          <span class="list-meta">${escapeHtml(t('itemsCount', listToBind.length))}</span>
        </div>
        ${listToBind.length ? renderItemsCollection(listToBind) : renderEmptyState()}
      `;
    } else {
      bodyHtml = `
        <div class="tools-grid">
          ${cats.map((c) => {
            const st = counts[c.id] || { n: 0, size: 0 };
            return `
              <button type="button" class="tool-card" data-open-cat="${c.id}">
                <div class="tool-icon" style="background:${c.color}1F;color:${c.color};">${categoryIcon(c.id, 21)}</div>
                <div class="tool-body">
                  <div class="tool-title">${escapeHtml(c.label)}</div>
                  <div class="tool-desc">${escapeHtml(t('itemsCount', st.n))} • ${escapeHtml(formatBytes(st.size))}</div>
                </div>
                ${Icons.chevronRight(16)}
              </button>
            `;
          }).join('')}
        </div>
      `;
    }
  }

  container.innerHTML = `
    <div class="segmented">
      <button type="button" class="segmented-btn ${state.recentSegment === 'recent' ? 'active' : ''}" data-seg="recent">${escapeHtml(t('segRecent'))}</button>
      <button type="button" class="segmented-btn ${state.recentSegment === 'starred' ? 'active' : ''}" data-seg="starred">${escapeHtml(t('segStarred'))}</button>
      <button type="button" class="segmented-btn ${state.recentSegment === 'categories' ? 'active' : ''}" data-seg="categories">${escapeHtml(t('segCategories'))}</button>
    </div>

    <div id="recent-body">${bodyHtml}</div>
  `;

  container.querySelectorAll('[data-seg]').forEach((b) => {
    b.addEventListener('click', () => {
      state.recentSegment = b.dataset.seg;
      state.categoryFilter = null;
      render();
    });
  });

  container.querySelectorAll('[data-open-cat]').forEach((b) => {
    b.addEventListener('click', () => {
      state.categoryFilter = b.dataset.openCat;
      render();
    });
  });
  container.querySelector('#btn-cat-back')?.addEventListener('click', () => {
    state.categoryFilter = null;
    render();
  });

  bindItemEvents(container.querySelector('#recent-body'));
  hydrateThumbnails(listToBind);
}

// ---------- TAB 3: POWER TOOLS & STORAGE ----------
function renderToolsTab(container) {
  const st = state.stats || { totalSize: 0, totalFiles: 0, totalFolders: 0, categories: {}, browserQuota: 0 };
  const total = Math.max(st.totalSize, 1);
  const catOrder = [
    ['image', t('catImage')],
    ['video', t('catVideo')],
    ['audio', t('catAudio')],
    ['pdf', t('catPdf')],
    ['archive', t('catArchive')],
    ['code', t('catCode')],
    ['doc', t('catDoc')],
    ['other', t('catOther')],
  ];

  const barHtml = st.totalSize > 0
    ? catOrder.map(([k]) => {
        const info = st.categories[k];
        if (!info || info.size <= 0) return '';
        const pct = Math.max(1.5, (info.size / total) * 100);
        return `<div class="storage-seg" style="width:${pct}%;background:${info.color};"></div>`;
      }).join('')
    : '';

  const legendHtml = catOrder.map(([k, label]) => {
    const info = st.categories[k] || { size: 0, color: '#CBD5E1' };
    return `
      <div class="legend-item">
        <span class="legend-left">
          <span class="legend-dot" style="background:${info.color};"></span>
          <span>${escapeHtml(label)}</span>
        </span>
        <span class="legend-size">${escapeHtml(formatBytes(info.size))}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="storage-card">
      <div class="storage-header">
        <div>
          <div style="font-size:12px;font-weight:600;color:var(--text-secondary);">${escapeHtml(t('storageUsed'))}</div>
          <div class="storage-used">${escapeHtml(formatBytes(st.totalSize))}</div>
        </div>
        <div class="storage-quota">
          ${escapeHtml(t('itemsCount', st.totalFiles))}
          ${st.browserQuota ? `<br/>${escapeHtml(t('storageQuota', formatBytes(st.browserQuota)))}` : ''}
        </div>
      </div>
      <div class="storage-bar">${barHtml}</div>
      <div class="storage-legend">${legendHtml}</div>
    </div>

    <div class="tools-grid">
      <button type="button" class="tool-card" id="tool-duplicates">
        <div class="tool-icon" style="background:rgba(255,59,48,0.11);color:#DC2626;">${Icons.layers(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolDupTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolDupDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>

      <button type="button" class="tool-card" id="tool-large">
        <div class="tool-icon" style="background:rgba(245,158,11,0.13);color:#D97706;">${Icons.sliders(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolBigTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolBigDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>

      <button type="button" class="tool-card" id="tool-batch-rename">
        <div class="tool-icon" style="background:rgba(0,122,255,0.12);color:#007AFF;">${Icons.edit(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolRenameTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolRenameDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>

      <button type="button" class="tool-card" id="tool-image-opt">
        <div class="tool-icon" style="background:rgba(14,165,233,0.13);color:#0284C7;">${Icons.image(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolImgTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolImgDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>

      <button type="button" class="tool-card" id="tool-editor">
        <div class="tool-icon" style="background:rgba(88,86,214,0.12);color:#4F46E5;">${Icons.code(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolEditorTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolEditorDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>

      <button type="button" class="tool-card" id="tool-backup-zip">
        <div class="tool-icon" style="background:rgba(36,180,126,0.13);color:#059669;">${Icons.archive(20)}</div>
        <div class="tool-body">
          <div class="tool-title">${escapeHtml(t('toolZipTitle'))}</div>
          <div class="tool-desc">${escapeHtml(t('toolZipDesc'))}</div>
        </div>
        ${Icons.chevronRight(16)}
      </button>
    </div>
  `;

  container.querySelector('#tool-duplicates').addEventListener('click', openDuplicateFinderSheet);
  container.querySelector('#tool-large').addEventListener('click', openLargeFilesSheet);
  container.querySelector('#tool-batch-rename').addEventListener('click', () => {
    const candidates = state.allItems.filter((i) => !i.trashed && (i.parentId ?? null) === (state.currentFolderId ?? null));
    openBatchRenameSheet(candidates.length ? candidates : state.allItems.filter((i) => !i.trashed));
  });
  container.querySelector('#tool-image-opt').addEventListener('click', openImagePickerForOptimizer);
  container.querySelector('#tool-editor').addEventListener('click', () => openTextEditorSheet(null));
  container.querySelector('#tool-backup-zip').addEventListener('click', handleFullBackupZip);
}

// ---------- TAB 4: MANAGE, TRASH & SETTINGS ----------
function renderManageTab(container) {
  const trashed = state.allItems
    .filter((i) => i.trashed)
    .sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));

  container.innerHTML = `
    <div class="ios-section-title" style="display:flex;justify-content:space-between;align-items:center;">
      <span>${escapeHtml(t('trashTitle'))} (${trashed.length})</span>
      ${trashed.length ? `<button type="button" class="pill-btn danger" id="btn-empty-trash" style="height:26px;font-size:11.5px;">${escapeHtml(t('emptyTrashBtn'))}</button>` : ''}
    </div>

    <div class="ios-card">
      ${trashed.length === 0 ? `
        <div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:13.5px;">
          ${escapeHtml(t('trashEmpty'))}
        </div>
      ` : trashed.map((item) => `
        <div class="file-row" data-trash-id="${item.id}">
          <div class="file-thumb ${getFileCategory(item)}">${categoryIcon(getFileCategory(item), 19)}</div>
          <div class="file-info">
            <div class="file-name">${escapeHtml(item.name)}</div>
            <div class="file-sub">${escapeHtml(item.type === 'folder' ? 'Folder' : formatBytes(item.size))} • ${escapeHtml(formatDate(item.trashedAt))}</div>
          </div>
          <button type="button" class="pill-btn" data-restore-id="${item.id}" style="height:28px;font-size:12px;">${escapeHtml(t('actRestore'))}</button>
          <button type="button" class="icon-btn" data-perm-del-id="${item.id}" style="color:var(--danger);width:30px;height:30px;" aria-label="Delete">${Icons.trash(15)}</button>
        </div>
      `).join('')}
    </div>

    <div class="ios-section-title">${escapeHtml(t('settingsSection'))}</div>
    <div class="ios-card">
      <button type="button" class="setting-row" id="set-lang">
        <div class="setting-left">
          <div class="setting-icon" style="background:rgba(0,122,255,0.12);color:#007AFF;">${Icons.globe(17)}</div>
          <div>
            <div class="setting-title">${escapeHtml(t('langLabel'))}</div>
            <div class="setting-sub">${escapeHtml(t('langSub'))}</div>
          </div>
        </div>
        <div class="setting-right">
          <span>${getLang() === 'vi' ? 'Tiếng Việt' : 'English'}</span>
          ${Icons.chevronRight(15)}
        </div>
      </button>

      <button type="button" class="setting-row" id="set-install">
        <div class="setting-left">
          <div class="setting-icon" style="background:rgba(36,180,126,0.13);color:#059669;">${Icons.phone(17)}</div>
          <div>
            <div class="setting-title">${escapeHtml(t('installTitle'))}</div>
            <div class="setting-sub">${escapeHtml(t('installSub'))}</div>
          </div>
        </div>
        <div class="setting-right">${Icons.chevronRight(15)}</div>
      </button>

      <button type="button" class="setting-row" id="set-demo">
        <div class="setting-left">
          <div class="setting-icon" style="background:rgba(245,158,11,0.13);color:#D97706;">${Icons.sparkles(17)}</div>
          <div>
            <div class="setting-title">${escapeHtml(t('demoTitle'))}</div>
            <div class="setting-sub">${escapeHtml(t('demoSub'))}</div>
          </div>
        </div>
        <div class="setting-right">${Icons.chevronRight(15)}</div>
      </button>

      <button type="button" class="setting-row" id="set-reset">
        <div class="setting-left">
          <div class="setting-icon" style="background:rgba(255,59,48,0.11);color:#DC2626;">${Icons.trash(17)}</div>
          <div>
            <div class="setting-title" style="color:var(--danger);">${escapeHtml(t('resetTitle'))}</div>
            <div class="setting-sub">${escapeHtml(t('resetSub'))}</div>
          </div>
        </div>
        <div class="setting-right">${Icons.chevronRight(15)}</div>
      </button>
    </div>

    <div class="info-callout">
      ${t('iosNoteHtml')}
      <div style="margin-top:6px;font-size:11.5px;opacity:0.85;">
        FilesHelper PWA • <strong>fileshelper.github.io</strong> • v1.1
      </div>
    </div>
  `;

  container.querySelector('#btn-empty-trash')?.addEventListener('click', async () => {
    const ok = await openConfirmSheet({
      title: t('emptyTrashBtn'),
      message: getLang() === 'vi' ? 'Toàn bộ tệp trong thùng rác sẽ bị xóa vĩnh viễn và không thể khôi phục.' : 'All items in Trash will be permanently erased.',
      confirmText: t('emptyTrashBtn'),
      danger: true,
    });
    if (!ok) return;
    await Storage.emptyTrash();
    showToast(t('toastDeleted'), 'success');
    await refreshData();
  });

  container.querySelectorAll('[data-restore-id]').forEach((b) => {
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await Storage.restoreItems([b.dataset.restoreId]);
      showToast(t('toastRestored', 1), 'success');
      await refreshData();
    });
  });

  container.querySelectorAll('[data-perm-del-id]').forEach((b) => {
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      Thumbnails.clearMemoryThumbCache(b.dataset.permDelId);
      await Storage.deleteForever([b.dataset.permDelId]);
      showToast(t('toastDeleted'), 'success');
      await refreshData();
    });
  });

  container.querySelector('#set-lang').addEventListener('click', () => {
    setLang(getLang() === 'vi' ? 'en' : 'vi');
    render();
  });
  container.querySelector('#set-install').addEventListener('click', openInstallGuideSheet);
  container.querySelector('#set-demo').addEventListener('click', handleLoadDemo);
  container.querySelector('#set-reset').addEventListener('click', async () => {
    const ok = await openConfirmSheet({
      title: t('resetTitle'),
      message: getLang() === 'vi' ? 'Hành động này sẽ xóa toàn bộ tệp và thư mục lưu cục bộ trong FilesHelper.' : 'This will erase every local file and folder stored in FilesHelper.',
      confirmText: t('confirm'),
      danger: true,
    });
    if (!ok) return;
    await Storage.resetAllData();
    Thumbnails.clearMemoryThumbCache();
    state.currentFolderId = null;
    showToast(t('toastResetDone'), 'success');
    await refreshData();
  });
}

// ==========================================================================
// Selection Bar & Bottom Tabs
// ==========================================================================

function getCurrentSelectableItems() {
  if (state.tab === 'files') return getVisibleFilesForBrowse();
  return state.allItems.filter((i) => !i.trashed && i.type === 'file');
}

function exitSelectMode() {
  state.selectMode = false;
  state.selectedIds.clear();
  render();
}

function renderSelectionBar() {
  const bar = document.getElementById('selection-bar');
  const count = state.selectedIds.size;
  if (!state.selectMode || count === 0) {
    bar.classList.remove('visible');
    return;
  }
  bar.classList.add('visible');
  bar.innerHTML = `
    <button type="button" class="sel-action-btn" data-sel="move">${Icons.move(18)}<span>${escapeHtml(t('selMove'))}</span></button>
    <button type="button" class="sel-action-btn" data-sel="rename">${Icons.edit(18)}<span>${escapeHtml(t('selRename'))}</span></button>
    <button type="button" class="sel-action-btn" data-sel="zip">${Icons.archive(18)}<span>${escapeHtml(t('selZip'))}</span></button>
    <button type="button" class="sel-action-btn" data-sel="tag">${Icons.tag(18)}<span>${escapeHtml(t('selTag'))}</span></button>
    <button type="button" class="sel-action-btn" data-sel="share">${Icons.share(18)}<span>${escapeHtml(t('selShare'))}</span></button>
    <button type="button" class="sel-action-btn danger" data-sel="trash">${Icons.trash(18)}<span>${escapeHtml(t('selDelete'))}</span></button>
  `;

  const ids = Array.from(state.selectedIds);
  const selectedItems = state.allItems.filter((i) => state.selectedIds.has(i.id));

  bar.querySelector('[data-sel="move"]').addEventListener('click', () => openFolderPickerSheet(ids, 'move'));
  bar.querySelector('[data-sel="rename"]').addEventListener('click', () => openBatchRenameSheet(selectedItems));
  bar.querySelector('[data-sel="zip"]').addEventListener('click', () => handleCompressZip(ids));
  bar.querySelector('[data-sel="tag"]').addEventListener('click', () => openTagPickerSheet(ids));
  bar.querySelector('[data-sel="share"]').addEventListener('click', () => handleShareItems(selectedItems));
  bar.querySelector('[data-sel="trash"]').addEventListener('click', async () => {
    await Storage.trashItems(ids);
    showToast(t('toastTrashed', ids.length), 'success');
    exitSelectMode();
    await refreshData();
  });
}

function renderBottomTabs() {
  const trashCount = state.stats?.trashCount || 0;
  const tabs = [
    { id: 'files',  label: t('tabFiles'),  icon: Icons.folder(20) },
    { id: 'recent', label: t('tabRecent'), icon: Icons.clock(20) },
    { id: 'tools',  label: t('tabTools'),  icon: Icons.wrench(20) },
    { id: 'manage', label: t('tabManage'), icon: Icons.sliders(20), badge: trashCount },
  ];
  const el = document.getElementById('bottom-tabs-inner');
  el.innerHTML = tabs.map((tb) => `
    <button type="button" class="tab-btn ${state.tab === tb.id ? 'active' : ''}" data-tab="${tb.id}">
      ${tb.icon}
      <span>${escapeHtml(tb.label)}</span>
      ${tb.badge > 0 ? `<span class="tab-badge">${tb.badge > 99 ? '99+' : tb.badge}</span>` : ''}
    </button>
  `).join('');

  el.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectMode = false;
      state.selectedIds.clear();
      state.tab = btn.dataset.tab;
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  });
}

// ==========================================================================
// Core User Flows & Sheets
// ==========================================================================

function triggerFileInput(id) {
  const input = document.getElementById(id);
  if (input) {
    input.value = '';
    input.click();
  }
}

function openAddActionSheet() {
  openActionSheet(t('qaImport'), [
    [
      { label: t('importFilesBtn'), icon: Icons.upload(18), onClick: () => triggerFileInput('input-files') },
      { label: t('qaPhotos'), icon: Icons.image(18), onClick: () => triggerFileInput('input-media') },
      { label: t('importFolderBtn'), icon: Icons.folder(18), onClick: () => triggerFileInput('input-folder') },
    ],
    [
      { label: t('qaFolder'), icon: Icons.folderPlus(18), onClick: handleCreateFolder },
      { label: t('qaNote') + ' (.md / .txt / .json)', icon: Icons.notePlus(18), onClick: () => openTextEditorSheet(null) },
    ],
  ]);
}

function openSortSheet() {
  const opts = [
    { id: 'date', label: t('sortDate') },
    { id: 'name', label: t('sortName') },
    { id: 'size', label: t('sortSize') },
    { id: 'type', label: t('sortType') },
  ];
  openActionSheet(
    getLang() === 'vi' ? 'Sắp xếp theo' : 'Sort By',
    [opts.map((o) => ({
      label: o.label + (state.sortBy === o.id ? ' ✓' : ''),
      icon: Icons.sort(17),
      onClick: () => {
        state.sortBy = o.id;
        try { localStorage.setItem('fh_sort', o.id); } catch {}
        render();
      },
    }))]
  );
}

function openItemActionSheet(item) {
  const cat = getFileCategory(item);
  const isZip = getExtension(item.name) === 'zip';
  const isImg = cat === 'image';
  const editable = isEditableText(item);

  const primaryGroup = [];
  if (item.type === 'file') {
    primaryGroup.push({ label: t('actOpen'), icon: Icons.eye(18), onClick: () => openItemPreview(item) });
    if (editable) {
      primaryGroup.push({ label: t('actEdit'), icon: Icons.edit(18), onClick: () => openTextEditorSheet(item) });
    }
    if (isZip) {
      primaryGroup.push({ label: t('actInspectZip'), icon: Icons.archive(18), onClick: () => openZipInspectorSheet(item) });
    }
    if (isImg) {
      primaryGroup.push({ label: t('actOptimizeImg'), icon: Icons.sparkles(18), onClick: () => openImageOptimizerSheet(item) });
    }
    primaryGroup.push({ label: t('actShare'), icon: Icons.share(18), onClick: () => handleShareItems([item]) });
    primaryGroup.push({ label: t('actDownload'), icon: Icons.download(18), onClick: () => handleShareItems([item], true) });
  } else {
    primaryGroup.push({
      label: t('actOpen'),
      icon: Icons.folder(18),
      onClick: () => { state.tab = 'files'; state.currentFolderId = item.id; render(); },
    });
  }

  const orgGroup = [
    { label: t('actRename'), icon: Icons.edit(18), onClick: () => handleRenameSingle(item) },
    { label: item.starred ? t('actUnstar') : t('actStar'), icon: Icons.star(18, item.starred), onClick: () => handleToggleStar(item) },
    { label: t('actTags'), icon: Icons.tag(18), onClick: () => openTagPickerSheet([item.id], item.tags || []) },
    { label: t('actMove'), icon: Icons.move(18), onClick: () => openFolderPickerSheet([item.id], 'move') },
    { label: t('actCopy'), icon: Icons.copy(18), onClick: () => openFolderPickerSheet([item.id], 'copy') },
    { label: t('actZip'), icon: Icons.archive(18), onClick: () => handleCompressZip([item.id], item.name) },
    { label: t('actInfo'), icon: Icons.info(18), onClick: () => openItemInfoSheet(item) },
  ];

  const dangerGroup = [
    {
      label: t('actTrash'),
      icon: Icons.trash(18),
      danger: true,
      onClick: async () => {
        await Storage.trashItems([item.id]);
        showToast(t('toastTrashed', 1), 'success');
        await refreshData();
      },
    },
  ];

  openActionSheet(item.name, [primaryGroup, orgGroup, dangerGroup]);
}

async function handleCreateFolder() {
  const name = await openPromptSheet({
    title: t('qaFolder'),
    label: getLang() === 'vi' ? 'Tên thư mục' : 'Folder Name',
    placeholder: getLang() === 'vi' ? 'Ví dụ: Hóa đơn 2026' : 'e.g. Invoices 2026',
    confirmText: t('create'),
  });
  if (!name) return;
  await Storage.createFolder(name, state.currentFolderId);
  showToast(t('toastFolderCreated'), 'success');
  await refreshData();
}

async function handleRenameSingle(item) {
  const newName = await openPromptSheet({
    title: t('actRename'),
    label: getLang() === 'vi' ? 'Tên mới' : 'New Name',
    value: item.name,
    confirmText: t('save'),
  });
  if (!newName || newName === item.name) return;
  await Storage.renameItem(item.id, newName);
  showToast(t('toastRenamed'), 'success');
  await refreshData();
}

async function handleToggleStar(item) {
  await Storage.toggleStar(item.id);
  await refreshData();
}

async function handleShareItems(items, forceDownload = false) {
  const fileItems = items.filter((i) => i.type === 'file');
  if (fileItems.length === 0) {
    await handleCompressZip(items.map((i) => i.id));
    return;
  }
  const files = [];
  for (const it of fileItems) {
    const blob = await Storage.getBlob(it);
    if (blob) {
      files.push(new File([blob], it.name, { type: it.mimeType || blob.type || 'application/octet-stream' }));
    }
  }
  const res = await shareOrDownloadFiles(files, { forceDownload });
  if (res === 'downloaded') {
    showToast(getLang() === 'vi' ? `Đã tải xuống ${files.length} tệp` : `Downloaded ${files.length} file(s)`, 'success');
  }
}

async function handleCompressZip(ids, suggestedBase = '') {
  if (!ids || ids.length === 0) return;
  try {
    const entries = await Storage.collectZipEntries(ids);
    if (entries.length === 0) return;
    const base = suggestedBase
      ? splitFilename(suggestedBase).base
      : `Archive-${new Date().toISOString().slice(0, 10)}`;
    const zipName = `${base}.zip`;
    const zipBlob = await createZipBlob(entries);
    await Storage.saveFileBlob({
      name: zipName,
      blob: zipBlob,
      parentId: state.currentFolderId,
      mimeType: 'application/zip',
    });
    showToast(t('toastZipCreated', zipName), 'success');
    exitSelectMode();
    await refreshData();
  } catch (err) {
    showToast(err.message || 'ZIP failed', 'error');
  }
}

async function handleFullBackupZip() {
  const active = state.allItems.filter((i) => !i.trashed);
  if (active.length === 0) {
    showToast(getLang() === 'vi' ? 'Kho tệp đang trống' : 'Vault is empty');
    return;
  }
  try {
    const entries = await Storage.collectZipEntries([]);
    const zipBlob = await createZipBlob(entries);
    const name = `FilesHelper-Backup-${new Date().toISOString().slice(0, 10)}.zip`;
    const file = new File([zipBlob], name, { type: 'application/zip' });
    await shareOrDownloadFiles([file]);
    showToast(t('toastZipCreated', name), 'success');
  } catch (err) {
    showToast(err.message || 'Backup failed', 'error');
  }
}

async function handleLoadDemo() {
  await Storage.seedDemoWorkspace();
  showToast(t('toastDemoLoaded'), 'success');
  state.tab = 'files';
  state.currentFolderId = null;
  await refreshData();
}

// ==========================================================================
// Preview / Quick Look Modal (With Native Multi-Page PDF Canvas Viewer!)
// ==========================================================================

async function openItemPreview(item) {
  const cat = getFileCategory(item);
  if (getExtension(item.name) === 'zip') {
    openZipInspectorSheet(item);
    return;
  }
  if (isEditableText(item)) {
    openTextEditorSheet(item);
    return;
  }

  const blob = await Storage.getBlob(item);
  if (!blob) {
    showToast('File data unavailable', 'error');
    return;
  }
  const url = URL.createObjectURL(blob);
  let cleanupPdf = null;

  let stageHtml = '';
  if (cat === 'image') {
    stageHtml = `<div class="preview-stage"><img src="${url}" alt="${escapeHtml(item.name)}" /></div>`;
  } else if (cat === 'video') {
    stageHtml = `
      <div class="preview-stage"><video id="fh-media-el" src="${url}" controls playsinline></video></div>
      <div class="speed-row" style="justify-content:center;margin-bottom:10px;">
        ${[0.75, 1, 1.25, 1.5, 2].map((sp) => `<button type="button" class="mini-btn ${sp === 1 ? 'active' : ''}" data-speed="${sp}">${sp}x</button>`).join('')}
      </div>
    `;
  } else if (cat === 'audio') {
    stageHtml = `
      <div class="preview-stage">
        <div class="preview-audio-box">
          <div class="file-thumb audio" style="width:64px;height:64px;border-radius:16px;">${Icons.audio(32)}</div>
          <audio id="fh-media-el" src="${url}" controls></audio>
          <div class="speed-row">
            ${[0.75, 1, 1.25, 1.5, 2].map((sp) => `<button type="button" class="mini-btn ${sp === 1 ? 'active' : ''}" data-speed="${sp}">${sp}x</button>`).join('')}
          </div>
        </div>
      </div>
    `;
  } else if (cat === 'pdf') {
    stageHtml = `
      <div class="pdf-viewer-stage" id="fh-pdf-stage">
        <div style="padding:36px 16px;color:var(--text-secondary);font-size:13.5px;">
          ${escapeHtml(getLang() === 'vi' ? 'Đang kết xuất trang PDF...' : 'Rendering PDF pages...')}
        </div>
      </div>
    `;
  } else {
    stageHtml = `
      <div class="preview-stage" style="flex-direction:column;gap:10px;padding:28px;">
        <div class="file-thumb ${cat}" style="width:60px;height:60px;border-radius:15px;">${categoryIcon(cat, 30)}</div>
        <div style="font-weight:600;color:var(--text-secondary);">${escapeHtml(item.mimeType || 'Binary File')}</div>
      </div>
    `;
  }

  openSheet({
    title: item.name,
    large: true,
    bodyHtml: `
      ${stageHtml}
      <div class="meta-grid">
        <div class="meta-box"><div class="meta-k">${escapeHtml(t('sortSize'))}</div><div class="meta-v">${escapeHtml(formatBytes(item.size))}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(cat === 'pdf' ? (getLang() === 'vi' ? 'Số trang' : 'Pages') : 'MIME')}</div><div class="meta-v" id="prev-meta-right">${escapeHtml(item.mimeType || '—')}</div></div>
      </div>
    `,
    footerHtml: `
      ${cat === 'image' ? `<button type="button" class="btn btn-secondary" id="prev-opt">${Icons.sparkles(16)} ${escapeHtml(getLang() === 'vi' ? 'Nén ảnh' : 'Optimize')}</button>` : ''}
      <button type="button" class="btn btn-primary" id="prev-share">${Icons.share(16)} ${escapeHtml(t('actShare'))}</button>
    `,
    onClose: () => {
      if (typeof cleanupPdf === 'function') cleanupPdf();
      URL.revokeObjectURL(url);
    },
    onMount(backdrop, close) {
      backdrop.querySelectorAll('[data-speed]').forEach((b) => {
        b.addEventListener('click', () => {
          const media = backdrop.querySelector('#fh-media-el');
          if (media) media.playbackRate = Number(b.dataset.speed);
          backdrop.querySelectorAll('[data-speed]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
        });
      });
      backdrop.querySelector('#prev-share')?.addEventListener('click', () => handleShareItems([item]));
      backdrop.querySelector('#prev-opt')?.addEventListener('click', () => {
        close();
        setTimeout(() => openImageOptimizerSheet(item), 120);
      });

      if (cat === 'pdf') {
        const pdfStage = backdrop.querySelector('#fh-pdf-stage');
        const pageMeta = backdrop.querySelector('#prev-meta-right');
        Thumbnails.renderPdfViewer(blob, pdfStage, pageMeta)
          .then((fn) => { cleanupPdf = fn; })
          .catch(() => {
            pdfStage.innerHTML = `<iframe src="${url}" style="width:100%;height:60dvh;border:none;background:#fff;" title="${escapeHtml(item.name)}"></iframe>`;
          });
      }
    },
  });
}

// ==========================================================================
// Inline Text / Markdown / JSON Editor
// ==========================================================================

async function openTextEditorSheet(existingItem) {
  let content = '';
  if (existingItem) {
    const blob = await Storage.getBlob(existingItem);
    content = blob ? await blob.text() : '';
  }

  const defaultName = existingItem ? existingItem.name : `Ghi-chu-${new Date().toISOString().slice(0, 10)}.md`;
  let previewMode = existingItem && getExtension(existingItem.name) === 'md';

  openSheet({
    title: existingItem ? existingItem.name : t('qaNote'),
    large: true,
    bodyHtml: `
      ${!existingItem ? `
        <div class="field-group">
          <label class="field-label" for="ed-filename">${escapeHtml(getLang() === 'vi' ? 'Tên tệp (ví dụ: note.md, data.json, script.txt)' : 'Filename (e.g. note.md, data.json, script.txt)')}</label>
          <input id="ed-filename" class="field-input" type="text" value="${escapeHtml(defaultName)}" autocomplete="off" autocorrect="off" />
        </div>
      ` : ''}

      <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">
        <button type="button" class="mini-btn ${!previewMode ? 'active' : ''}" id="ed-tab-edit">${escapeHtml(getLang() === 'vi' ? 'Soạn thảo' : 'Edit')}</button>
        <button type="button" class="mini-btn ${previewMode ? 'active' : ''}" id="ed-tab-md">Markdown Preview</button>
        <button type="button" class="mini-btn" id="ed-btn-json">{ } Format JSON</button>
        <span id="ed-counter" style="margin-left:auto;font-size:11.5px;color:var(--text-tertiary);align-self:center;"></span>
      </div>

      <textarea id="ed-textarea" class="field-textarea" style="${previewMode ? 'display:none;' : ''}" spellcheck="false">${escapeHtml(content)}</textarea>
      <div id="ed-md-view" class="markdown-preview" style="${previewMode ? '' : 'display:none;'}"></div>
    `,
    footerHtml: `
      ${existingItem ? `<button type="button" class="btn btn-secondary" id="ed-share">${Icons.share(16)} ${escapeHtml(t('selShare'))}</button>` : ''}
      <button type="button" class="btn btn-primary" id="ed-save">${escapeHtml(t('save'))}</button>
    `,
    onMount(backdrop, close) {
      const ta = backdrop.querySelector('#ed-textarea');
      const mdView = backdrop.querySelector('#ed-md-view');
      const counter = backdrop.querySelector('#ed-counter');
      const btnEdit = backdrop.querySelector('#ed-tab-edit');
      const btnMd = backdrop.querySelector('#ed-tab-md');

      const updateMeta = () => {
        const lines = ta.value ? ta.value.split('\n').length : 0;
        counter.textContent = `${lines} ln • ${ta.value.length} ch`;
      };
      const syncMode = () => {
        ta.style.display = previewMode ? 'none' : '';
        mdView.style.display = previewMode ? '' : 'none';
        btnEdit.classList.toggle('active', !previewMode);
        btnMd.classList.toggle('active', previewMode);
        if (previewMode) mdView.innerHTML = renderMarkdownSafe(ta.value);
      };
      ta.addEventListener('input', updateMeta);
      updateMeta();
      syncMode();

      btnEdit.addEventListener('click', () => { previewMode = false; syncMode(); ta.focus(); });
      btnMd.addEventListener('click', () => { previewMode = true; syncMode(); });

      backdrop.querySelector('#ed-btn-json').addEventListener('click', () => {
        try {
          const parsed = JSON.parse(ta.value);
          ta.value = JSON.stringify(parsed, null, 2);
          previewMode = false;
          syncMode();
          updateMeta();
          showToast('JSON formatted ✓', 'success');
        } catch (err) {
          showToast(`JSON Error: ${err.message}`, 'error');
        }
      });

      backdrop.querySelector('#ed-share')?.addEventListener('click', () => handleShareItems([existingItem]));

      backdrop.querySelector('#ed-save').addEventListener('click', async () => {
        if (existingItem) {
          await Storage.updateFileContent(existingItem.id, ta.value);
        } else {
          const fname = (backdrop.querySelector('#ed-filename')?.value || '').trim() || defaultName;
          await Storage.createTextFile(fname, ta.value, state.currentFolderId);
        }
        showToast(t('toastFileSaved'), 'success');
        close();
        await refreshData();
      });
    },
  });
}

// ==========================================================================
// ZIP Inspector & Selective Extractor
// ==========================================================================

async function openZipInspectorSheet(item) {
  const blob = await Storage.getBlob(item);
  if (!blob) return;
  let parsed;
  try {
    parsed = await parseZip(blob);
  } catch (err) {
    showToast(err.message || 'Cannot read ZIP', 'error');
    return;
  }
  const files = parsed.entries.filter((e) => !e.isDir);

  openSheet({
    title: `ZIP: ${item.name}`,
    large: true,
    bodyHtml: `
      <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:8px;">
        ${escapeHtml(t('itemsCount', files.length))} • ${escapeHtml(formatBytes(item.size))}
      </div>
      <div class="ios-card">
        ${files.length === 0 ? `<div style="padding:16px;text-align:center;color:var(--text-secondary);">Empty archive</div>` : files.map((entry, idx) => `
          <div class="file-row" style="min-height:48px;">
            <div class="file-info">
              <div class="file-name" style="font-size:13.5px;">${escapeHtml(entry.path)}</div>
              <div class="file-sub">${escapeHtml(formatBytes(entry.uncompressedSize))} (${entry.method === 8 ? 'DEFLATE' : 'STORE'})</div>
            </div>
            <button type="button" class="pill-btn" data-extract-idx="${idx}" style="height:28px;font-size:11.5px;">
              ${escapeHtml(getLang() === 'vi' ? 'Giải nén' : 'Extract')}
            </button>
          </div>
        `).join('')}
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="zip-share">${Icons.share(16)} ${escapeHtml(t('selShare'))}</button>
      <button type="button" class="btn btn-primary" id="zip-extract-all">${escapeHtml(getLang() === 'vi' ? 'Giải nén tất cả' : 'Extract All')}</button>
    `,
    onMount(backdrop, close) {
      backdrop.querySelector('#zip-share').addEventListener('click', () => handleShareItems([item]));

      backdrop.querySelectorAll('[data-extract-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const entry = files[Number(btn.dataset.extractIdx)];
          try {
            const raw = await extractZipEntry(parsed, entry);
            const baseName = entry.path.split('/').pop() || 'extracted';
            await Storage.saveFileBlob({
              name: baseName,
              blob: new Blob([raw], { type: Storage.guessMime(baseName) }),
              parentId: item.parentId ?? state.currentFolderId,
            });
            showToast(t('toastExtracted', 1), 'success');
            await refreshData();
          } catch (err) {
            showToast(err.message || 'Extract failed', 'error');
          }
        });
      });

      backdrop.querySelector('#zip-extract-all').addEventListener('click', async () => {
        try {
          const folderName = splitFilename(item.name).base || 'Extracted';
          const rootFolder = await Storage.createFolder(folderName, item.parentId ?? state.currentFolderId);
          const subMap = new Map();
          let count = 0;

          for (const entry of files) {
            const parts = entry.path.split('/').filter(Boolean);
            const filename = parts.pop();
            if (!filename) continue;
            let parentId = rootFolder.id;
            let accPath = '';
            for (const dirName of parts) {
              accPath += '/' + dirName;
              if (!subMap.has(accPath)) {
                const sub = await Storage.createFolder(dirName, parentId);
                subMap.set(accPath, sub.id);
              }
              parentId = subMap.get(accPath);
            }
            const raw = await extractZipEntry(parsed, entry);
            await Storage.saveFileBlob({
              name: filename,
              blob: new Blob([raw], { type: Storage.guessMime(filename) }),
              parentId,
            });
            count++;
          }
          showToast(t('toastExtracted', count), 'success');
          close();
          await refreshData();
        } catch (err) {
          showToast(err.message || 'Extract failed', 'error');
        }
      });
    },
  });
}

// ==========================================================================
// Batch Rename Sheet (Live Preview)
// ==========================================================================

function openBatchRenameSheet(items) {
  if (!items || items.length === 0) {
    showToast(getLang() === 'vi' ? 'Chưa có tệp nào để đổi tên' : 'No items to rename');
    return;
  }

  openSheet({
    title: `${t('actBatchRename')} (${items.length})`,
    large: true,
    bodyHtml: `
      <div class="field-row">
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Tiền tố (Prefix)' : 'Prefix')}</label>
          <input id="br-prefix" class="field-input" type="text" placeholder="IMG_" />
        </div>
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Hậu tố (Suffix)' : 'Suffix')}</label>
          <input id="br-suffix" class="field-input" type="text" placeholder="_final" />
        </div>
      </div>

      <div class="field-row">
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Tìm chuỗi' : 'Find')}</label>
          <input id="br-find" class="field-input" type="text" placeholder="IMG" />
        </div>
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Thay bằng' : 'Replace with')}</label>
          <input id="br-replace" class="field-input" type="text" placeholder="Photo" />
        </div>
      </div>

      <div class="field-row">
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Kiểu chữ' : 'Letter Case')}</label>
          <select id="br-case" class="field-select">
            <option value="none">${escapeHtml(getLang() === 'vi' ? 'Giữ nguyên' : 'Keep original')}</option>
            <option value="slug">slug-khong-dau</option>
            <option value="lower">lowercase</option>
            <option value="upper">UPPERCASE</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Tùy chọn nhanh' : 'Quick Options')}</label>
          <div style="display:flex;flex-direction:column;gap:5px;padding-top:3px;font-size:13px;">
            <label style="display:flex;align-items:center;gap:7px;"><input id="br-num" type="checkbox" /> ${escapeHtml(getLang() === 'vi' ? 'Đánh số _001, _002' : 'Numbering _001, _002')}</label>
            <label style="display:flex;align-items:center;gap:7px;"><input id="br-date" type="checkbox" /> ${escapeHtml(getLang() === 'vi' ? 'Thêm ngày hôm nay' : 'Add today date')}</label>
          </div>
        </div>
      </div>

      <div class="field-label">${escapeHtml(getLang() === 'vi' ? 'Xem trước kết quả:' : 'Live Preview:')}</div>
      <div id="br-preview" class="preview-diff-list"></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" id="br-apply">${escapeHtml(t('apply'))}</button>
    `,
    onMount(backdrop, close) {
      let currentPairs = [];
      const readOpts = () => ({
        prefix: backdrop.querySelector('#br-prefix').value,
        suffix: backdrop.querySelector('#br-suffix').value,
        find: backdrop.querySelector('#br-find').value,
        replace: backdrop.querySelector('#br-replace').value,
        caseMode: backdrop.querySelector('#br-case').value,
        useNumbering: backdrop.querySelector('#br-num').checked,
        datePrefix: backdrop.querySelector('#br-date').checked,
      });

      const updatePreview = () => {
        currentPairs = computeBatchRename(items, readOpts());
        backdrop.querySelector('#br-preview').innerHTML = currentPairs.map((p) => `
          <div class="preview-diff-item">
            <div class="diff-old">${escapeHtml(p.oldName)}</div>
            <div class="diff-new">${escapeHtml(p.newName)}</div>
          </div>
        `).join('');
      };

      ['#br-prefix', '#br-suffix', '#br-find', '#br-replace', '#br-case', '#br-num', '#br-date'].forEach((sel) => {
        backdrop.querySelector(sel).addEventListener('input', updatePreview);
        backdrop.querySelector(sel).addEventListener('change', updatePreview);
      });
      updatePreview();

      backdrop.querySelector('#br-apply').addEventListener('click', async () => {
        const changed = currentPairs.filter((p) => p.changed);
        if (changed.length === 0) {
          close();
          return;
        }
        const n = await Storage.applyBatchRename(changed);
        showToast(t('toastBatchRenamed', n), 'success');
        exitSelectMode();
        close();
        await refreshData();
      });
    },
  });
}

// ==========================================================================
// Duplicate Finder (SHA-256) & Large Files Inspector
// ==========================================================================

async function openDuplicateFinderSheet() {
  const groups = await Storage.findDuplicates();
  if (groups.length === 0) {
    showToast(t('toastNoDuplicates'), 'success');
    return;
  }
  const totalReclaim = groups.reduce((s, g) => s + g.reclaimable, 0);

  openSheet({
    title: t('toolDupTitle'),
    large: true,
    bodyHtml: `
      <div class="info-callout" style="margin-top:0;margin-bottom:10px;">
        ${escapeHtml(getLang() === 'vi'
          ? `Tìm thấy ${groups.length} nhóm tệp trùng lặp hoàn toàn. Có thể giải phóng ${formatBytes(totalReclaim)}.`
          : `Found ${groups.length} exact duplicate group(s). Reclaimable space: ${formatBytes(totalReclaim)}.`)}
      </div>
      ${groups.map((g, gi) => `
        <div class="ios-card" style="margin-bottom:10px;">
          <div style="padding:8px 12px;background:#F8FAFC;border-bottom:1px solid var(--divider);font-size:12px;font-weight:700;color:var(--text-secondary);">
            #${gi + 1} • ${escapeHtml(formatBytes(g.size))} × ${g.files.length} • <span class="mono">${escapeHtml(g.sha256.slice(0, 12))}</span>
          </div>
          ${g.files.map((f, fi) => `
            <div class="file-row" style="min-height:50px;">
              <div class="file-info">
                <div class="file-name" style="font-size:14px;">${escapeHtml(f.name)}</div>
                <div class="file-sub">${fi === 0 ? `<strong style="color:var(--success);">${escapeHtml(getLang() === 'vi' ? 'Bản gốc mới nhất' : 'Keep newest')}</strong>` : escapeHtml(getLang() === 'vi' ? 'Bản sao dư thừa' : 'Duplicate copy')} • ${escapeHtml(formatDate(f.updatedAt))}</div>
              </div>
              ${fi > 0 ? `<button type="button" class="pill-btn danger" data-dup-trash="${f.id}" style="height:28px;font-size:11.5px;">${escapeHtml(t('selDelete'))}</button>` : ''}
            </div>
          `).join('')}
        </div>
      `).join('')}
    `,
    footerHtml: `
      <button type="button" class="btn btn-danger" id="dup-clean-all">${escapeHtml(getLang() === 'vi' ? `Dọn tất cả bản sao (${formatBytes(totalReclaim)})` : `Trash All Duplicates (${formatBytes(totalReclaim)})`)}</button>
    `,
    onMount(backdrop, close) {
      backdrop.querySelectorAll('[data-dup-trash]').forEach((b) => {
        b.addEventListener('click', async () => {
          await Storage.trashItems([b.dataset.dupTrash]);
          showToast(t('toastTrashed', 1), 'success');
          close();
          await refreshData();
        });
      });
      backdrop.querySelector('#dup-clean-all').addEventListener('click', async () => {
        const idsToTrash = [];
        for (const g of groups) {
          for (let i = 1; i < g.files.length; i++) idsToTrash.push(g.files[i].id);
        }
        await Storage.trashItems(idsToTrash);
        showToast(t('toastTrashed', idsToTrash.length), 'success');
        close();
        await refreshData();
      });
    },
  });
}

function openLargeFilesSheet() {
  const biggest = state.allItems
    .filter((i) => !i.trashed && i.type === 'file')
    .sort((a, b) => (b.size || 0) - (a.size || 0))
    .slice(0, 25);

  openSheet({
    title: t('toolBigTitle'),
    large: true,
    bodyHtml: biggest.length === 0
      ? `<div style="padding:20px;text-align:center;color:var(--text-secondary);">${escapeHtml(t('emptyFolderTitle'))}</div>`
      : `<div class="ios-card">${biggest.map((f) => {
          const cat = getFileCategory(f);
          const thumb = Thumbnails.getCachedThumbSync(f);
          return `
            <div class="file-row" data-big-open="${f.id}">
              <div class="file-thumb ${cat}" data-thumb-id="${f.id}" data-thumb-kind="list">${renderThumbInner(f, cat, thumb, false)}</div>
              <div class="file-info">
                <div class="file-name">${escapeHtml(f.name)}</div>
                <div class="file-sub"><strong>${escapeHtml(formatBytes(f.size))}</strong> • ${escapeHtml(formatDate(f.updatedAt))}</div>
              </div>
              <button type="button" class="pill-btn danger" data-big-trash="${f.id}" style="height:28px;font-size:11.5px;">${escapeHtml(t('selDelete'))}</button>
            </div>
          `;
        }).join('')}</div>`,
    onMount(backdrop, close) {
      hydrateThumbnails(biggest);
      backdrop.querySelectorAll('[data-big-open]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-big-trash]')) return;
          const item = state.allItems.find((i) => i.id === row.dataset.bigOpen);
          if (item) { close(); setTimeout(() => openItemPreview(item), 120); }
        });
      });
      backdrop.querySelectorAll('[data-big-trash]').forEach((b) => {
        b.addEventListener('click', async () => {
          await Storage.trashItems([b.dataset.bigTrash]);
          showToast(t('toastTrashed', 1), 'success');
          close();
          await refreshData();
        });
      });
    },
  });
}

// ==========================================================================
// Image Optimizer & Format Converter
// ==========================================================================

function openImagePickerForOptimizer() {
  const images = state.allItems.filter((i) => !i.trashed && i.type === 'file' && getFileCategory(i) === 'image');
  if (images.length === 0) {
    showToast(getLang() === 'vi' ? 'Hãy nhập ít nhất 1 ảnh vào kho tệp trước' : 'Import an image first');
    return;
  }
  openSheet({
    title: t('toolImgTitle'),
    bodyHtml: `
      <div class="ios-card">
        ${images.map((img) => {
          const thumb = Thumbnails.getCachedThumbSync(img);
          return `
            <button type="button" class="setting-row" data-pick-img="${img.id}">
              <div class="setting-left">
                <div class="file-thumb image" data-thumb-id="${img.id}" data-thumb-kind="list">${renderThumbInner(img, 'image', thumb, false)}</div>
                <div>
                  <div class="setting-title">${escapeHtml(img.name)}</div>
                  <div class="setting-sub">${escapeHtml(formatBytes(img.size))}</div>
                </div>
              </div>
              <div class="setting-right">${Icons.chevronRight(15)}</div>
            </button>
          `;
        }).join('')}
      </div>
    `,
    onMount(backdrop, close) {
      hydrateThumbnails(images);
      backdrop.querySelectorAll('[data-pick-img]').forEach((b) => {
        b.addEventListener('click', () => {
          const item = images.find((x) => x.id === b.dataset.pickImg);
          close();
          if (item) setTimeout(() => openImageOptimizerSheet(item), 120);
        });
      });
    },
  });
}

function openImageOptimizerSheet(item) {
  openSheet({
    title: t('actOptimizeImg'),
    bodyHtml: `
      <div class="meta-box" style="margin-bottom:12px;">
        <div class="meta-k">${escapeHtml(item.name)}</div>
        <div class="meta-v">${escapeHtml(getLang() === 'vi' ? 'Dung lượng gốc:' : 'Original size:')} ${escapeHtml(formatBytes(item.size))}</div>
      </div>

      <div class="field-group">
        <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Định dạng xuất' : 'Output Format')}</label>
        <select id="opt-format" class="field-select">
          <option value="image/jpeg">JPEG (.jpg) — ${escapeHtml(getLang() === 'vi' ? 'Nhẹ nhất cho ảnh chụp' : 'Smallest for photos')}</option>
          <option value="image/webp">WebP (.webp) — ${escapeHtml(getLang() === 'vi' ? 'Hiện đại & sắc nét' : 'Modern & crisp')}</option>
          <option value="image/png">PNG (.png) — ${escapeHtml(getLang() === 'vi' ? 'Giữ nền trong suốt' : 'Lossless / Transparent')}</option>
        </select>
      </div>

      <div class="field-group">
        <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Kích thước cạnh tối đa' : 'Max Dimension')}</label>
        <select id="opt-dim" class="field-select">
          <option value="0">${escapeHtml(getLang() === 'vi' ? 'Giữ nguyên độ phân giải gốc' : 'Keep original resolution')}</option>
          <option value="2048">2048 px (Full HD+)</option>
          <option value="1280" selected>1280 px (${escapeHtml(getLang() === 'vi' ? 'Tối ưu gửi Zalo/Web' : 'Great for sharing')})</option>
          <option value="800">800 px (${escapeHtml(getLang() === 'vi' ? 'Siêu nhẹ' : 'Compact')})</option>
        </select>
      </div>

      <div class="field-group">
        <label class="field-label">${escapeHtml(getLang() === 'vi' ? 'Chất lượng nén' : 'Quality')}: <strong id="opt-q-val">82%</strong></label>
        <div class="range-row">
          <input id="opt-quality" type="range" min="30" max="98" value="82" />
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" id="opt-run">${escapeHtml(getLang() === 'vi' ? 'Lưu bản tối ưu' : 'Save Optimized Copy')}</button>
    `,
    onMount(backdrop, close) {
      const qSlider = backdrop.querySelector('#opt-quality');
      const qLabel = backdrop.querySelector('#opt-q-val');
      qSlider.addEventListener('input', () => { qLabel.textContent = `${qSlider.value}%`; });

      backdrop.querySelector('#opt-run').addEventListener('click', async () => {
        try {
          const blob = await Storage.getBlob(item);
          const format = backdrop.querySelector('#opt-format').value;
          const maxDimension = Number(backdrop.querySelector('#opt-dim').value);
          const quality = Number(qSlider.value) / 100;
          const { blob: outBlob } = await optimizeImageBlob(blob, { format, quality, maxDimension });

          const extMap = { 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/png': '.png' };
          const base = splitFilename(item.name).base;
          const outName = `${base}_opt${extMap[format] || '.jpg'}`;

          await Storage.saveFileBlob({
            name: outName,
            blob: outBlob,
            parentId: item.parentId ?? state.currentFolderId,
            mimeType: format,
          });
          const pct = item.size > 0 ? Math.max(0, Math.round((1 - outBlob.size / item.size) * 100)) : 0;
          showToast(t('toastImageOptimized', pct), 'success');
          close();
          await refreshData();
        } catch (err) {
          showToast(err.message || 'Optimization failed', 'error');
        }
      });
    },
  });
}

// ==========================================================================
// Tag Picker, Folder Picker (Move / Copy), Details & iOS Install Guide
// ==========================================================================

function openTagPickerSheet(ids, initialTags = []) {
  const chosen = new Set(initialTags);
  openSheet({
    title: t('actTags'),
    bodyHtml: `
      <div class="color-picker-row">
        ${COLOR_TAGS.map((tg) => `
          <button type="button" class="color-pill ${chosen.has(tg.id) ? 'selected' : ''}" data-pick-tag="${tg.id}">
            <span class="chip-dot" style="background:${tg.color};width:11px;height:11px;"></span>
            <span>${escapeHtml(getLang() === 'vi' ? tg.vi : tg.en)}</span>
          </button>
        `).join('')}
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" id="tag-save">${escapeHtml(t('save'))}</button>
    `,
    onMount(backdrop, close) {
      backdrop.querySelectorAll('[data-pick-tag]').forEach((b) => {
        b.addEventListener('click', () => {
          const id = b.dataset.pickTag;
          if (chosen.has(id)) chosen.delete(id);
          else chosen.add(id);
          b.classList.toggle('selected', chosen.has(id));
        });
      });
      backdrop.querySelector('#tag-save').addEventListener('click', async () => {
        await Storage.setItemTags(ids, Array.from(chosen));
        showToast(t('save') + ' ✓', 'success');
        exitSelectMode();
        close();
        await refreshData();
      });
    },
  });
}

function openFolderPickerSheet(ids, mode = 'move') {
  const folders = state.allItems
    .filter((i) => !i.trashed && i.type === 'folder' && !ids.includes(i.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  openSheet({
    title: mode === 'move' ? t('actMove') : t('actCopy'),
    bodyHtml: `
      <div class="ios-card">
        <button type="button" class="setting-row" data-dest-folder="">
          <div class="setting-left">
            <div class="file-thumb folder" style="width:34px;height:34px;">${Icons.folder(18)}</div>
            <div class="setting-title">${escapeHtml(t('rootName'))} (/)</div>
          </div>
          <div class="setting-right">${Icons.chevronRight(15)}</div>
        </button>
        ${folders.map((f) => `
          <button type="button" class="setting-row" data-dest-folder="${f.id}">
            <div class="setting-left">
              <div class="file-thumb folder" style="width:34px;height:34px;">${Icons.folder(18)}</div>
              <div class="setting-title">${escapeHtml(f.name)}</div>
            </div>
            <div class="setting-right">${Icons.chevronRight(15)}</div>
          </button>
        `).join('')}
      </div>
    `,
    onMount(backdrop, close) {
      backdrop.querySelectorAll('[data-dest-folder]').forEach((b) => {
        b.addEventListener('click', async () => {
          const targetId = b.dataset.destFolder || null;
          try {
            if (mode === 'move') {
              await Storage.moveItems(ids, targetId);
              showToast(t('toastMoved', ids.length), 'success');
            } else {
              await Storage.copyItems(ids, targetId);
              showToast(t('toastCopied', ids.length), 'success');
            }
            exitSelectMode();
            close();
            await refreshData();
          } catch (err) {
            showToast(err.message || 'Operation failed', 'error');
          }
        });
      });
    },
  });
}

function openItemInfoSheet(item) {
  const thumb = Thumbnails.getCachedThumbSync(item);
  openSheet({
    title: t('actInfo'),
    bodyHtml: `
      <div class="meta-grid">
        <div class="meta-box" style="grid-column:1 / -1;"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Tên mục' : 'Name')}</div><div class="meta-v">${escapeHtml(item.name)}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(t('sortSize'))}</div><div class="meta-v">${escapeHtml(item.type === 'folder' ? t('itemsCount', countFolderChildren(item.id)) : formatBytes(item.size))}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Lưu trữ' : 'Engine')}</div><div class="meta-v">${escapeHtml((item.storageKind || 'idb').toUpperCase())}</div></div>
        ${thumb?.width && thumb?.height ? `<div class="meta-box"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Kích thước' : 'Dimensions')}</div><div class="meta-v">${thumb.width} × ${thumb.height}</div></div>` : ''}
        ${thumb?.duration > 0 ? `<div class="meta-box"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Thời lượng' : 'Duration')}</div><div class="meta-v">${escapeHtml(Thumbnails.formatDuration(thumb.duration))}</div></div>` : ''}
        ${thumb?.pageCount > 0 ? `<div class="meta-box"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Số trang PDF' : 'PDF Pages')}</div><div class="meta-v">${thumb.pageCount}</div></div>` : ''}
        <div class="meta-box"><div class="meta-k">MIME</div><div class="meta-v">${escapeHtml(item.mimeType || item.type)}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(getLang() === 'vi' ? 'Cập nhật' : 'Modified')}</div><div class="meta-v">${escapeHtml(new Date(item.updatedAt).toLocaleString())}</div></div>
        ${item.sha256 ? `<div class="meta-box" style="grid-column:1 / -1;"><div class="meta-k">SHA-256</div><div class="meta-v mono" style="font-size:11.5px;">${escapeHtml(item.sha256)}</div></div>` : ''}
      </div>
    `,
  });
}

function openInstallGuideSheet() {
  const isVi = getLang() === 'vi';
  openSheet({
    title: t('installTitle'),
    bodyHtml: `
      <div class="ios-card" style="padding:14px;">
        <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:10px;font-size:14px;line-height:1.5;color:var(--text-primary);">
          <li>${isVi ? 'Mở trang <strong>fileshelper.github.io</strong> bằng trình duyệt <strong>Safari</strong> trên iPhone.' : 'Open <strong>fileshelper.github.io</strong> in <strong>Safari</strong> on your iPhone.'}</li>
          <li>${isVi ? 'Chạm vào nút <strong>Chia sẻ (Share)</strong> — biểu tượng ô vuông có mũi tên hướng lên ở thanh dưới cùng.' : 'Tap the <strong>Share</strong> button (square with upward arrow) at the bottom bar.'}</li>
          <li>${isVi ? 'Cuộn xuống và chọn <strong>"Thêm vào MH chính" (Add to Home Screen)</strong>.' : 'Scroll down and tap <strong>"Add to Home Screen"</strong>.'}</li>
          <li>${isVi ? 'Nhấn <strong>Thêm (Add)</strong>. Từ giờ bạn có thể mở FilesHelper toàn màn hình, không có thanh địa chỉ và dùng được cả khi tắt mạng!' : 'Tap <strong>Add</strong>. FilesHelper will now launch full-screen with full offline support!'}</li>
        </ol>
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-primary" id="guide-ok">${escapeHtml(t('done'))}</button>`,
    onMount(backdrop, close) {
      backdrop.querySelector('#guide-ok').addEventListener('click', close);
    },
  });
}

// ==========================================================================
// File Input & Drag-and-Drop Wiring + Boot
// ==========================================================================

function setupInputsAndDrop() {
  const handlePicked = async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    if (files.length > 3) {
      showToast(getLang() === 'vi' ? `Đang nhập ${files.length} tệp...` : `Importing ${files.length} files...`, 'default', 2200);
    }
    try {
      const saved = await Storage.importFiles(files, state.currentFolderId);
      if (saved.length > 0) {
        showToast(t('toastImported', saved.length), 'success');
      } else {
        showToast(getLang() === 'vi' ? 'Không thể đọc tệp từ thư mục này' : 'Could not read files from this folder', 'error');
      }
      state.tab = 'files';
      await refreshData();
    } catch (err) {
      showToast(err.message || 'Import error', 'error');
    }
  };

  document.getElementById('input-files')?.addEventListener('change', handlePicked);
  document.getElementById('input-media')?.addEventListener('change', handlePicked);
  document.getElementById('input-folder')?.addEventListener('change', handlePicked);

  const overlay = document.getElementById('drop-overlay');
  let dragDepth = 0;

  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    overlay?.classList.add('visible');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay?.classList.remove('visible');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay?.classList.remove('visible');
    if (e.dataTransfer?.files?.length) {
      const saved = await Storage.importFiles(e.dataTransfer.files, state.currentFolderId);
      showToast(t('toastImported', saved.length), 'success');
      state.tab = 'files';
      await refreshData();
    }
  });
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js', { scope: './' });
    } catch {}
  }
}

async function boot() {
  document.documentElement.lang = getLang();
  await Storage.initStorage();
  setupInputsAndDrop();
  await refreshData();
  registerServiceWorker();
}

boot();
