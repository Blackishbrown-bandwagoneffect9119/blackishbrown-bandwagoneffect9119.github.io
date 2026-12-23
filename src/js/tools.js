// ==========================================================================
// FilesHelper — Power Tools Engine
// Batch Rename, Image Optimizer/Converter, Safe Markdown, iOS Share/Export
// ==========================================================================

import { splitFilename, escapeHtml } from './i18n.js';

/**
 * Compute new names for a batch of items without mutating storage yet.
 */
export function computeBatchRename(items, opts = {}) {
  const {
    prefix = '',
    suffix = '',
    find = '',
    replace = '',
    caseMode = 'none', // none | lower | upper | slug
    useNumbering = false,
    startNum = 1,
    padDigits = 3,
    datePrefix = false,
    preserveExt = true,
  } = opts;

  const today = new Date().toISOString().slice(0, 10);

  return items.map((item, idx) => {
    const isFolder = item.type === 'folder';
    const { base, ext } = (!isFolder && preserveExt)
      ? splitFilename(item.name)
      : { base: item.name, ext: '' };

    let next = base;

    if (find) {
      next = next.split(find).join(replace || '');
    }

    if (caseMode === 'lower') {
      next = next.toLowerCase();
    } else if (caseMode === 'upper') {
      next = next.toUpperCase();
    } else if (caseMode === 'slug') {
      next = next
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd').replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'file';
    }

    const numPart = useNumbering
      ? '_' + String((Number(startNum) || 1) + idx).padStart(Number(padDigits) || 3, '0')
      : '';

    const datePart = datePrefix ? `${today}_` : '';
    const finalExt = caseMode === 'lower' || caseMode === 'slug' ? ext.toLowerCase() : ext;
    const newName = `${datePart}${prefix}${next}${suffix}${numPart}${finalExt}`.trim() || item.name;

    return {
      id: item.id,
      oldName: item.name,
      newName,
      changed: newName !== item.name,
    };
  });
}

/**
 * Compress / convert an image Blob via offscreen Canvas (strips EXIF automatically!)
 */
export async function optimizeImageBlob(blob, { format = 'image/jpeg', quality = 0.82, maxDimension = 1920 } = {}) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = url;
    });

    let { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) {
      w = img.width || 1024;
      h = img.height || 1024;
    }

    if (maxDimension && maxDimension > 0 && (w > maxDimension || h > maxDimension)) {
      const ratio = Math.min(maxDimension / w, maxDimension / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    if (format === 'image/jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);

    const outBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
        format,
        format === 'image/png' ? undefined : quality
      );
    });

    return { blob: outBlob, width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Lightweight XSS-safe Markdown renderer for Quick Look & Editor preview
 */
export function renderMarkdownSafe(raw = '') {
  const lines = String(raw).replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inCode = false;
  let inList = false;

  const formatInline = (text) => {
    let s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s;
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inList) { html += '</ul>'; inList = false; }
      if (!inCode) {
        inCode = true;
        html += '<pre><code>';
      } else {
        inCode = false;
        html += '</code></pre>';
      }
      continue;
    }
    if (inCode) {
      html += escapeHtml(line) + '\n';
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) { html += '</ul>'; inList = false; }
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${formatInline(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }

    if (trimmed.startsWith('### ')) {
      html += `<h3>${formatInline(trimmed.slice(4))}</h3>`;
    } else if (trimmed.startsWith('## ')) {
      html += `<h2>${formatInline(trimmed.slice(3))}</h2>`;
    } else if (trimmed.startsWith('# ')) {
      html += `<h1>${formatInline(trimmed.slice(2))}</h1>`;
    } else if (trimmed.startsWith('> ')) {
      html += `<blockquote style="margin:8px 0;padding:8px 12px;border-left:3px solid var(--accent);background:#F1F6FF;border-radius:0 8px 8px 0;">${formatInline(trimmed.slice(2))}</blockquote>`;
    } else {
      html += `<p>${formatInline(trimmed)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  if (inCode) html += '</code></pre>';
  return html;
}

/**
 * Trigger native iOS Share Sheet (Save to Files / AirDrop / Photos / Zalo)
 * or gracefully fall back to browser file download.
 */
export async function shareOrDownloadFiles(fileList, { forceDownload = false } = {}) {
  if (!fileList || fileList.length === 0) return 'none';

  if (!forceDownload && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const canShare = typeof navigator.canShare === 'function' ? navigator.canShare({ files: fileList }) : false;
      if (canShare) {
        await navigator.share({
          files: fileList,
          title: fileList.length === 1 ? fileList[0].name : `${fileList.length} files`,
        });
        return 'shared';
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // Fall through to direct download
    }
  }

  // Fallback direct download
  for (const f of fileList) {
    const url = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return 'downloaded';
}
