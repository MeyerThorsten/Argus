import {
  Viewer,
  Cartesian2,
  Cartographic,
  Math as CesiumMath,
} from 'cesium';
import {
  reverseGeocode,
  getElevation,
} from '../utils/google-maps-api';

function getCameraTargetLatLng(viewer: Viewer): { lat: number; lng: number } | null {
  const center = new Cartesian2(
    viewer.canvas.clientWidth / 2,
    viewer.canvas.clientHeight / 2,
  );
  const cartesian = viewer.scene.pickPosition(center);
  if (!cartesian) return null;

  const carto = Cartographic.fromCartesian(cartesian);
  return {
    lat: CesiumMath.toDegrees(carto.latitude),
    lng: CesiumMath.toDegrees(carto.longitude),
  };
}

function headingLabel(heading: number): string {
  const dirs = ['NORTH', 'NE', 'EAST', 'SE', 'SOUTH', 'SW', 'WEST', 'NW'];
  const idx = Math.round(((heading % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

function createElevationElement(overlay: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.id = 'hud-ground-elevation';
  el.style.cssText = `
    position: absolute;
    bottom: 32px;
    left: 8px;
    font-family: var(--font-family-mono);
    font-size: 9px;
    color: var(--color-hud-text);
    letter-spacing: 0.08em;
    pointer-events: none;
  `;
  el.innerHTML = `
    <span style="color: rgba(200,170,100,0.5);">GND ELEV:</span>
    <span id="hud-ground-elev-value">--</span>
  `;
  overlay.appendChild(el);
  return el;
}

export function initGoogleHUD(viewer: Viewer, overlay: HTMLElement): void {
  createElevationElement(overlay);

  let updateTimer: ReturnType<typeof setTimeout> | null = null;
  let lastUpdateTime = 0;

  const scheduleUpdate = (): void => {
    if (updateTimer !== null) {
      clearTimeout(updateTimer);
    }
    const elapsed = Date.now() - lastUpdateTime;
    const delay = Math.max(0, 3000 - elapsed);
    updateTimer = setTimeout(() => {
      void updateHUDData(viewer);
      lastUpdateTime = Date.now();
    }, delay);
  };

  viewer.camera.changed.addEventListener(() => {
    scheduleUpdate();
  });

  setTimeout(() => {
    void updateHUDData(viewer);
    lastUpdateTime = Date.now();
  }, 2000);

  setInterval(() => {
    scheduleUpdate();
  }, 10000);
}

async function updateHUDData(viewer: Viewer): Promise<void> {
  const target = getCameraTargetLatLng(viewer);
  if (!target) return;

  const { lat, lng } = target;
  const [geocodeResult, elevation] = await Promise.all([
    reverseGeocode(lat, lng),
    getElevation(lat, lng),
  ]);

  const summaryEl = document.getElementById('hud-summary');
  if (summaryEl && geocodeResult) {
    const modeEl = document.getElementById('hud-active-mode');
    const mode = modeEl?.textContent ?? 'NORMAL';

    const height = viewer.camera.positionCartographic.height;
    const alt = height > 10000
      ? `${(height / 1000).toFixed(0)}KM`
      : `${(height / 1000).toFixed(1)}KM`;

    const heading = CesiumMath.toDegrees(viewer.camera.heading);
    const dir = headingLabel(heading);

    const locationParts: string[] = [];
    if (geocodeResult.landmark) locationParts.push(`NEAR ${geocodeResult.landmark.toUpperCase()}`);
    if (geocodeResult.locality) locationParts.push(`(${geocodeResult.locality.toUpperCase()})`);
    const locationStr = locationParts.length > 0 ? locationParts.join(' ') : geocodeResult.country.toUpperCase();

    summaryEl.textContent = `${mode} GLOBAL ${locationStr} ${alt} | ${dir}`;
  }

  const elevValueEl = document.getElementById('hud-ground-elev-value');
  if (elevValueEl) {
    elevValueEl.textContent = elevation !== null ? `${elevation.toFixed(1)}m` : '--';
  }
}
