// ==========================================================================
// FilesHelper — Edge swipe: left edge = Back, right edge = Forward
//
// Safari (browser tab), Android and desktop browsers already provide native
// back/forward gestures and buttons for our history entries. A web app opened
// from the iOS Home Screen has none, so the gesture is implemented here and
// only enabled in that mode.
// ==========================================================================

import { Icons } from './icons.js';

const EDGE_ZONE = 24;     // px from the screen edge where a swipe may start
const TRIGGER_DIST = 80;  // px of travel that commits the navigation
const MAX_PULL = 110;     // px the indicator follows the finger

let enabled = false;

export function isStandaloneIOS() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  return isIOS && standalone;
}

export function isEdgeSwipeEnabled() {
  return enabled;
}

/** Lets other touch handlers (e.g. the image viewer) leave edge swipes alone. */
export function isInEdgeZone(clientX) {
  return enabled && (clientX <= EDGE_ZONE || clientX >= window.innerWidth - EDGE_ZONE);
}

/**
 * @param onBack      () => boolean  performs "back" (returns false when nothing to do)
 * @param onForward   () => boolean
 * @param canBack     () => boolean  whether a back swipe should start at all
 * @param canForward  () => boolean
 * @param isBlocked   () => boolean  e.g. while the lock screen is shown
 */
export function initEdgeSwipe({ onBack, onForward, canBack, canForward, isBlocked = () => false }) {
  if (enabled || !isStandaloneIOS()) return;
  enabled = true;

  const indicator = document.createElement('div');
  indicator.className = 'edge-swipe-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  document.body.appendChild(indicator);

  let track = null;

  const show = (side, dist, y) => {
    const pull = Math.min(MAX_PULL, dist);
    const progress = Math.min(1, dist / TRIGGER_DIST);
    const top = Math.max(60, Math.min(window.innerHeight - 60, y));
    if (indicator.dataset.side !== side) {
      indicator.dataset.side = side;
      indicator.innerHTML = side === 'back' ? Icons.chevronLeft(22) : Icons.chevronRight(22);
    }
    const x = side === 'back' ? pull * 0.62 : -pull * 0.62;
    indicator.style.top = `${top}px`;
    indicator.style.opacity = String(Math.min(1, 0.25 + progress));
    indicator.style.transform = `translate3d(${x}px, -50%, 0) scale(${0.7 + 0.3 * progress})`;
    indicator.classList.toggle('ready', progress >= 1);
    indicator.classList.add('visible');
  };

  const hide = () => {
    indicator.classList.remove('visible', 'ready');
    indicator.style.opacity = '0';
    indicator.style.transform = 'translate3d(0, -50%, 0) scale(0.7)';
  };

  document.addEventListener('touchstart', (e) => {
    track = null;
    if (e.touches.length !== 1 || isBlocked()) return;
    const t = e.touches[0];
    let side = null;
    if (t.clientX <= EDGE_ZONE) side = 'back';
    else if (t.clientX >= window.innerWidth - EDGE_ZONE) side = 'forward';
    if (!side) return;
    if (side === 'back' && !canBack()) return;
    if (side === 'forward' && !canForward()) return;
    track = { side, x0: t.clientX, y0: t.clientY, t0: performance.now(), decided: false, active: false, dist: 0 };
  }, { passive: true, capture: true });

  document.addEventListener('touchmove', (e) => {
    if (!track) return;
    if (e.touches.length !== 1) {
      track = null;
      hide();
      return;
    }
    const t = e.touches[0];
    const dxRaw = t.clientX - track.x0;
    const dy = t.clientY - track.y0;
    const inward = track.side === 'back' ? dxRaw : -dxRaw;

    if (!track.decided) {
      if (Math.abs(dxRaw) < 8 && Math.abs(dy) < 8) return;
      track.decided = true;
      track.active = inward > 0 && Math.abs(dxRaw) > Math.abs(dy) * 1.2;
      if (!track.active) {
        track = null;
        return;
      }
    }

    // Own the gesture: stop the page from scrolling while swiping
    if (e.cancelable) e.preventDefault();
    track.dist = Math.max(0, inward);
    show(track.side, track.dist, t.clientY);
  }, { passive: false, capture: true });

  const finish = (cancelled) => {
    if (!track) return;
    const tr = track;
    track = null;
    hide();
    if (!tr.active || cancelled) return;
    const dt = Math.max(1, performance.now() - tr.t0);
    const flick = tr.dist > 40 && tr.dist / dt > 0.6;
    if (tr.dist >= TRIGGER_DIST || flick) {
      if (tr.side === 'back') onBack();
      else onForward();
    }
  };

  document.addEventListener('touchend', () => finish(false), { capture: true });
  document.addEventListener('touchcancel', () => finish(true), { capture: true });
}
