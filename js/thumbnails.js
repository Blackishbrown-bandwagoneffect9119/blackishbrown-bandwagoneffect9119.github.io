// ==========================================================================
// FilesHelper — Persistent Thumbnail Engine (Images, Videos, PDFs)
// Optimized for iOS Safari memory limits & instant offline caching
// ==========================================================================

import { getFileCategory } from './i18n.js';
import * as Storage from './storage.js';

const MAX_THUMB_EDGE = 420;
const MAX_CONCURRENT = 2;

const memoryCache = new Map(); // id -> { updatedAt, url, width, height, duration, pageCount }
const inflight = new Map();    // id -> Promise
const queue = [];
let activeWorkers = 0;

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
      const workerUrl = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

export function isThumbnailSupported(item) {
  if (!item || item.type !== 'file') return false;
  const cat = getFileCategory(item);
  return cat === 'image' || cat === 'video' || cat === 'pdf';
}

export function getCachedThumbSync(item) {
  if (!item) return null;
  const entry = memoryCache.get(item.id);
  if (entry && entry.updatedAt === item.updatedAt) {
    return entry;
  }
  return null;
}

export function clearMemoryThumbCache(id = null) {
  if (id) {
    const entry = memoryCache.get(id);
    if (entry?.url) URL.revokeObjectURL(entry.url);
    memoryCache.delete(id);
    return;
  }
  memoryCache.forEach((entry) => {
    if (entry?.url) URL.revokeObjectURL(entry.url);
  });
  memoryCache.clear();
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    pumpQueue();
  });
}

function pumpQueue() {
  while (activeWorkers < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift();
    activeWorkers++;
    Promise.resolve()
      .then(job.fn)
      .then(job.resolve, job.reject)
      .finally(() => {
        activeWorkers--;
        pumpQueue();
      });
  }
}

function canvasToJpegBlob(canvas, quality = 0.80) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas encode failed'))),
      'image/jpeg',
      quality
    );
  });
}

async function generateImageThumb(blob, mimeType = '') {
  // Keep crisp SVG vectors directly without rasterizing
  if (mimeType === 'image/svg+xml' || blob.type === 'image/svg+xml') {
    return { blob, width: 0, height: 0 };
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = url;
    });

    const nw = img.naturalWidth || img.width || 400;
    const nh = img.naturalHeight || img.height || 400;
    const scale = Math.min(1, MAX_THUMB_EDGE / Math.max(nw, nh));
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);

    const outBlob = await canvasToJpegBlob(canvas, 0.80);
    return { blob: outBlob, width: nw, height: nh };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function generateVideoThumb(blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ok ? resolve() : reject(err);
      };

      const timer = setTimeout(() => {
        if (video.readyState >= 2 && video.videoWidth > 0) done(true);
        else done(false, new Error('Video thumbnail timeout'));
      }, 6500);

      video.onerror = () => done(false, new Error('Video decode failed'));

      video.onloadedmetadata = () => {
        const dur = Number.isFinite(video.duration) ? video.duration : 0;
        const seekTarget = dur > 1.2 ? Math.min(1.0, dur * 0.12) : Math.min(0.1, dur / 2);
        if (seekTarget > 0) {
          try {
            video.currentTime = seekTarget;
          } catch {
            if (video.readyState >= 2) done(true);
          }
        }
      };

      video.onseeked = () => {
        if (video.videoWidth > 0) done(true);
      };

      video.onloadeddata = () => {
        // Fallback if seek never fires on certain iOS codecs
        setTimeout(() => {
          if (!settled && video.videoWidth > 0) done(true);
        }, 350);
      };

      video.src = url;
      video.load();
    });

    const vw = video.videoWidth || 400;
    const vh = video.videoHeight || 225;
    const scale = Math.min(1, MAX_THUMB_EDGE / Math.max(vw, vh));
    const tw = Math.max(1, Math.round(vw * scale));
    const th = Math.max(1, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, tw, th);

    const outBlob = await canvasToJpegBlob(canvas, 0.78);
    return {
      blob: outBlob,
      width: vw,
      height: vh,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
    };
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {}
    URL.revokeObjectURL(url);
  }
}

