import {
  Viewer,
  Cartesian2,
  Cartographic,
  Math as CesiumMath,
} from 'cesium';
import { getCurrentWeather, getWeatherForecast } from '../utils/google-maps-api';
import type { CurrentWeatherResult, WeatherForecastDay } from '../utils/google-maps-api';
import { getLayer } from '../layers/layer-manager';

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

function tempColor(temp: number): string {
  if (temp < 0) return '#4488ff';
  if (temp < 10) return '#00cccc';
  if (temp < 20) return '#44cc44';
  if (temp < 30) return '#cccc00';
  if (temp < 40) return '#ff8800';
  return '#ff2244';
}

function windDirectionArrow(deg: number): string {
  const arrows = ['\u2191', '\u2197', '\u2192', '\u2198', '\u2193', '\u2199', '\u2190', '\u2196'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return arrows[idx];
}

function windDirectionLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

function formatVisibility(meters: number): string {
  if (meters >= 10000) return `${(meters / 1000).toFixed(0)} km`;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

function forecastConditionIcon(condition: string): string {
  const c = condition.toLowerCase();
  if (c.includes('clear')) return 'CLR';
  if (c.includes('partly')) return 'PCL';
  if (c.includes('fog')) return 'FOG';
  if (c.includes('drizzle')) return 'DRZ';
  if (c.includes('snow')) return 'SNW';
  if (c.includes('thunder')) return 'THR';
  if (c.includes('rain')) return 'RAN';
  return 'CLD';
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  return days[d.getDay()];
}

// ── Panel State ──

let panelEl: HTMLElement | null = null;
let collapsed = false;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let cameraDebounceTimer: ReturnType<typeof setTimeout> | null = null;

// ── Render Functions ──

function renderCurrentWeather(weather: CurrentWeatherResult): string {
  const tc = tempColor(weather.temperature);
  const flc = tempColor(weather.feelsLike);
  const arrow = windDirectionArrow(weather.windDirection);
  const wdir = windDirectionLabel(weather.windDirection);
  const vis = formatVisibility(weather.visibility);

  return `
    <div style="display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px;">
      <span style="font-size: 24px; font-weight: bold; color: ${tc}; font-family: var(--font-family-mono);">
        ${Math.round(weather.temperature)}°C
      </span>
      <span style="font-size: 10px; color: ${flc};">
        FEELS ${Math.round(weather.feelsLike)}°C
      </span>
    </div>
    <div style="font-size: 10px; color: rgba(200, 220, 240, 0.8); margin-bottom: 8px; letter-spacing: 0.1em;">
      ${weather.condition.toUpperCase()}
    </div>
    <div style="
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 12px;
      font-size: 9px;
      color: var(--color-hud-text);
    ">
      <div><span style="color: var(--color-hud-dim);">WIND:</span> ${arrow} ${Math.round(weather.windSpeed)} km/h ${wdir}</div>
      <div><span style="color: var(--color-hud-dim);">HUMIDITY:</span> ${weather.humidity}%</div>
      <div><span style="color: var(--color-hud-dim);">UV INDEX:</span> ${weather.uvIndex.toFixed(1)}</div>
      <div><span style="color: var(--color-hud-dim);">VISIBILITY:</span> ${vis}</div>
      <div><span style="color: var(--color-hud-dim);">CLOUD:</span> ${weather.cloudCover}%</div>
      <div><span style="color: var(--color-hud-dim);">PRESSURE:</span> ${Math.round(weather.pressure)} hPa</div>
    </div>
  `;
}

function renderForecast(forecast: WeatherForecastDay[]): string {
  const rows = forecast.map((day) => {
    const hc = tempColor(day.high);
    const lc = tempColor(day.low);
    const icon = forecastConditionIcon(day.condition);
    const dayLabel = formatDate(day.date);
    return `
      <div style="display: flex; align-items: center; gap: 8px; padding: 3px 0; border-bottom: 1px solid rgba(200,170,100,0.06);">
        <span style="width: 28px; color: var(--color-hud-dim);">${dayLabel}</span>
        <span style="width: 26px; color: rgba(0,200,220,0.6); text-align: center;">${icon}</span>
        <span style="color: ${hc}; width: 34px; text-align: right;">${Math.round(day.high)}°</span>
        <span style="color: rgba(200,170,100,0.3);">/</span>
        <span style="color: ${lc}; width: 34px;">${Math.round(day.low)}°</span>
        <span style="color: var(--color-hud-dim); flex: 1; text-align: right;">${day.precipChance}%</span>
      </div>
    `;
  }).join('');

  return `
    <div style="margin-top: 8px; border-top: 1px solid rgba(200,170,100,0.15); padding-top: 6px;">
      <div style="font-size: 8px; color: var(--color-hud-accent); letter-spacing: 0.15em; margin-bottom: 4px;">5-DAY FORECAST</div>
      <div style="font-size: 9px; font-family: var(--font-family-mono);">
        ${rows}
      </div>
    </div>
  `;
}

// ── Update Panel ──

async function updatePanel(viewer: Viewer): Promise<void> {
  if (!panelEl) return;

  // Only show when weather layer is enabled
  const weatherLayer = getLayer('weather');
  if (!weatherLayer || !weatherLayer.isEnabled()) {
    panelEl.style.display = 'none';
    return;
  }

  const target = getCameraTargetLatLng(viewer);
  if (!target) return;

  panelEl.style.display = 'block';

  const contentEl = panelEl.querySelector('[data-weather-content]') as HTMLElement;
  if (!contentEl || collapsed) return;

  const [weather, forecast] = await Promise.all([
    getCurrentWeather(target.lat, target.lng),
    getWeatherForecast(target.lat, target.lng),
  ]);

  // Re-check visibility after async calls
  const layer = getLayer('weather');
  if (!layer || !layer.isEnabled() || !panelEl) return;

  let html = '';
  if (weather) {
    html += renderCurrentWeather(weather);
  } else {
    html += '<div style="color: var(--color-hud-dim); font-size: 10px;">Weather data unavailable</div>';
  }

  if (forecast) {
    html += renderForecast(forecast);
  }

  contentEl.innerHTML = html;
}

// ── Init ──

export function initWeatherPanel(viewer: Viewer, overlay: HTMLElement): void {
  panelEl = document.createElement('div');
  panelEl.id = 'weather-panel';
  panelEl.className = 'hud-panel glow-border';
  panelEl.style.cssText = `
    position: absolute;
    bottom: 80px;
    right: 24px;
    width: 260px;
    padding: 0;
    pointer-events: auto;
    z-index: 100;
    display: none;
    font-family: var(--font-family-mono);
  `;

  // Section header (collapsible)
  const header = document.createElement('div');
  header.className = 'section-header';
  header.style.cssText = 'padding: 8px 12px; cursor: pointer;';
  header.innerHTML = `
    <span style="font-size: 9px; letter-spacing: 0.2em; color: var(--color-hud-dim);">WEATHER</span>
    <span class="section-line"></span>
    <span class="section-toggle" id="weather-toggle-icon">-</span>
  `;
  header.addEventListener('click', () => {
    collapsed = !collapsed;
    const content = panelEl?.querySelector('[data-weather-content]') as HTMLElement;
    if (content) content.style.display = collapsed ? 'none' : 'block';
    const icon = document.getElementById('weather-toggle-icon');
    if (icon) icon.textContent = collapsed ? '+' : '-';
  });
  panelEl.appendChild(header);

  // Content area
  const content = document.createElement('div');
  content.setAttribute('data-weather-content', '');
  content.style.cssText = 'padding: 8px 12px 12px 12px;';
  content.innerHTML = '<div style="color: var(--color-hud-dim); font-size: 10px;">Loading...</div>';
  panelEl.appendChild(content);

  overlay.appendChild(panelEl);

  // Debounced camera change handler (3s debounce)
  viewer.camera.changed.addEventListener(() => {
    if (cameraDebounceTimer !== null) {
      clearTimeout(cameraDebounceTimer);
    }
    cameraDebounceTimer = setTimeout(() => {
      void updatePanel(viewer);
    }, 3000);
  });

  // Auto-refresh every 10 minutes
  refreshTimer = setInterval(() => {
    void updatePanel(viewer);
  }, 600_000);

  // Periodic visibility check (every 2s) in case layer gets toggled
  setInterval(() => {
    if (!panelEl) return;
    const layer = getLayer('weather');
    if (!layer || !layer.isEnabled()) {
      panelEl.style.display = 'none';
    } else if (panelEl.style.display === 'none') {
      panelEl.style.display = 'block';
      void updatePanel(viewer);
    }
  }, 2000);

  // Initial update after a short delay (let globe render first)
  setTimeout(() => {
    void updatePanel(viewer);
  }, 3000);
}
