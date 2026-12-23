// ==========================================================================
// FilesHelper — Shared History API wrapper
// App routes (folders, tabs) and the file viewer both push entries. Every entry
// carries an index so the app knows whether "back" / "forward" exist, which the
// History API itself does not expose (needed for the iOS edge-swipe gesture).
// ==========================================================================

const MAX_KEY = 'fh_hist_max';

let idx = 0;
let maxIdx = 0;

function stateIndex(st) {
  return st && Number.isInteger(st.idx) ? st.idx : null;
}

(function init() {
  const cur = stateIndex(history.state);
  idx = cur ?? 0;
  let saved = NaN;
  try { saved = Number(sessionStorage.getItem(MAX_KEY)); } catch {}
  maxIdx = Number.isFinite(saved) && saved >= idx ? saved : idx;
  if (cur === null) {
    try { history.replaceState({ ...(history.state || {}), idx }, ''); } catch {}
  }
  // The app restores its own scroll positions per entry
  try { history.scrollRestoration = 'manual'; } catch {}
})();

// Registered at module load, i.e. before any other popstate listener
window.addEventListener('popstate', (e) => {
  idx = stateIndex(e.state) ?? 0;
});

function persist() {
  try { sessionStorage.setItem(MAX_KEY, String(maxIdx)); } catch {}
}

export function push(state, url) {
  idx += 1;
  maxIdx = idx; // a new entry drops the forward history
  persist();
  history.pushState({ ...state, idx }, '', url);
}

export function replace(state, url) {
  history.replaceState({ ...state, idx }, '', url);
}

/** Merge extra data (e.g. scroll position) into the current entry. */
export function patchCurrent(patch) {
  try { history.replaceState({ ...(history.state || {}), ...patch, idx }, ''); } catch {}
}

export function canGoBack() {
  return idx > 0;
}

export function canGoForward() {
  return idx < maxIdx;
}
