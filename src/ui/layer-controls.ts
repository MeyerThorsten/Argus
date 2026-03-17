import { toggleLayer, getAllLayers } from '../layers/layer-manager';
import {
  getLayerSourceOption,
  getLayerSourceOptions,
  getPrimarySourceLabel,
  type LayerSourceOption,
} from '../config/layer-sources';
import type { DataLayer } from '../types';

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
  alerts: '⚠',
  eonet: '🌎',
  watercams: '🌊',
  ships: '⛴',
};

let panelEl: HTMLElement | null = null;
let listEl: HTMLElement | null = null;
let updateIntervalId: ReturnType<typeof setInterval> | null = null;
let collapsed = false;

type SourceSelectableLayer = DataLayer & Required<Pick<DataLayer, 'getActiveSource' | 'setActiveSource'>>;
type MergedSourceLayer = DataLayer & Required<Pick<DataLayer, 'getActiveSources'>>;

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
    sourceRow.textContent = getCurrentSourceLabel(layer);
    sourceRow.setAttribute('data-source', '');
    info.appendChild(sourceRow);

    const options = getLayerSourceOptions(layer.id);
    if (options.length > 0) {
      info.appendChild(renderSourceOptions(layer, options));
    }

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

    row.setAttribute('data-source-state', getCurrentSourceState(layer));
    listEl.appendChild(row);
  }
}

function renderSourceOptions(layer: DataLayer, options: LayerSourceOption[]): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px;';
  const selectable = supportsSourceSelection(layer);
  const mergedSources = supportsMergedSources(layer) ? layer.getActiveSources() : [];
  const activeSource = selectable ? layer.getActiveSource() : null;

  for (const option of options) {
    const chip = document.createElement('button');
    chip.type = 'button';
    const isActive = option.id === activeSource || mergedSources.includes(option.id);
    chip.className = `source-chip source-${option.status}${selectable ? ' selectable' : ''}${isActive ? ' active' : ''}`;
    chip.textContent = option.name;
    chip.title = option.note ? `${option.name}: ${option.note}` : option.name;
    chip.disabled = selectable && option.id === activeSource;

    if (selectable) {
      chip.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (option.id === layer.getActiveSource()) return;
        chip.classList.add('pending');
        try {
          await layer.setActiveSource(option.id);
          renderLayers();
        } catch (err) {
          console.warn(`[LAYERS] Failed to switch ${layer.id} source to ${option.id}:`, err);
          chip.classList.remove('pending');
        }
      });
    }

    wrap.appendChild(chip);
  }

  return wrap;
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

    const currentSourceState = getCurrentSourceState(layer);
    if (row.getAttribute('data-source-state') !== currentSourceState) {
      renderLayers();
      return;
    }

    const sourceEl = row.querySelector('[data-source]') as HTMLElement;
    if (sourceEl) {
      sourceEl.textContent = getCurrentSourceLabel(layer);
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

function supportsSourceSelection(layer: DataLayer): layer is SourceSelectableLayer {
  return typeof layer.getActiveSources !== 'function'
    && typeof layer.getActiveSource === 'function'
    && typeof layer.setActiveSource === 'function';
}

function supportsMergedSources(layer: DataLayer): layer is MergedSourceLayer {
  return typeof layer.getActiveSources === 'function';
}

function getCurrentSourceId(layer: DataLayer): string {
  if (typeof layer.getActiveSource === 'function') {
    return layer.getActiveSource() ?? '';
  }
  return '';
}

function getCurrentSourceState(layer: DataLayer): string {
  if (supportsMergedSources(layer)) {
    return layer.getActiveSources().join(',');
  }
  return getCurrentSourceId(layer);
}

function getCurrentSourceLabel(layer: DataLayer): string {
  if (supportsMergedSources(layer)) {
    const activeSources = layer.getActiveSources();
    if (activeSources.length > 1) return 'MERGED';
    const singleSource = activeSources[0];
    const activeOption = getLayerSourceOption(layer.id, singleSource);
    return activeOption?.name ?? getPrimarySourceLabel(layer.id);
  }

  const activeOption = getLayerSourceOption(layer.id, getCurrentSourceId(layer));
  return activeOption?.name ?? getPrimarySourceLabel(layer.id);
}
