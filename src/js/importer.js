// ==========================================================================
// FilesHelper — Import controller
// Progress panel, screen wake lock, full drag & drop folder traversal and a
// result report that explains every file that could not be imported.
// ==========================================================================

import { getLang, t, escapeHtml, formatBytes } from './i18n.js';
import * as Storage from './storage.js';
import { showToast, openSheet } from './ui.js';

const L = (vi, en) => (getLang() === 'vi' ? vi : en);

let running = false;

export function isImportRunning() {
  return running;
}

// --------------------------------------------------------------------------
// Drag & drop: walk dropped folders recursively
// --------------------------------------------------------------------------

function readEntriesBatch(reader) {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function readAllEntries(dirEntry) {
  // readEntries() returns at most ~100 entries per call (Chromium): keep reading
  // until an empty batch, otherwise big folders are silently truncated.
  const reader = dirEntry.createReader();
  const all = [];
  for (;;) {
    const batch = await readEntriesBatch(reader);
    if (!batch || batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

function entryToFile(fileEntry) {
  return new Promise((resolve, reject) => fileEntry.file(resolve, reject));
}

async function walkEntry(entry, prefix, out) {
  if (entry.isFile) {
    try {
      const file = await entryToFile(entry);
      out.files.push({ file, path: `${prefix}${file.name}` });
    } catch (err) {
      out.unreadable.push({ path: `${prefix}${entry.name}`, errorName: err?.name || 'NotReadableError', message: String(err?.message || '') });
    }
    return;
  }
  if (entry.isDirectory) {
    const dirPath = `${prefix}${entry.name}`;
    let children = [];
    try {
      children = await readAllEntries(entry);
    } catch (err) {
      out.unreadable.push({ path: `${dirPath}/`, errorName: err?.name || 'NotReadableError', message: String(err?.message || '') });
      return;
    }
    if (children.length === 0) out.emptyDirs.push(dirPath);
    for (const child of children) {
      await walkEntry(child, `${dirPath}/`, out);
    }
  }
}

/**
 * Must be called synchronously inside the `drop` handler: DataTransfer items are
 * only accessible during the event. Returns a promise for the collected files.
 */
export function collectFromDataTransfer(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = items
    .filter((it) => it.kind === 'file')
    .map((it) => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null));

  // No entry API: fall back to the flat file list (folders cannot be expanded)
  if (entries.length === 0 || entries.some((e) => !e)) {
    const files = Array.from(dataTransfer?.files || []).map((file) => ({ file, path: file.name }));
    return Promise.resolve({ files, emptyDirs: [], unreadable: [] });
  }

  return (async () => {
    const out = { files: [], emptyDirs: [], unreadable: [] };
    for (const entry of entries) {
      await walkEntry(entry, '', out);
    }
    return out;
  })();
}

// --------------------------------------------------------------------------
// Progress panel
// --------------------------------------------------------------------------

function createProgressPanel(total, onCancel) {
  const panel = document.createElement('div');
  panel.className = 'import-panel';
  panel.setAttribute('role', 'status');
  panel.innerHTML = `
    <div class="import-panel-row">
      <span class="spinner small"></span>
      <div class="import-panel-text">
        <div class="import-panel-title" id="imp-title">${escapeHtml(L(`Đang nhập 0 / ${total} tệp`, `Importing 0 / ${total} files`))}</div>
        <div class="import-panel-sub" id="imp-sub">${escapeHtml(L('Giữ ứng dụng mở cho tới khi xong', 'Keep the app open until it finishes'))}</div>
      </div>
      <button type="button" class="pill-btn subtle" id="imp-cancel">${escapeHtml(t('cancel'))}</button>
    </div>
    <div class="import-progress"><div class="import-progress-bar" id="imp-bar"></div></div>
  `;
  document.body.appendChild(panel);
  const title = panel.querySelector('#imp-title');
  const sub = panel.querySelector('#imp-sub');
  const bar = panel.querySelector('#imp-bar');
  const cancelBtn = panel.querySelector('#imp-cancel');
  cancelBtn.addEventListener('click', () => {
    cancelBtn.disabled = true;
    cancelBtn.textContent = L('Đang dừng…', 'Stopping…');
    onCancel();
  });

  let lastPaint = 0;
  return {
    update({ done, path, failed }) {
      const now = Date.now();
      if (now - lastPaint < 120 && done < total) return;
      lastPaint = now;
      title.textContent = L(`Đang nhập ${done} / ${total} tệp`, `Importing ${done} / ${total} files`);
      sub.textContent = failed > 0
        ? L(`${failed} tệp lỗi • ${path}`, `${failed} failed • ${path}`)
        : path;
      bar.style.width = `${Math.round((done / Math.max(total, 1)) * 100)}%`;
    },
    remove() {
      panel.remove();
    },
  };
}

async function requestWakeLock() {
  // Long imports on iPhone stop when the screen sleeps; Safari 16.4+ supports this
  try {
    if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
      return await navigator.wakeLock.request('screen');
    }
  } catch {}
  return null;
}

// --------------------------------------------------------------------------
// Result report
// --------------------------------------------------------------------------

function classify(errorName) {
  if (errorName === 'QuotaExceededError') return 'quota';
  if (errorName === 'NotReadableError' || errorName === 'NotFoundError' || errorName === 'SecurityError' || errorName === 'NotAllowedError') return 'unreadable';
  return 'storage';
}

const REASONS = {
  unreadable: {
    vi: ['Không đọc được tệp gốc', 'Trình duyệt không lấy được nội dung tệp. Thường gặp khi tệp chỉ nằm trên đám mây (iCloud Drive, OneDrive, Google Drive) mà chưa tải về máy, hoặc khi đường dẫn quá dài. Hãy mở thư mục đó trong ứng dụng Tệp/Explorer, chọn "Tải về" rồi nhập lại.'],
    en: ['Original file could not be read', 'The browser could not get the file content. This usually happens when the file only lives in the cloud (iCloud Drive, OneDrive, Google Drive) and is not downloaded yet, or the path is too long. Download the folder in Files/Explorer first, then import again.'],
  },
  quota: {
    vi: ['Hết dung lượng lưu trữ', 'Trình duyệt không cho FilesHelper lưu thêm. Hãy dọn thùng rác, xóa tệp lớn hoặc giải phóng bộ nhớ thiết bị rồi thử lại.'],
    en: ['Storage is full', 'The browser refused to store more data for FilesHelper. Empty the Trash, delete large files or free device storage, then retry.'],
  },
  storage: {
    vi: ['Lỗi ghi vào bộ nhớ trình duyệt', 'Ghi dữ liệu bị gián đoạn (thường do ứng dụng bị đưa xuống nền hoặc máy thiếu RAM khi nhập tệp rất lớn). Có thể thử lại.'],
    en: ['Browser storage write failed', 'Writing was interrupted (often because the app went to the background or memory ran low on a very large file). You can retry.'],
  },
};

function reasonText(kind) {
  return REASONS[kind][getLang() === 'vi' ? 'vi' : 'en'];
}

function openReportSheet(report, { browserTotal, unreadable, parentId, onRetryDone }) {
  const failedAll = [
    ...unreadable.map((u) => ({ ...u, file: null })),
    ...report.failed,
  ];
  const groups = { unreadable: [], quota: [], storage: [] };
  for (const f of failedAll) groups[classify(f.errorName)].push(f);
  const retriable = report.failed.filter((f) => f.file && classify(f.errorName) !== 'unreadable');
  const retriableUnreadable = report.failed.filter((f) => f.file && classify(f.errorName) === 'unreadable');
  const retryList = [...retriable, ...retriableUnreadable];
  const importedBytes = report.imported.reduce((s, it) => s + (it.size || 0), 0);

  const groupHtml = Object.entries(groups)
    .filter(([, list]) => list.length > 0)
    .map(([kind, list]) => {
      const [title, desc] = reasonText(kind);
      return `
        <div class="ios-card report-group">
          <div class="report-group-head">
            <span class="report-badge ${kind}">${list.length}</span>
            <span>${escapeHtml(title)}</span>
          </div>
          <p class="report-desc">${escapeHtml(desc)}</p>
          <ul class="report-paths">
            ${list.slice(0, 30).map((f) => {
              const sizeStr = f.file && Number.isFinite(f.file.size) ? ` (${formatBytes(f.file.size)})` : '';
              const errTag = f.errorName ? ` — ${f.errorName}` : '';
              return `<li title="${escapeHtml(`${f.errorName || ''} ${f.message || ''}`)}">${escapeHtml(f.path)}<span style="opacity:.65;font-size:11px;">${escapeHtml(sizeStr + errTag)}</span></li>`;
            }).join('')}
            ${list.length > 30 ? `<li class="more">${escapeHtml(L(`… và ${list.length - 30} tệp khác`, `… and ${list.length - 30} more`))}</li>` : ''}
          </ul>
        </div>
      `;
    }).join('');

  openSheet({
    title: L('Kết quả nhập tệp', 'Import results'),
    large: failedAll.length > 0,
    bodyHtml: `
      <div class="meta-grid report-stats">
        <div class="meta-box"><div class="meta-k">${escapeHtml(L('Đã nhập', 'Imported'))}</div><div class="meta-v">${report.imported.length} / ${browserTotal} • ${escapeHtml(formatBytes(importedBytes))}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(L('Thư mục đã tạo', 'Folders created'))}</div><div class="meta-v">${report.foldersCreated}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(L('Lỗi', 'Failed'))}</div><div class="meta-v" style="color:${failedAll.length ? 'var(--danger)' : 'inherit'};">${failedAll.length}</div></div>
        <div class="meta-box"><div class="meta-k">${escapeHtml(L('Bỏ qua (tệp hệ thống)', 'Skipped (system files)'))}</div><div class="meta-v">${report.skipped.length}</div></div>
      </div>

      ${report.cancelled ? `<div class="info-callout warn">${escapeHtml(L('Bạn đã dừng việc nhập giữa chừng. Các tệp chưa xử lý không được tính là lỗi.', 'You stopped the import. Files not processed yet are not counted as failures.'))}</div>` : ''}

      <div class="info-callout">
        ${escapeHtml(L(
          `Trình duyệt đã chuyển cho FilesHelper ${browserTotal} tệp. Nếu thư mục gốc có nhiều hơn, phần chênh lệch nằm ngoài tầm của ứng dụng: thư mục trống không được trình chọn thư mục gửi lên, và tệp chỉ nằm trên đám mây có thể bị bỏ qua. Mẹo: kéo thả thư mục vào cửa sổ trên máy tính sẽ giữ được cả thư mục trống.`,
          `The browser handed ${browserTotal} files to FilesHelper. If the original folder has more, the difference is outside the app's reach: the folder picker never sends empty folders, and cloud-only files may be left out. Tip: on a computer, dragging the folder into the window also keeps empty folders.`
        ))}
      </div>

      ${groupHtml}
    `,
    footerHtml: `
      ${retryList.length ? `<button type="button" class="btn btn-secondary" id="rep-retry">${escapeHtml(L(`Thử lại ${retryList.length} tệp lỗi`, `Retry ${retryList.length} failed`))}</button>` : ''}
      <button type="button" class="btn btn-primary" id="rep-close">${escapeHtml(t('done'))}</button>
    `,
    onMount(backdrop, close) {
      backdrop.querySelector('#rep-close').addEventListener('click', close);
      backdrop.querySelector('#rep-retry')?.addEventListener('click', () => {
        close();
        const inputs = retryList.map((f) => ({ file: f.file, path: f.path }));
        setTimeout(() => runImport(inputs, parentId, { onDone: onRetryDone }), 150);
      });
    },
  });
}

// --------------------------------------------------------------------------
// Public entry point
// --------------------------------------------------------------------------

/**
 * @param inputs FileList | File[] | {file, path}[]
 * @param parentId destination folder id (null = root)
 * @param options.emptyDirs empty folder paths (drag & drop)
 * @param options.unreadable entries the browser refused to hand over (drag & drop)
 * @param options.onDone called after storage changed (to refresh the UI)
 */
export async function runImport(inputs, parentId, { emptyDirs = [], unreadable = [], onDone = null } = {}) {
  const list = Array.from(inputs || []);
  if (list.length === 0 && emptyDirs.length === 0 && unreadable.length === 0) return null;
  if (running) {
    showToast(L('Đang có một lượt nhập chạy, hãy đợi xong.', 'Another import is still running.'), 'error');
    return null;
  }
  running = true;

  let cancelled = false;
  const browserTotal = list.length + unreadable.length;
  const showPanel = list.length > 3;
  const panel = showPanel ? createProgressPanel(list.length, () => { cancelled = true; }) : null;
  const wakeLock = list.length > 20 ? await requestWakeLock() : null;

  let report = null;
  try {
    report = await Storage.importFiles(list, parentId, {
      emptyDirs,
      onProgress: (p) => panel?.update(p),
      shouldCancel: () => cancelled,
    });
  } catch (err) {
    showToast(err?.message || 'Import error', 'error');
  } finally {
    panel?.remove();
    try { await wakeLock?.release(); } catch {}
    running = false;
  }

  if (typeof onDone === 'function') {
    try { await onDone(report); } catch {}
  }
  if (!report) return null;

  const problems = report.failed.length + unreadable.length;
  if (problems > 0 || report.cancelled || (browserTotal > 0 && report.imported.length === 0 && report.skipped.length < browserTotal)) {
    openReportSheet(report, { browserTotal, unreadable, parentId, onRetryDone: onDone });
  } else if (report.imported.length > 0) {
    const extra = report.foldersCreated > 0
      ? L(` trong ${report.foldersCreated} thư mục`, ` in ${report.foldersCreated} folders`)
      : '';
    showToast(`${t('toastImported', report.imported.length)}${extra}`, 'success');
  } else if (emptyDirs.length > 0) {
    showToast(L('Đã tạo thư mục (không có tệp bên trong)', 'Folders created (no files inside)'), 'success');
  }
  return report;
}
