/**
 * Shared floating intel panel for clicked entities (aircraft, military, satellites).
 * Renders in the ARGUS HUD style with a close button and auto-dismiss.
 */

let panelEl: HTMLElement | null = null;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

export interface InfoField {
  label: string;
  value: string;
  accent?: boolean; // highlight value in accent color
}

export interface EntityInfo {
  title: string;
  subtitle?: string;
  icon: string;
  color: string; // CSS color for the accent
  fields: InfoField[];
}

function ensurePanel(): HTMLElement {
  if (panelEl) return panelEl;

  panelEl = document.createElement('div');
  panelEl.id = 'entity-info-panel';
  panelEl.className = 'hud-panel glow-border';
  panelEl.style.cssText = `
    position: fixed;
    top: 140px;
    right: 260px;
    width: 260px;
    padding: 0;
    pointer-events: auto;
    z-index: 200;
    display: none;
    transition: opacity 0.2s;
  `;
  document.getElementById('ui-overlay')?.appendChild(panelEl);
  return panelEl;
}

export function showEntityInfo(info: EntityInfo): void {
  const el = ensurePanel();
  if (dismissTimer) clearTimeout(dismissTimer);

  const fieldsHTML = info.fields
    .map((f) => {
      const valStyle = f.accent
        ? `color: ${info.color}; font-weight: bold;`
        : 'color: var(--color-hud-text);';
      return `
        <div style="display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid rgba(200, 170, 100, 0.06);">
          <span style="font-size: 8px; letter-spacing: 0.1em; color: var(--color-hud-dim);">${f.label}</span>
          <span style="font-size: 10px; letter-spacing: 0.05em; ${valStyle}">${f.value}</span>
        </div>`;
    })
    .join('');

  el.innerHTML = `
    <div style="padding: 8px 12px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid rgba(200, 170, 100, 0.15);">
      <span style="font-size: 16px;">${info.icon}</span>
      <div style="flex: 1; min-width: 0;">
        <div style="font-family: var(--font-family-mono); font-size: 11px; font-weight: bold; color: ${info.color}; letter-spacing: 0.1em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${info.title}</div>
        ${info.subtitle ? `<div style="font-family: var(--font-family-mono); font-size: 8px; color: var(--color-hud-dim); letter-spacing: 0.1em; margin-top: 1px;">${info.subtitle}</div>` : ''}
      </div>
      <div id="entity-info-close" style="cursor: pointer; font-size: 14px; color: var(--color-hud-dim); padding: 2px 4px; transition: color 0.2s;">&times;</div>
    </div>
    <div style="padding: 8px 12px;">
      ${fieldsHTML}
    </div>
  `;

  el.style.display = 'block';
  el.style.opacity = '1';

  const closeBtn = document.getElementById('entity-info-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => hideEntityInfo());
    closeBtn.addEventListener('mouseenter', () => { closeBtn.style.color = 'var(--color-hud-text)'; });
    closeBtn.addEventListener('mouseleave', () => { closeBtn.style.color = 'var(--color-hud-dim)'; });
  }
}

export function hideEntityInfo(): void {
  if (panelEl) {
    panelEl.style.opacity = '0';
    setTimeout(() => {
      if (panelEl) panelEl.style.display = 'none';
    }, 200);
  }
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

export function isEntityInfoVisible(): boolean {
  return panelEl?.style.display === 'block';
}
