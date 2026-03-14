import { flyToLandmark, flyToCoordinates, isFlying } from '../core/camera';
import { LANDMARKS } from '../config/landmarks';
import { CITIES } from '../config/cities';

let barEl: HTMLElement | null = null;
let activeCityId: string | null = null;
let activeLandmarkId: string | null = null;

export function initLocationsBar(overlay: HTMLElement): void {
  barEl = document.createElement('div');
  barEl.className = 'hud-panel glow-border';
  barEl.style.cssText = `
    position: absolute;
    bottom: 80px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 14px;
    pointer-events: auto;
    z-index: 100;
    max-width: 700px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  `;

  // Section label + location info
  const topRow = document.createElement('div');
  topRow.style.cssText = 'display: flex; align-items: center; gap: 8px; width: 100%;';
  topRow.innerHTML = `
    <span style="font-family: var(--font-family-mono); font-size: 8px; letter-spacing: 0.2em; color: var(--color-hud-dim);">LOCATIONS</span>
    <span style="flex: 1;"></span>
    <span id="loc-current" style="font-family: var(--font-family-mono); font-size: 9px; color: var(--color-hud-text);"></span>
  `;
  barEl.appendChild(topRow);

  // Landmark pills (Q/W/E/R targets)
  const landmarkRow = document.createElement('div');
  landmarkRow.style.cssText = 'display: flex; gap: 4px; flex-wrap: wrap; justify-content: center;';
  const keys = ['Q', 'W', 'E', 'R'];
  LANDMARKS.forEach((lm, i) => {
    const pill = document.createElement('div');
    pill.className = 'location-pill';
    pill.style.cssText += 'font-size: 8px; padding: 3px 10px;';
    pill.innerHTML = `<span style="color: var(--color-hud-accent); font-weight: bold;">${keys[i]}</span> ${lm.name.replace('THE ', '')}`;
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
}

function updatePillStates(container: HTMLElement, activePill: HTMLElement): void {
  // Remove active from all pills in the container
  container.querySelectorAll('.location-pill').forEach((p) => {
    p.classList.remove('active');
  });
  activePill.classList.add('active');
}

function updateCurrentLabel(name: string): void {
  const el = document.getElementById('loc-current');
  if (el) el.textContent = `📍 ${name}`;
}
