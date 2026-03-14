// ── Timeline Panel ──
// Allows scrubbing through historical data for satellite, aircraft, military layers

import {
  getSnapshotAt,
  getStorageStats,
  type HistoricalStore,
  type HistoricalSnapshot,
} from '../utils/historical-db';

export interface TimelineCallbacks {
  onTimeChange: (store: HistoricalStore, snapshot: HistoricalSnapshot) => void;
  onLiveMode: () => void;
}

let panel: HTMLElement | null = null;
let isLive = true;
let currentStore: HistoricalStore = 'aircraft';
let callbacks: TimelineCallbacks | null = null;
let selectedTimestamp = 0;
let rangeOldest = 0;
let rangeNewest = 0;
let statsInterval: ReturnType<typeof setInterval> | null = null;

export function initTimelinePanel(
  overlay: HTMLElement,
  cb: TimelineCallbacks,
): void {
  callbacks = cb;

  panel = document.createElement('div');
  panel.id = 'timeline-panel';
  panel.className = 'hud-panel glow-border';
  panel.style.cssText = `
    position: absolute;
    bottom: 52px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 80;
    display: none;
    min-width: 600px;
    max-width: 900px;
    padding: 10px 16px;
    font-family: var(--font-family-mono);
    font-size: 9px;
    color: var(--color-hud-text);
    background: rgba(10, 10, 15, 0.94);
    border: 1px solid rgba(200, 170, 100, 0.3);
    pointer-events: auto;
  `;

  panel.innerHTML = buildPanelHTML();
  overlay.appendChild(panel);

  attachEvents();
  updateStats();

  // Refresh stats every 30s
  statsInterval = setInterval(updateStats, 30_000);
}

function buildPanelHTML(): string {
  return `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
      <div style="display: flex; align-items: center; gap: 12px;">
        <span style="color: var(--color-hud-accent); letter-spacing: 0.15em; font-size: 11px;">TIMELINE</span>
        <select id="timeline-store" style="
          background: rgba(30,30,40,0.8); border: 1px solid rgba(200,170,100,0.3);
          color: var(--color-hud-text); font-family: var(--font-family-mono);
          font-size: 9px; padding: 2px 6px; cursor: pointer;
        ">
          <option value="aircraft">AIRCRAFT</option>
          <option value="military">MILITARY</option>
          <option value="satellites">SATELLITES</option>
        </select>
        <span id="timeline-status" style="color: rgba(0,255,136,0.8); letter-spacing: 0.1em;">● LIVE</span>
      </div>
      <div style="display: flex; gap: 6px;">
        <button id="timeline-live-btn" class="timeline-btn" style="color: #00ff88;">LIVE</button>
        <button id="timeline-close-btn" class="timeline-btn">X</button>
      </div>
    </div>

    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
      <span id="timeline-oldest" style="color: var(--color-hud-accent); min-width: 70px; text-align: right;">--</span>
      <input id="timeline-slider" type="range" min="0" max="100" value="100" style="
        flex: 1; height: 4px; -webkit-appearance: none; appearance: none;
        background: linear-gradient(to right, rgba(200,170,100,0.2), rgba(200,170,100,0.5));
        border-radius: 2px; outline: none; cursor: pointer;
      " />
      <span id="timeline-newest" style="color: var(--color-hud-accent); min-width: 70px;">NOW</span>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: center;">
      <div style="display: flex; gap: 8px;">
        <button id="timeline-back-1h" class="timeline-btn">-1H</button>
        <button id="timeline-back-6h" class="timeline-btn">-6H</button>
        <button id="timeline-back-1d" class="timeline-btn">-1D</button>
        <button id="timeline-back-7d" class="timeline-btn">-7D</button>
        <button id="timeline-back-30d" class="timeline-btn">-30D</button>
      </div>
      <span id="timeline-current-time" style="
        color: var(--color-hud-text); letter-spacing: 0.08em; font-size: 10px;
      ">--</span>
      <div id="timeline-stats" style="color: rgba(200,170,100,0.5); font-size: 8px;">
        -- snapshots
      </div>
    </div>
  `;
}

