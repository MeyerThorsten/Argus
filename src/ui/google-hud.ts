import {
  Viewer,
  Cartesian2,
  Cartographic,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
} from 'cesium';
import {
  reverseGeocode,
  getElevation,
  getBuildingInsights,
  getStreetViewUrl,
} from '../utils/google-maps-api';

// ── Helpers ──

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

// ── Info Panel ──

let infoPanel: HTMLElement | null = null;

function createInfoPanel(overlay: HTMLElement): HTMLElement {
  const panel = document.createElement('div');
  panel.id = 'google-info-panel';
  panel.className = 'hud-panel glow-border';
  panel.style.cssText = `
    position: absolute;
    display: none;
    z-index: 100;
    min-width: 280px;
    max-width: 360px;
    padding: 12px 16px;
    font-family: var(--font-family-mono);
    font-size: 10px;
    color: var(--color-hud-text);
    background: rgba(10, 10, 15, 0.92);
    border: 1px solid rgba(200, 170, 100, 0.3);
    pointer-events: auto;
  `;
  overlay.appendChild(panel);
  return panel;
}

function showInfoPanel(
  panel: HTMLElement,
  x: number,
  y: number,
  data: {
    address: string;
    elevation: number | null;
    building: { roofArea: number; maxSunshine: number; carbonOffset: number } | null;
    streetViewUrl: string;
    lat: number;
    lng: number;
  },
): void {
  const elevStr = data.elevation !== null ? `${data.elevation.toFixed(1)}m` : 'N/A';

  let buildingHtml = '';
  if (data.building) {
    buildingHtml = `
      <div style="margin-top: 8px; border-top: 1px solid rgba(200,170,100,0.15); padding-top: 6px;">
        <div style="color: var(--color-hud-accent); margin-bottom: 4px; letter-spacing: 0.1em;">BUILDING INSIGHTS</div>
        <div>ROOF AREA: ${data.building.roofArea.toFixed(0)} m2</div>
        <div>MAX SUNSHINE: ${data.building.maxSunshine.toFixed(0)} hrs/yr</div>
        <div>CARBON OFFSET: ${data.building.carbonOffset.toFixed(1)} kg/MWh</div>
      </div>
    `;
  }

  panel.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
      <span style="color: var(--color-hud-accent); letter-spacing: 0.15em; font-size: 11px;">LOCATION INTEL</span>
      <button id="google-info-close" style="
        background: none; border: 1px solid rgba(200,170,100,0.3); color: var(--color-hud-text);
        font-family: var(--font-family-mono); font-size: 10px; cursor: pointer; padding: 2px 6px;
        letter-spacing: 0.1em;
      ">X</button>
    </div>
    <div style="margin-bottom: 4px; color: var(--color-hud-accent); font-size: 8px; letter-spacing: 0.1em;">ADDRESS</div>
    <div style="margin-bottom: 6px; line-height: 1.4;">${data.address}</div>
    <div style="display: flex; gap: 16px; margin-bottom: 6px;">
      <div><span style="color: var(--color-hud-accent);">ELEV:</span> ${elevStr}</div>
      <div><span style="color: var(--color-hud-accent);">LAT:</span> ${data.lat.toFixed(5)}</div>
      <div><span style="color: var(--color-hud-accent);">LNG:</span> ${data.lng.toFixed(5)}</div>
    </div>
    ${buildingHtml}
    <div style="margin-top: 8px; border-top: 1px solid rgba(200,170,100,0.15); padding-top: 6px;">
      <div style="color: var(--color-hud-accent); margin-bottom: 4px; letter-spacing: 0.1em;">STREET VIEW</div>
      <img src="${data.streetViewUrl}" alt="Street View" style="
        width: 100%; height: auto; opacity: 0.85;
        border: 1px solid rgba(200,170,100,0.2);
      " />
    </div>
  `;

  // Position near click but keep on screen
  const maxX = window.innerWidth - 380;
  const maxY = window.innerHeight - 400;
  panel.style.left = `${Math.min(x + 16, maxX)}px`;
  panel.style.top = `${Math.min(y + 16, maxY)}px`;
  panel.style.display = 'block';

  document.getElementById('google-info-close')?.addEventListener('click', () => {
    panel.style.display = 'none';
  });
}

// ── Elevation HUD element ──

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

// ── Main Init ──

export function initGoogleHUD(viewer: Viewer, overlay: HTMLElement): void {
  infoPanel = createInfoPanel(overlay);
  createElevationElement(overlay);

  // ── Periodic HUD update (every 3s, debounced on camera move) ──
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

  // Listen for camera changes
  viewer.camera.changed.addEventListener(() => {
    scheduleUpdate();
  });

  // Initial update
  setTimeout(() => {
    void updateHUDData(viewer);
    lastUpdateTime = Date.now();
  }, 2000);

  // Also set up periodic interval as fallback
  setInterval(() => {
    scheduleUpdate();
  }, 10000);

  // ── Click handler for info panel ──
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((event: { position: Cartesian2 }) => {
    void handleGlobeClick(viewer, event.position);
  }, ScreenSpaceEventType.LEFT_CLICK);
}

async function updateHUDData(viewer: Viewer): Promise<void> {
  const target = getCameraTargetLatLng(viewer);
  if (!target) return;

  const { lat, lng } = target;

  // Update summary with reverse geocode data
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

  // Update elevation display
  const elevValueEl = document.getElementById('hud-ground-elev-value');
  if (elevValueEl) {
    elevValueEl.textContent = elevation !== null ? `${elevation.toFixed(1)}m` : '--';
  }
}

async function handleGlobeClick(viewer: Viewer, screenPos: Cartesian2): Promise<void> {
  if (!infoPanel) return;

  // If a point primitive (aircraft/satellite/military) was picked, let
  // the layer's own click handler deal with it — don't show the ground panel.
  const picked = viewer.scene.pick(screenPos);
  if (picked?.primitive?.constructor?.name === 'PointPrimitiveCollection' ||
      picked?.primitive?.constructor?.name === 'PointPrimitive') {
    return;
  }

  const cartesian = viewer.scene.pickPosition(screenPos);
  if (!cartesian) {
    infoPanel.style.display = 'none';
    return;
  }

  const carto = Cartographic.fromCartesian(cartesian);
  const lat = CesiumMath.toDegrees(carto.latitude);
  const lng = CesiumMath.toDegrees(carto.longitude);

  // Show loading state
  infoPanel.innerHTML = `
    <div style="color: var(--color-hud-accent); letter-spacing: 0.15em; font-size: 11px;">LOADING...</div>
  `;
  const maxX = window.innerWidth - 380;
  const maxY = window.innerHeight - 400;
  infoPanel.style.left = `${Math.min(screenPos.x + 16, maxX)}px`;
  infoPanel.style.top = `${Math.min(screenPos.y + 16, maxY)}px`;
  infoPanel.style.display = 'block';

  // Only fetch building insights when zoomed in close enough to see buildings
  const camHeight = viewer.camera.positionCartographic.height;
  const [geocode, elevation, building] = await Promise.all([
    reverseGeocode(lat, lng),
    getElevation(lat, lng),
    camHeight < 5000 ? getBuildingInsights(lat, lng) : Promise.resolve(null),
  ]);

  const heading = CesiumMath.toDegrees(viewer.camera.heading);
  const streetViewUrl = getStreetViewUrl(lat, lng, heading, -10, 90);

  showInfoPanel(infoPanel, screenPos.x, screenPos.y, {
    address: geocode?.formattedAddress ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    elevation,
    building,
    streetViewUrl,
    lat,
    lng,
  });
}
