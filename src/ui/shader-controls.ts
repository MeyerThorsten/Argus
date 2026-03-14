import {
  setMode,
  setParameter,
  getParameters,
  getAvailableModes,
  getCurrentMode,
  getModeParams,
} from '../shaders/pipeline';
import type { ShaderMode } from '../shaders/pipeline';

let panel: HTMLElement | null = null;
let modeButtonsContainer: HTMLElement | null = null;
let slidersContainer: HTMLElement | null = null;
let collapsed = false;

export function initShaderControls(overlay: HTMLElement): void {
  // ── Bottom-center: Style presets bar ──
  const presetsBar = document.createElement('div');
  presetsBar.className = 'hud-panel glow-border';
  presetsBar.style.cssText = `
    position: absolute;
    bottom: 28px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 16px;
    pointer-events: auto;
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  `;

  // Section label
  const label = document.createElement('div');
  label.style.cssText = `
    font-family: var(--font-family-mono);
    font-size: 8px;
    letter-spacing: 0.2em;
    color: var(--color-hud-dim);
  `;
  label.textContent = 'STYLE PRESETS';
  presetsBar.appendChild(label);

  // Mode buttons row
  modeButtonsContainer = document.createElement('div');
  modeButtonsContainer.style.cssText = 'display: flex; gap: 4px;';
  presetsBar.appendChild(modeButtonsContainer);

  // Active style label
  const activeLabel = document.createElement('div');
  activeLabel.id = 'shader-active-label';
  activeLabel.style.cssText = `
    font-family: var(--font-family-mono);
    font-size: 9px;
    letter-spacing: 0.1em;
    color: var(--color-hud-dim);
  `;
  activeLabel.innerHTML = `STYLE <span style="color: var(--color-hud-accent); font-weight: bold;">NONE</span>`;
  presetsBar.appendChild(activeLabel);

  overlay.appendChild(presetsBar);

  // ── Right side: Parameters panel ──
  panel = document.createElement('div');
  panel.className = 'hud-panel glow-border';
  panel.style.cssText = `
    position: absolute;
    top: 140px;
    right: 24px;
    width: 220px;
    padding: 0;
    pointer-events: auto;
    z-index: 100;
  `;

  // Section header
  const header = document.createElement('div');
  header.className = 'section-header';
  header.style.cssText = 'padding: 8px 12px;';
  header.innerHTML = `
    <span style="font-family: var(--font-family-mono); font-size: 9px; letter-spacing: 0.2em; color: var(--color-hud-dim);">PARAMETERS</span>
    <span class="section-line"></span>
    <span class="section-toggle" id="params-toggle-icon">-</span>
  `;
  header.addEventListener('click', () => {
    collapsed = !collapsed;
    if (slidersContainer) slidersContainer.style.display = collapsed ? 'none' : 'block';
    const icon = document.getElementById('params-toggle-icon');
    if (icon) icon.textContent = collapsed ? '+' : '-';
  });
  panel.appendChild(header);

  slidersContainer = document.createElement('div');
  slidersContainer.style.cssText = 'padding: 0 12px 10px 12px;';
  panel.appendChild(slidersContainer);

  overlay.appendChild(panel);

  renderModeButtons();
  renderSliders();
}

