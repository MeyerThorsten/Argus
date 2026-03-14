import { flyToLandmark, isFlying } from './camera';
import { HOTKEY_MAP } from '../config/landmarks';

let active = false;

export function initHotkeys(): void {
  if (active) return;
  active = true;

  window.addEventListener('keydown', handleKeydown);
  console.log('[HOTKEYS] Registered: Q/W/E/R for landmark navigation');
}

function handleKeydown(e: KeyboardEvent): void {
  // Don't fire when typing in inputs
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  const key = e.key.toLowerCase();
  const landmarkId = HOTKEY_MAP[key];

  if (landmarkId && !isFlying()) {
    e.preventDefault();
    flyToLandmark(landmarkId);
  }
}

export function destroyHotkeys(): void {
  window.removeEventListener('keydown', handleKeydown);
  active = false;
}