async function generatePdfThumb(blob) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: false });
  const pdf = await loadingTask.promise;

  try {
    const page = await pdf.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = Math.min(2.0, MAX_THUMB_EDGE / Math.max(baseVp.width, baseVp.height));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const outBlob = await canvasToJpegBlob(canvas, 0.84);
    const pageCount = pdf.numPages || 1;
    page.cleanup?.();

    return {
      blob: outBlob,
      width: Math.round(baseVp.width),
      height: Math.round(baseVp.height),
      pageCount,
    };
  } finally {
    await pdf.destroy?.().catch?.(() => {});
  }
}

/**
 * Retrieve cached thumbnail or generate & persist it in IndexedDB.
 */
export function ensureThumbnail(item) {
  if (!isThumbnailSupported(item)) return Promise.resolve(null);

  const mem = getCachedThumbSync(item);
  if (mem) return Promise.resolve(mem);

  if (inflight.has(item.id)) {
    return inflight.get(item.id);
  }

  const job = (async () => {
    // 1. Check persistent IndexedDB cache first
    try {
      const saved = await Storage.getThumbnailCache(item.id);
      if (saved && saved.blob && saved.updatedAt === item.updatedAt) {
        const entry = {
          updatedAt: saved.updatedAt,
          url: URL.createObjectURL(saved.blob),
          width: saved.width || 0,
          height: saved.height || 0,
          duration: saved.duration || 0,
          pageCount: saved.pageCount || 0,
        };
        memoryCache.set(item.id, entry);
        return entry;
      }
    } catch {}

    // 2. Generate inside concurrency-limited worker queue
    return enqueue(async () => {
      const blob = await Storage.getBlob(item);
      if (!blob) return null;

      const cat = getFileCategory(item);
      let result = null;
      if (cat === 'image') {
        result = await generateImageThumb(blob, item.mimeType);
      } else if (cat === 'video') {
        result = await generateVideoThumb(blob);
      } else if (cat === 'pdf') {
        result = await generatePdfThumb(blob);
      }

      if (!result || !result.blob) return null;

      const record = {
        id: item.id,
        updatedAt: item.updatedAt,
        blob: result.blob,
        width: result.width || 0,
        height: result.height || 0,
        duration: result.duration || 0,
        pageCount: result.pageCount || 0,
      };
      await Storage.putThumbnailCache(record).catch(() => {});

      const prev = memoryCache.get(item.id);
      if (prev?.url) URL.revokeObjectURL(prev.url);

      const entry = {
        updatedAt: record.updatedAt,
        url: URL.createObjectURL(record.blob),
        width: record.width,
        height: record.height,
        duration: record.duration,
        pageCount: record.pageCount,
      };
      memoryCache.set(item.id, entry);
      return entry;
    });
  })()
    .catch(() => null)
    .finally(() => {
      inflight.delete(item.id);
    });

  inflight.set(item.id, job);
  return job;
}

/**
 * Multi-page smooth Canvas PDF viewer for iOS Quick Look modal
 * (Replaces broken iOS Safari <iframe src="blob:..."> rendering)
 */
export async function renderPdfViewer(blob, containerEl, statusEl = null) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const totalPages = pdf.numPages;

  if (statusEl) {
    statusEl.textContent = `${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`;
  }
  containerEl.innerHTML = '';

  const maxRender = Math.min(totalPages, 15);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetCssWidth = Math.max(280, Math.min(containerEl.clientWidth - 16, 680));

  for (let p = 1; p <= maxRender; p++) {
    const page = await pdf.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const cssScale = targetCssWidth / vp1.width;
    const renderVp = page.getViewport({ scale: cssScale * dpr });

    const wrap = document.createElement('div');
    wrap.className = 'pdf-page-wrap';

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(renderVp.width);
    canvas.height = Math.round(renderVp.height);
    canvas.style.width = `${Math.round(vp1.width * cssScale)}px`;
    canvas.style.height = `${Math.round(vp1.height * cssScale)}px`;

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    page.cleanup?.();

    const pageTag = document.createElement('div');
    pageTag.className = 'pdf-page-num';
    pageTag.textContent = `${p} / ${totalPages}`;

    wrap.appendChild(canvas);
    wrap.appendChild(pageTag);
    containerEl.appendChild(wrap);
  }

  return () => {
    pdf.destroy?.().catch?.(() => {});
  };
}