function renderModeButtons(): void {
  if (!modeButtonsContainer) return;
  modeButtonsContainer.innerHTML = '';
  const modes = getAvailableModes();
  const current = getCurrentMode();

  for (const mode of modes) {
    const btn = document.createElement('button');
    btn.textContent = mode.toUpperCase();
    btn.style.cssText = `
      font-family: var(--font-family-mono);
      font-size: 9px;
      letter-spacing: 0.1em;
      padding: 4px 12px;
      border-radius: 3px;
      cursor: pointer;
      transition: all 0.2s;
      pointer-events: auto;
      font-weight: bold;
    `;

    if (mode === current) {
      btn.style.background = 'rgba(92, 184, 196, 0.2)';
      btn.style.color = '#5cb8c4';
      btn.style.border = '1px solid rgba(92, 184, 196, 0.5)';
      btn.style.boxShadow = '0 0 8px rgba(92, 184, 196, 0.15)';
    } else {
      btn.style.background = 'rgba(255, 255, 255, 0.04)';
      btn.style.color = 'rgba(200, 170, 100, 0.5)';
      btn.style.border = '1px solid rgba(200, 170, 100, 0.15)';
    }

    btn.addEventListener('mouseenter', () => {
      if (mode !== getCurrentMode()) {
        btn.style.background = 'rgba(200, 170, 100, 0.08)';
      }
    });
    btn.addEventListener('mouseleave', () => {
      if (mode !== getCurrentMode()) {
        btn.style.background = 'rgba(255, 255, 255, 0.04)';
      }
    });

    btn.addEventListener('click', () => {
      setMode(mode as ShaderMode);
      renderModeButtons();
      renderSliders();
      // Update active label
      const activeLabel = document.getElementById('shader-active-label');
      if (activeLabel) {
        activeLabel.innerHTML = `STYLE <span style="color: var(--color-hud-accent); font-weight: bold;">${mode.toUpperCase()}</span>`;
      }
    });
    modeButtonsContainer.appendChild(btn);
  }
}

function renderSliders(): void {
  if (!slidersContainer) return;
  slidersContainer.innerHTML = '';

  const current = getCurrentMode();
  const params = getModeParams(current);
  const values = getParameters();

  if (params.length > 0) {
    for (const param of params) {
      const val = values[param.name] ?? param.default;
      slidersContainer.appendChild(createSlider(param.name, val, param.min, param.max, param.step, (v) => {
        setParameter(param.name, v);
      }));
    }
  }

  // Separator
  const sep = document.createElement('div');
  sep.style.cssText = 'border-bottom: 1px solid rgba(200, 170, 100, 0.1); margin: 8px 0;';
  slidersContainer.appendChild(sep);

  // Global sliders
  const globalLabel = document.createElement('div');
  globalLabel.style.cssText = `
    font-family: var(--font-family-mono);
    font-size: 8px;
    letter-spacing: 0.15em;
    color: var(--color-hud-dim);
    margin-bottom: 6px;
  `;
  globalLabel.textContent = 'GLOBAL';
  slidersContainer.appendChild(globalLabel);

  slidersContainer.appendChild(createSlider('Bloom', 0, 0, 2, 0.1, () => { /* placeholder */ }));
  slidersContainer.appendChild(createSlider('Sharpen', 0, 0, 2, 0.1, () => { /* placeholder */ }));
  slidersContainer.appendChild(createSlider('Pixelation', 1, 1, 20, 1, () => { /* placeholder */ }));
}

function createSlider(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  onChange: (value: number) => void,
): HTMLElement {
  const row = document.createElement('div');
  row.style.cssText = 'margin-bottom: 6px;';

  const labelRow = document.createElement('div');
  labelRow.style.cssText = `
    display: flex;
    justify-content: space-between;
    font-family: var(--font-family-mono);
    font-size: 9px;
    margin-bottom: 3px;
  `;

  const labelSpan = document.createElement('span');
  labelSpan.style.cssText = 'color: var(--color-hud-text); letter-spacing: 0.1em;';
  labelSpan.textContent = label;

  const valueSpan = document.createElement('span');
  valueSpan.style.color = 'var(--color-hud-accent)';
  const pct = Math.round(((value - min) / (max - min)) * 100);
  valueSpan.textContent = `${pct}%`;

  labelRow.appendChild(labelSpan);
  labelRow.appendChild(valueSpan);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(min);
  slider.max = String(max);
  slider.step = String(step);
  slider.value = String(value);
  slider.className = 'w-full';
  slider.style.pointerEvents = 'auto';

  slider.addEventListener('input', () => {
    const v = parseFloat(slider.value);
    const p = Math.round(((v - min) / (max - min)) * 100);
    valueSpan.textContent = `${p}%`;
    onChange(v);
  });

  row.appendChild(labelRow);
  row.appendChild(slider);
  return row;
}
