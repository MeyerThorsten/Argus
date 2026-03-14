import { getCurrentPosition, isFlying, getCurrentTarget } from '../core/camera';
import { getCurrentMode } from '../shaders/pipeline';

let hudContainer: HTMLElement | null = null;
let frameCount = 0;
let lastFpsTime = 0;
let currentFps = 0;

function toDMS(deg: number, isLat: boolean): string {
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const m = Math.floor((abs - d) * 60);
  const s = ((abs - d - m / 60) * 3600).toFixed(2);
  const dir = isLat ? (deg >= 0 ? 'N' : 'S') : (deg >= 0 ? 'E' : 'W');
  return `${String(d).padStart(isLat ? 2 : 3, '0')}°${String(m).padStart(2, '0')}'${s}"${dir}`;
}

export function initHUD(overlay: HTMLElement): void {
  hudContainer = overlay;

  // ── Viewport frame with corner brackets ──
  const frame = document.createElement('div');
  frame.className = 'viewport-frame';
  frame.innerHTML = `
    <div class="corner-bracket tl"></div>
    <div class="corner-bracket tr"></div>
    <div class="corner-bracket bl"></div>
    <div class="corner-bracket br"></div>
  `;
  document.body.appendChild(frame);

  // ── Edge data strips ──
  const leftStrip = document.createElement('div');
  leftStrip.className = 'edge-strip left';
  leftStrip.id = 'edge-left';
  leftStrip.textContent = 'COLL: --:--:--- DNA: -- SRC: ---';
  document.body.appendChild(leftStrip);

  const rightStrip = document.createElement('div');
  rightStrip.className = 'edge-strip right';
  rightStrip.id = 'edge-right';
  rightStrip.textContent = 'BAND: PAN BITS: 11 LVL: 1A';
  document.body.appendChild(rightStrip);

  // ── Top-left: Branding + classification + coordinates ──
  const topLeft = document.createElement('div');
  topLeft.className = 'absolute top-6 left-8';
  topLeft.style.pointerEvents = 'none';
  topLeft.innerHTML = `
    <div class="argus-title">A R G U S</div>
    <div class="argus-subtitle">THE ALL-SEEING EYE</div>
    <div style="margin-top: 12px; font-family: var(--font-family-mono); font-size: 10px; letter-spacing: 0.15em; color: var(--color-classified);">
      TOP SECRET // SI-TK // NOFORN
    </div>
    <div style="font-family: var(--font-family-mono); font-size: 9px; color: rgba(200,170,100,0.5); margin-top: 2px; letter-spacing: 0.1em;">
      KH11-4094 OPS-4168
    </div>
    <div id="hud-active-mode" style="font-family: var(--font-family-mono); font-size: 16px; font-weight: bold; color: var(--color-hud-accent); margin-top: 4px; letter-spacing: 0.1em;">
      NORMAL
    </div>
    <div style="margin-top: 8px; font-family: var(--font-family-mono); font-size: 8px; color: rgba(200,170,100,0.4); letter-spacing: 0.1em;">
      SUMMARY
    </div>
    <div id="hud-summary" style="font-family: var(--font-family-mono); font-size: 9px; color: var(--color-hud-text); margin-top: 2px; max-width: 320px; letter-spacing: 0.05em;">
    </div>
  `;
  hudContainer.appendChild(topLeft);

  // ── Top-right: REC indicator + active style + timestamp ──
  const topRight = document.createElement('div');
  topRight.className = 'absolute top-6 right-8';
  topRight.style.cssText = 'text-align: right; pointer-events: none;';
  topRight.innerHTML = `
    <div style="font-family: var(--font-family-mono); font-size: 8px; color: rgba(200,170,100,0.4); letter-spacing: 0.15em;">ACTIVE STYLE</div>
    <div id="hud-style-name" style="font-family: var(--font-family-mono); font-size: 18px; font-weight: bold; color: var(--color-hud-accent); letter-spacing: 0.2em;">NONE</div>
    <div style="margin-top: 16px;">
      <span class="rec-dot"></span>
      <span style="font-family: var(--font-family-mono); font-size: 10px; color: var(--color-hud-text); letter-spacing: 0.1em;">REC</span>
      <span id="hud-rec-time" style="font-family: var(--font-family-mono); font-size: 10px; color: var(--color-hud-text); margin-left: 8px; letter-spacing: 0.05em;"></span>
    </div>
    <div style="font-family: var(--font-family-mono); font-size: 9px; color: rgba(200,170,100,0.4); margin-top: 2px; letter-spacing: 0.05em;">
      ORB: 47696 PASS: DESC-284
    </div>
  `;
  hudContainer.appendChild(topRight);

  // ── Bottom-left: DMS coordinates ──
  const coordsPanel = document.createElement('div');
  coordsPanel.className = 'absolute bottom-10 left-8';
  coordsPanel.style.pointerEvents = 'none';
  coordsPanel.innerHTML = `
    <div style="font-family: var(--font-family-mono); font-size: 9px; color: rgba(200,170,100,0.5); letter-spacing: 0.1em; margin-bottom: 2px;">
      <span style="color: rgba(200,170,100,0.3);">&#x2514;</span> MGRS: <span id="hud-mgrs" style="color: var(--color-hud-text);">-- -- ---- ----</span>
    </div>
    <div style="font-family: var(--font-family-mono); font-size: 10px; color: var(--color-hud-text); letter-spacing: 0.05em; padding-left: 10px;">
      <span id="hud-dms-lat">--°--'--"N</span> <span id="hud-dms-lng">---°--'--"E</span>
    </div>
  `;
  hudContainer.appendChild(coordsPanel);

  // ── Bottom status bar ──
  const statusBar = document.createElement('div');
  statusBar.className = 'absolute bottom-0 left-0 right-0';
  statusBar.style.cssText = `
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 20px;
    font-family: var(--font-family-mono);
    font-size: 8px;
    letter-spacing: 0.1em;
    color: rgba(200, 170, 100, 0.35);
    background: rgba(10, 10, 15, 0.7);
    border-top: 1px solid rgba(200, 170, 100, 0.1);
    z-index: 10;
  `;
  statusBar.innerHTML = `
    <div style="display: flex; gap: 16px; align-items: center;">
      <span>SYS:ONLINE</span>
      <span id="hud-fps" style="color: var(--color-hud-green);">60 FPS</span>
      <span id="hud-layers">LAYERS: 0</span>
    </div>
    <div id="hud-flying" style="display: none; color: var(--color-hud-warn); font-weight: bold;"></div>
    <div style="display: flex; gap: 16px; align-items: center;">
      <span id="hud-alt-bar">ALT: 0km</span>
      <span id="hud-time-bar"></span>
    </div>
  `;
  hudContainer.appendChild(statusBar);

  // ── Scanline overlay ──
  const scanlines = document.createElement('div');
  scanlines.className = 'scanline-overlay';
  document.body.appendChild(scanlines);

  requestAnimationFrame(updateHUD);
}

