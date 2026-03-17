import { flyToLandmark, flyToCoordinates, isFlying } from '../core/camera';
import { LANDMARKS } from '../config/landmarks';
import { CITIES } from '../config/cities';
import { reverseGeocode } from '../utils/google-maps-api';

let barEl: HTMLElement | null = null;
let overlayEl: HTMLElement | null = null;
let activeCityId: string | null = null;
let activeLandmarkId: string | null = null;

export function initLocationsBar(overlay: HTMLElement): void {
  overlayEl = overlay;
  barEl = document.createElement('div');
  barEl.id = 'locations-bar';
  barEl.className = 'hud-panel glow-border';
  barEl.style.cssText = `
    position: absolute;
    bottom: 80px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 14px;
    pointer-events: auto;
    z-index: 100;
    max-width: 750px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  `;

  // Section label + search field
  const topRow = document.createElement('div');
  topRow.style.cssText = 'display: flex; align-items: center; gap: 8px; width: 100%;';
  topRow.innerHTML = `
    <span style="font-family: var(--font-family-mono); font-size: 8px; letter-spacing: 0.2em; color: var(--color-hud-dim);">LOCATIONS</span>
    <div style="flex: 1; position: relative;">
      <input id="loc-search" type="text" placeholder="SEARCH TARGET..." autocomplete="off" style="
        width: 100%;
        background: rgba(20, 20, 30, 0.8);
        border: 1px solid rgba(200, 170, 100, 0.2);
        color: var(--color-hud-accent);
        font-family: var(--font-family-mono);
        font-size: 9px;
        letter-spacing: 0.1em;
        padding: 3px 8px 3px 20px;
        outline: none;
        transition: border-color 0.3s;
      " />
      <span style="position: absolute; left: 6px; top: 50%; transform: translateY(-50%); font-size: 10px; color: var(--color-hud-dim); pointer-events: none;">⌕</span>
    </div>
    <span id="loc-current" style="font-family: var(--font-family-mono); font-size: 9px; color: var(--color-hud-text); white-space: nowrap;"></span>
  `;
  barEl.appendChild(topRow);

  // Landmark pills
  const landmarkRow = document.createElement('div');
  landmarkRow.style.cssText = 'display: flex; gap: 4px; flex-wrap: wrap; justify-content: center;';
  const keys = ['Q', 'W', 'E', 'R'];
  LANDMARKS.forEach((lm, i) => {
    const pill = document.createElement('div');
    pill.className = 'location-pill';
    pill.style.cssText += 'font-size: 8px; padding: 3px 10px;';
    const keyLabel = keys[i] ? `<span style="color: var(--color-hud-accent); font-weight: bold;">${keys[i]}</span> ` : '';
    pill.innerHTML = `${keyLabel}${lm.name.replace('THE ', '')}`;
    pill.addEventListener('click', () => {
      if (isFlying()) return;
      activeLandmarkId = lm.id;
      updatePillStates(landmarkRow, pill);
      flyToLandmark(lm.id);
      updateCurrentLabel(lm.name);
    });
    landmarkRow.appendChild(pill);
  });
  barEl.appendChild(landmarkRow);

  // City pills
  const cityRow = document.createElement('div');
  cityRow.style.cssText = 'display: flex; gap: 4px; flex-wrap: wrap; justify-content: center;';
  for (const city of CITIES) {
    const pill = document.createElement('div');
    pill.className = 'location-pill';
    pill.textContent = city.name;
    pill.addEventListener('click', () => {
      if (isFlying()) return;
      activeCityId = city.id;
      updatePillStates(cityRow, pill);
      flyToCoordinates(city.lat, city.lng, city.height);
      updateCurrentLabel(city.name);
    });
    cityRow.appendChild(pill);
  }
  barEl.appendChild(cityRow);

  overlay.appendChild(barEl);

  // Attach search handler
  const searchInput = barEl.querySelector('#loc-search') as HTMLInputElement;
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const query = searchInput.value.trim();
      if (query && !isFlying()) {
        searchInput.blur();
        void executeSearch(query);
      }
    }
    // Prevent hotkeys from firing while typing
    e.stopPropagation();
  });

  searchInput.addEventListener('focus', () => {
    searchInput.style.borderColor = 'rgba(92, 184, 196, 0.6)';
  });
  searchInput.addEventListener('blur', () => {
    searchInput.style.borderColor = 'rgba(200, 170, 100, 0.2)';
  });
}