function attachEvents(): void {
  if (!panel) return;

  const slider = panel.querySelector('#timeline-slider') as HTMLInputElement;
  const storeSelect = panel.querySelector('#timeline-store') as HTMLSelectElement;
  const liveBtn = panel.querySelector('#timeline-live-btn') as HTMLButtonElement;
  const closeBtn = panel.querySelector('#timeline-close-btn') as HTMLButtonElement;

  slider.addEventListener('input', () => {
    const pct = parseInt(slider.value, 10) / 100;
    if (pct >= 0.99) {
      goLive();
    } else {
      const ts = rangeOldest + pct * (rangeNewest - rangeOldest);
      void seekTo(ts);
    }
  });

  storeSelect.addEventListener('change', () => {
    currentStore = storeSelect.value as HistoricalStore;
    void updateTimeRange();
    if (isLive) {
      goLive();
    } else {
      void seekTo(selectedTimestamp);
    }
  });

  liveBtn.addEventListener('click', goLive);
  closeBtn.addEventListener('click', () => {
    if (panel) panel.style.display = 'none';
    goLive();
  });

  // Quick jump buttons
  const jumpMap: Record<string, number> = {
    'timeline-back-1h': 60 * 60 * 1000,
    'timeline-back-6h': 6 * 60 * 60 * 1000,
    'timeline-back-1d': 24 * 60 * 60 * 1000,
    'timeline-back-7d': 7 * 24 * 60 * 60 * 1000,
    'timeline-back-30d': 30 * 24 * 60 * 60 * 1000,
  };

  for (const [id, offset] of Object.entries(jumpMap)) {
    panel.querySelector(`#${id}`)?.addEventListener('click', () => {
      void seekTo(Date.now() - offset);
    });
  }
}

function goLive(): void {
  isLive = true;
  selectedTimestamp = Date.now();

  const statusEl = panel?.querySelector('#timeline-status');
  if (statusEl) {
    statusEl.textContent = '● LIVE';
    (statusEl as HTMLElement).style.color = 'rgba(0,255,136,0.8)';
  }

  const slider = panel?.querySelector('#timeline-slider') as HTMLInputElement | null;
  if (slider) slider.value = '100';

  const timeEl = panel?.querySelector('#timeline-current-time');
  if (timeEl) timeEl.textContent = 'NOW';

  callbacks?.onLiveMode();
}

async function seekTo(timestamp: number): Promise<void> {
  isLive = false;
  selectedTimestamp = timestamp;

  const statusEl = panel?.querySelector('#timeline-status');
  if (statusEl) {
    statusEl.textContent = '● HISTORICAL';
    (statusEl as HTMLElement).style.color = 'rgba(255,102,0,0.8)';
  }

  const timeEl = panel?.querySelector('#timeline-current-time');
  if (timeEl) {
    const d = new Date(timestamp);
    timeEl.textContent = formatDateTime(d);
  }

  // Update slider position
  if (rangeNewest > rangeOldest) {
    const pct = Math.max(0, Math.min(100,
      ((timestamp - rangeOldest) / (rangeNewest - rangeOldest)) * 100
    ));
    const slider = panel?.querySelector('#timeline-slider') as HTMLInputElement | null;
    if (slider) slider.value = String(Math.round(pct));
  }

  // Fetch and deliver snapshot
  const snapshot = await getSnapshotAt(currentStore, timestamp);
  if (snapshot && callbacks) {
    callbacks.onTimeChange(currentStore, snapshot);
  }
}

async function updateTimeRange(): Promise<void> {
  const stats = await getStorageStats();
  const info = stats[currentStore];

  if (info.range) {
    rangeOldest = info.range.oldest;
    rangeNewest = info.range.newest;

    const oldestEl = panel?.querySelector('#timeline-oldest');
    if (oldestEl) oldestEl.textContent = formatDate(new Date(rangeOldest));

    const newestEl = panel?.querySelector('#timeline-newest');
    if (newestEl) newestEl.textContent = 'NOW';
  }
}

async function updateStats(): Promise<void> {
  if (!panel) return;

  try {
    const stats = await getStorageStats();
    const info = stats[currentStore];

    const statsEl = panel.querySelector('#timeline-stats');
    if (statsEl) {
      statsEl.textContent = `${info.count.toLocaleString()} snapshots`;
    }

    if (info.range) {
      rangeOldest = info.range.oldest;
      rangeNewest = info.range.newest;

      const oldestEl = panel.querySelector('#timeline-oldest');
      if (oldestEl) oldestEl.textContent = formatDate(new Date(rangeOldest));
    }
  } catch {
    // Stats unavailable
  }
}

function formatDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const y = String(d.getFullYear()).slice(2);
  return `${m}/${day}/${y}`;
}

function formatDateTime(d: Date): string {
  const date = formatDate(d);
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${date} ${h}:${min} UTC`;
}

// ── Public API ──

export function showTimeline(): void {
  if (panel) {
    panel.style.display = 'block';
    void updateStats();
    void updateTimeRange();
  }
}

export function hideTimeline(): void {
  if (panel) panel.style.display = 'none';
  goLive();
}

export function toggleTimeline(): void {
  if (panel) {
    if (panel.style.display === 'none') {
      showTimeline();
    } else {
      hideTimeline();
    }
  }
}

export function isTimelineLive(): boolean {
  return isLive;
}

export function getSelectedTimestamp(): number {
  return isLive ? Date.now() : selectedTimestamp;
}

export function destroyTimeline(): void {
  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
  if (panel) {
    panel.remove();
    panel = null;
  }
}