function updateHUD(timestamp: number): void {
  frameCount++;
  if (timestamp - lastFpsTime >= 1000) {
    currentFps = frameCount;
    frameCount = 0;
    lastFpsTime = timestamp;
  }

  const pos = getCurrentPosition();

  // FPS
  const fpsEl = document.getElementById('hud-fps');
  if (fpsEl) fpsEl.textContent = `${currentFps} FPS`;

  // DMS Coordinates
  const dmsLat = document.getElementById('hud-dms-lat');
  const dmsLng = document.getElementById('hud-dms-lng');
  if (dmsLat) dmsLat.textContent = toDMS(pos.lat, true);
  if (dmsLng) dmsLng.textContent = toDMS(pos.lng, false);

  // Altitude in status bar
  const altBar = document.getElementById('hud-alt-bar');
  if (altBar) {
    altBar.textContent = pos.height > 10000
      ? `ALT: ${(pos.height / 1000).toFixed(0)}km`
      : `ALT: ${pos.height.toFixed(0)}m`;
  }

  // Active shader mode
  const modeEl = document.getElementById('hud-active-mode');
  const styleNameEl = document.getElementById('hud-style-name');
  const mode = getCurrentMode().toUpperCase();
  if (modeEl) modeEl.textContent = mode === 'NONE' ? 'NORMAL' : mode;
  if (styleNameEl) styleNameEl.textContent = mode === 'NONE' ? 'NONE' : mode;

  // Summary line
  const summaryEl = document.getElementById('hud-summary');
  if (summaryEl) {
    const alt = pos.height > 10000 ? `${(pos.height / 1000).toFixed(0)}KM` : `${(pos.height / 1000).toFixed(1)}KM`;
    summaryEl.textContent = `${mode === 'NONE' ? 'NORMAL' : mode} GLOBAL ${alt} | HDG ${pos.heading.toFixed(0)}°`;
  }

  // REC timestamp
  const recTime = document.getElementById('hud-rec-time');
  if (recTime) {
    const now = new Date();
    recTime.textContent = now.toISOString().replace('T', ' ').substring(0, 23) + 'Z';
  }

  // Edge strip data
  const edgeLeft = document.getElementById('edge-left');
  if (edgeLeft) {
    const now = new Date();
    const coll = now.toISOString().substring(11, 23);
    edgeLeft.textContent = `COLL: ${coll}  DNA: ${(pos.height / 300).toFixed(1)}  SRC: ${currentFps > 30 ? '342' : '---'}`;
  }

  // UTC clock in status bar
  const timeBar = document.getElementById('hud-time-bar');
  if (timeBar) {
    const now = new Date();
    timeBar.textContent = now.toISOString().replace('T', ' ').substring(0, 19) + ' UTC';
  }

  // Flying indicator
  const flyingEl = document.getElementById('hud-flying');
  if (flyingEl) {
    if (isFlying()) {
      flyingEl.style.display = 'block';
      flyingEl.textContent = `▶ FLYING TO: ${getCurrentTarget()}`;
      flyingEl.className = 'flying-indicator glow-text';
    } else {
      flyingEl.style.display = 'none';
    }
  }

  requestAnimationFrame(updateHUD);
}

export function updateLayerCount(count: number): void {
  const el = document.getElementById('hud-layers');
  if (el) el.textContent = `LAYERS: ${count}`;
}