// ── Search with cinematic effects ──

async function executeSearch(query: string): Promise<void> {
  const hud = createSearchHUD();
  if (!hud) return;

  // Easter eggs / known targets
  const KNOWN_TARGETS: Record<string, { lat: number; lng: number; name: string }> = {
    'thorsten meyer': { lat: 47.7697, lng: 11.3219, name: 'THORSTEN MEYER — IFFELDORF' },
  };
  const knownMatch = KNOWN_TARGETS[query.toLowerCase().trim()];

  // Phase 1: SCANNING animation
  showScanPhase(hud, query);
  await delay(600);

  // Geocode the query
  updateScanStatus(hud, 'QUERYING ORBITAL DATABASE...');
  await delay(400);

  let lat: number | null = knownMatch?.lat ?? null;
  let lng: number | null = knownMatch?.lng ?? null;
  let resolvedName = knownMatch?.name ?? query.toUpperCase();

  // Try Google Geocoding (skip if known target)
  if (!knownMatch) try {
    const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${key}`;
    const resp = await fetch(url);
    if (resp.ok) {
      const data = await resp.json() as {
        status: string;
        results: Array<{
          formatted_address: string;
          geometry: { location: { lat: number; lng: number } };
        }>;
      };

      if (data.status === 'OK' && data.results.length > 0) {
        const result = data.results[0];
        lat = result.geometry.location.lat;
        lng = result.geometry.location.lng;
        resolvedName = result.formatted_address.split(',')[0].toUpperCase();
      }
    }
  } catch {
    // Geocoding failed
  }

  if (lat == null || lng == null) {
    // Phase: TARGET NOT FOUND
    showFailPhase(hud, query);
    await delay(2000);
    destroySearchHUD(hud);
    return;
  }

  // Phase 2: TRIANGULATING
  updateScanStatus(hud, 'TRIANGULATING COORDINATES...');
  updateScanCoords(hud, lat, lng);
  await delay(500);

  // Phase 3: TARGET ACQUIRED
  updateScanStatus(hud, 'SIGNAL LOCK CONFIRMED');
  await delay(300);
  showAcquiredPhase(hud, resolvedName, lat, lng);
  await delay(1200);

  // Phase 4: Fly to target with dramatic overlay
  destroySearchHUD(hud);
  showTargetOverlay(resolvedName);

  // Determine fly height based on what it is
  const height = resolvedName.length > 20 ? 8000 : 5000;
  await flyToCoordinates(lat, lng, height);
  updateCurrentLabel(resolvedName);

  // Clear search field
  const input = document.getElementById('loc-search') as HTMLInputElement | null;
  if (input) input.value = '';

  // Fade out target overlay
  await delay(1500);
  fadeOutTargetOverlay();
}

// ── Search HUD (fullscreen overlay) ──

function createSearchHUD(): HTMLElement | null {
  if (!overlayEl) return null;

  const hud = document.createElement('div');
  hud.id = 'search-hud';
  hud.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 9000;
    pointer-events: none;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-family-mono);
  `;
  document.body.appendChild(hud);
  return hud;
}

function showScanPhase(hud: HTMLElement, query: string): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: searchFadeIn 0.3s ease-out;">
      <div id="scan-ring" style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(92, 184, 196, 0.3);
        border-top: 2px solid #5cb8c4;
        border-radius: 50%;
        animation: scanSpin 0.8s linear infinite;
      "></div>
      <div style="font-size: 13px; font-weight: bold; letter-spacing: 0.3em; color: #5cb8c4; margin-bottom: 8px; text-shadow: 0 0 10px rgba(92,184,196,0.5);">
        SCANNING
      </div>
      <div style="font-size: 16px; font-weight: bold; letter-spacing: 0.2em; color: #c8aa64; margin-bottom: 12px; text-shadow: 0 0 8px rgba(200,170,100,0.4);">
        "${query.toUpperCase()}"
      </div>
      <div id="scan-status" style="font-size: 10px; font-weight: bold; letter-spacing: 0.15em; color: rgba(200, 170, 100, 0.7);">
        INITIALIZING GEOSPATIAL SEARCH...
      </div>
      <div id="scan-coords" style="font-size: 10px; font-weight: bold; letter-spacing: 0.1em; color: rgba(92, 184, 196, 0.6); margin-top: 6px; height: 12px;">
      </div>
    </div>
  `;

  // Inject animations if not already present
  if (!document.getElementById('search-animations')) {
    const style = document.createElement('style');
    style.id = 'search-animations';
    style.textContent = `
      @keyframes scanSpin {
        to { transform: rotate(360deg); }
      }
      @keyframes searchFadeIn {
        from { opacity: 0; transform: scale(0.9); }
        to { opacity: 1; transform: scale(1); }
      }
      @keyframes targetPulse {
        0%, 100% { box-shadow: 0 0 20px rgba(0, 255, 136, 0.2), inset 0 0 20px rgba(0, 255, 136, 0.05); }
        50% { box-shadow: 0 0 40px rgba(0, 255, 136, 0.4), inset 0 0 40px rgba(0, 255, 136, 0.1); }
      }
      @keyframes lockOn {
        0% { transform: scale(2); opacity: 0; border-color: rgba(0, 255, 136, 0); }
        50% { border-color: rgba(0, 255, 136, 0.8); }
        100% { transform: scale(1); opacity: 1; border-color: rgba(0, 255, 136, 0.4); }
      }
      @keyframes crosshairH {
        0% { width: 200px; opacity: 0; }
        100% { width: 60px; opacity: 1; }
      }
      @keyframes crosshairV {
        0% { height: 200px; opacity: 0; }
        100% { height: 60px; opacity: 1; }
      }
      @keyframes glitchFlash {
        0% { opacity: 1; }
        10% { opacity: 0; }
        20% { opacity: 1; }
        30% { opacity: 0; transform: translateX(2px); }
        40% { opacity: 1; transform: translateX(-2px); }
        50% { opacity: 1; transform: translateX(0); }
        100% { opacity: 1; }
      }
      @keyframes targetFadeIn {
        from { opacity: 0; letter-spacing: 1em; }
        to { opacity: 1; letter-spacing: 0.3em; }
      }
    `;
    document.head.appendChild(style);
  }
}

function updateScanStatus(hud: HTMLElement, text: string): void {
  const el = hud.querySelector('#scan-status');
  if (el) el.textContent = text;
}

function updateScanCoords(hud: HTMLElement, lat: number, lng: number): void {
  const el = hud.querySelector('#scan-coords');
  if (el) el.textContent = `${lat.toFixed(5)}°N ${lng.toFixed(5)}°E`;
}

function showAcquiredPhase(hud: HTMLElement, name: string, lat: number, lng: number): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: glitchFlash 0.4s ease-out;">
      <!-- Lock-on ring -->
      <div style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(0, 255, 136, 0.4);
        border-radius: 50%;
        animation: lockOn 0.5s ease-out, targetPulse 1.5s ease-in-out infinite 0.5s;
        display: flex; align-items: center; justify-content: center;
        position: relative;
      ">
        <!-- Crosshairs -->
        <div style="position: absolute; width: 60px; height: 1px; background: rgba(0, 255, 136, 0.5); animation: crosshairH 0.4s ease-out;"></div>
        <div style="position: absolute; width: 1px; height: 60px; background: rgba(0, 255, 136, 0.5); animation: crosshairV 0.4s ease-out;"></div>
        <div style="width: 8px; height: 8px; background: #00ff88; border-radius: 50; box-shadow: 0 0 12px #00ff88;"></div>
      </div>

      <div style="font-size: 14px; font-weight: bold; letter-spacing: 0.3em; color: #00ff88; margin-bottom: 6px; animation: targetFadeIn 0.5s ease-out; text-shadow: 0 0 12px rgba(0,255,136,0.6);">
        TARGET ACQUIRED
      </div>
      <div style="font-size: 20px; font-weight: bold; letter-spacing: 0.15em; color: #fff; margin-bottom: 8px; text-shadow: 0 0 15px rgba(0, 255, 136, 0.5);">
        ${name}
      </div>
      <div style="font-size: 11px; font-weight: bold; color: rgba(92, 184, 196, 0.8); letter-spacing: 0.1em;">
        ${lat.toFixed(5)}°N ${lng.toFixed(5)}°E
      </div>
      <div style="font-size: 9px; font-weight: bold; color: rgba(200, 170, 100, 0.6); letter-spacing: 0.15em; margin-top: 8px;">
        INITIATING APPROACH VECTOR...
      </div>
    </div>
  `;
}

