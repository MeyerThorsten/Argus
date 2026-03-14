import { toggleLayer, getAllLayers } from '../layers/layer-manager';

const LAYER_ICONS: Record<string, string> = {
  satellites: '🛰',
  aircraft: '✈',
  military: '🎖',
  seismic: '🌋',
  traffic: '🚗',
  cctv: '📹',
  airquality: '🌫',
  places: '📍',
  weather: '🌤',
};

const LAYER_SOURCES: Record<string, string> = {
  satellites: 'CelesTrak',
  aircraft: 'OpenSky Network',
  military: 'adsb.lol',
  seismic: 'USGS',
  traffic: 'OpenStreetMap',
  cctv: 'Public feeds',
  airquality: 'Google Air Quality',
  places: 'Google Places',
  weather: 'Open-Meteo',
};

let panelEl: HTMLElement | null = null;
let listEl: HTMLElement | null = null;
let updateIntervalId: ReturnType<typeof setInterval> | null = null;
let collapsed = false;

export function initLayerControls(overlay: HTMLElement): void {
  panelEl = document.createElement('div');
  panelEl.className = 'hud-panel glow-border';
  panelEl.style.cssText = `
    position: absolute;
    top: 140px;
    left: 24px;
    width: 280px;
    padding: 0;
    pointer-events: auto;
    z-index: 100;
  `;

  // Section header (collapsible, WorldView style)
  const header = document.createElement('div');
  header.className = 'section-header';
  header.style.cssText = 'padding: 8px 12px;';
  header.innerHTML = `
    <span style="font-family: var(--font-family-mono); font-size: 9px; letter-spacing: 0.2em; color: var(--color-hud-dim);">DATA LAYERS</span>
    <span class="section-line"></span>
    <span class="section-toggle" id="layers-toggle-icon">-</span>
  `;
  header.addEventListener('click', () => {
    collapsed = !collapsed;
    if (listEl) listEl.style.display = collapsed ? 'none' : 'block';
    const icon = document.getElementById('layers-toggle-icon');
    if (icon) icon.textContent = collapsed ? '+' : '-';
  });
  panelEl.appendChild(header);

  listEl = document.createElement('div');
  listEl.id = 'layer-controls-list';
  listEl.style.cssText = 'padding: 0 12px 10px 12px;';
  panelEl.appendChild(listEl);

  overlay.appendChild(panelEl);

  renderLayers();
  updateIntervalId = setInterval(updateLayers, 2000);
}

function renderLayers(): void {
  if (!listEl) return;
  listEl.innerHTML = '';
  const layers = getAllLayers();

  for (const layer of layers) {
    const row = document.createElement('div');
    row.setAttribute('data-layer-id', layer.id);
    row.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 0;
      border-bottom: 1px solid rgba(200, 170, 100, 0.08);
    `;

    // Icon
    const icon = document.createElement('span');
    icon.style.cssText = 'font-size: 14px; width: 20px; text-align: center; flex-shrink: 0;';
    icon.textContent = LAYER_ICONS[layer.id] || '◆';
    row.appendChild(icon);

    // Info block
    const info = document.createElement('div');
    info.style.cssText = 'flex: 1; min-width: 0;';

    const nameRow = document.createElement('div');
    nameRow.style.cssText = `
      font-family: var(--font-family-mono);
      font-size: 11px;
      font-weight: bold;
      color: var(--color-hud-text);
      letter-spacing: 0.05em;
    `;
    nameRow.textContent = layer.name;
    info.appendChild(nameRow);

    const sourceRow = document.createElement('div');
    sourceRow.style.cssText = `
      font-family: var(--font-family-mono);
      font-size: 8px;
      color: rgba(200, 170, 100, 0.35);
      letter-spacing: 0.05em;
      margin-top: 1px;
    `;
    sourceRow.textContent = `${LAYER_SOURCES[layer.id] || 'unknown'}`;
    sourceRow.setAttribute('data-source', '');
    info.appendChild(sourceRow);

    row.appendChild(info);

    // Count
    const count = document.createElement('span');
    count.setAttribute('data-count', '');
    count.style.cssText = `
      font-family: var(--font-family-mono);
      font-size: 10px;
      color: var(--color-hud-dim);
      min-width: 32px;
      text-align: right;
    `;
    const c = layer.getEntityCount();
    count.textContent = c > 0 ? formatCount(c) : '—';
    row.appendChild(count);

    // Toggle pill
    const pill = document.createElement('div');
    pill.className = `toggle-pill ${layer.isEnabled() ? 'on' : 'off'}`;
    pill.textContent = layer.isEnabled() ? 'ON' : 'OFF';
    pill.addEventListener('click', () => {
      const newState = toggleLayer(layer.id);
      pill.className = `toggle-pill ${newState ? 'on' : 'off'}`;
      pill.textContent = newState ? 'ON' : 'OFF';
    });
    row.appendChild(pill);

    listEl.appendChild(row);
  }
}

function updateLayers(): void {
  if (!listEl) return;
  const layers = getAllLayers();

  if (listEl.childElementCount !== layers.length) {
    renderLayers();
    return;
  }

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const row = listEl.children[i] as HTMLElement;
    if (!row) continue;

    const countEl = row.querySelector('[data-count]') as HTMLElement;
    if (countEl) {
      const c = layer.getEntityCount();
      countEl.textContent = c > 0 ? formatCount(c) : '—';
    }

    const pill = row.querySelector('.toggle-pill') as HTMLElement;
    if (pill) {
      pill.className = `toggle-pill ${layer.isEnabled() ? 'on' : 'off'}`;
      pill.textContent = layer.isEnabled() ? 'ON' : 'OFF';
    }
  }
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function destroyLayerControls(): void {
  if (updateIntervalId !== null) {
    clearInterval(updateIntervalId);
    updateIntervalId = null;
  }
  if (panelEl?.parentElement) {
    panelEl.parentElement.removeChild(panelEl);
  }
  panelEl = null;
}