function showFailPhase(hud: HTMLElement, query: string): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: glitchFlash 0.3s ease-out;">
      <div style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(255, 0, 68, 0.4);
        border-radius: 50%;
        display: flex; align-items: center; justify-content: center;
      ">
        <div style="font-size: 36px; color: rgba(255, 0, 68, 0.7);">✕</div>
      </div>
      <div style="font-size: 14px; font-weight: bold; letter-spacing: 0.3em; color: #ff0044; margin-bottom: 6px; text-shadow: 0 0 10px rgba(255,0,68,0.5);">
        TARGET NOT FOUND
      </div>
      <div style="font-size: 12px; font-weight: bold; letter-spacing: 0.1em; color: rgba(200, 170, 100, 0.7);">
        "${query.toUpperCase()}" — NO MATCH IN DATABASE
      </div>
    </div>
  `;
}

function destroySearchHUD(hud: HTMLElement): void {
  hud.style.transition = 'opacity 0.3s';
  hud.style.opacity = '0';
  setTimeout(() => hud.remove(), 300);
}

// ── Target acquired overlay (persists during flight) ──

function showTargetOverlay(name: string): void {
  // Remove existing
  document.getElementById('target-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'target-overlay';
  overlay.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 8000;
    pointer-events: none;
    text-align: center;
  `;
  overlay.innerHTML = `
    <div style="
      font-family: var(--font-family-mono);
      font-size: 12px;
      font-weight: bold;
      letter-spacing: 0.25em;
      color: rgba(0, 255, 136, 0.8);
      margin-bottom: 4px;
      text-shadow: 0 0 8px rgba(0,255,136,0.4);
    ">NAVIGATING TO</div>
    <div style="
      font-family: var(--font-family-mono);
      font-size: 22px;
      font-weight: bold;
      letter-spacing: 0.2em;
      color: rgba(255, 255, 255, 0.95);
      text-shadow: 0 0 20px rgba(92, 184, 196, 0.5);
    ">${name}</div>
  `;
  document.body.appendChild(overlay);
}

function fadeOutTargetOverlay(): void {
  const overlay = document.getElementById('target-overlay');
  if (overlay) {
    overlay.style.transition = 'opacity 1s ease-out';
    overlay.style.opacity = '0';
    setTimeout(() => overlay.remove(), 1000);
  }
}

// ── Helpers ──

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function updatePillStates(container: HTMLElement, activePill: HTMLElement): void {
  container.querySelectorAll('.location-pill').forEach((p) => {
    p.classList.remove('active');
  });
  activePill.classList.add('active');
}

function updateCurrentLabel(name: string): void {
  const el = document.getElementById('loc-current');
  if (el) el.textContent = name;
}
