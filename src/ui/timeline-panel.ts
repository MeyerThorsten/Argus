// ── Intelligence Timeline Panel ──
// Multi-lane scrubber with per-store availability heatmaps,
// simultaneous rendering across all stores, and playback controls.

import {
  getSnapshotAt,
  getStorageStats,
  getCoverage,
  type HistoricalStore,
  type HistoricalSnapshot,
  type CoverageBucket,
} from '../utils/historical-db';

const STORES: HistoricalStore[] = ['satellites', 'aircraft', 'military'];
const STORE_COLORS: Record<HistoricalStore, string> = {
  satellites: '#00ffff',
  aircraft: '#00ff88',
  military: '#ff6600',
};
const STORE_LABELS: Record<HistoricalStore, string> = {
  satellites: 'SAT',
  aircraft: 'AIR',
  military: 'MIL',
};

const LANE_BUCKETS = 120;
const PLAYBACK_SPEEDS = [1, 10, 60, 360];
const PLAYBACK_STEP_MS = 200; // animation frame interval

export interface TimelineCallbacks {
  onTimeChange: (store: HistoricalStore, snapshot: HistoricalSnapshot) => void;
  onLiveMode: () => void;
}

let panel: HTMLElement | null = null;
let isLive = true;
let callbacks: TimelineCallbacks | null = null;
let selectedTimestamp = 0;
let rangeOldest = 0;
let rangeNewest = 0;
let statsInterval: ReturnType<typeof setInterval> | null = null;
let playbackTimer: ReturnType<typeof setInterval> | null = null;
let playbackSpeedIndex = 1; // default 10x
let isPlaying = false;
let totalSnapshots = 0;
let coverageData: Record<HistoricalStore, CoverageBucket[]> = {
  satellites: [],
  aircraft: [],
  military: [],
};

// ── Init ──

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
    bottom: 8px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 110;
    display: none;
    width: calc(100vw - 80px);
    max-width: 1100px;
    padding: 10px 16px 8px;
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
  statsInterval = setInterval(refreshData, 30_000);
}

// ── HTML ──

function buildPanelHTML(): string {
  return `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
      <div style="display: flex; align-items: center; gap: 10px;">
        <span style="color: var(--color-hud-accent); letter-spacing: 0.15em; font-size: 11px;">INTELLIGENCE TIMELINE</span>
        <span id="tl-status" style="color: rgba(0,255,136,0.8); letter-spacing: 0.1em; font-size: 9px;">● LIVE</span>
      </div>
      <div style="display: flex; align-items: center; gap: 8px;">
        <span id="tl-snap-count" style="color: rgba(200,170,100,0.4); font-size: 8px;">--</span>
        <button id="tl-close" class="timeline-btn">X</button>
      </div>
    </div>

    <!-- Availability lanes -->
    <div id="tl-lanes" style="position: relative; margin-bottom: 2px;">
      ${STORES.map((store) => `
        <div style="display: flex; align-items: center; gap: 4px; margin-bottom: 1px;">
          <span style="font-size: 7px; width: 26px; text-align: right; color: ${STORE_COLORS[store]}; letter-spacing: 0.05em;">${STORE_LABELS[store]}</span>
          <canvas id="tl-lane-${store}" height="8" style="flex: 1; height: 8px; cursor: pointer;"></canvas>
        </div>
      `).join('')}

      <!-- Playhead (positioned over the lanes) -->
      <div id="tl-playhead" style="
        position: absolute; top: 0; bottom: 0; width: 2px;
        background: var(--color-hud-accent);
        box-shadow: 0 0 6px var(--color-hud-accent);
        pointer-events: none;
        right: 0; transition: left 0.1s linear;
      "></div>
    </div>

    <!-- Scrubber track -->
    <div style="display: flex; align-items: center; gap: 4px; margin-bottom: 4px;">
      <span id="tl-oldest" style="font-size: 7px; width: 52px; text-align: right; color: rgba(200,170,100,0.4);">--</span>
      <div id="tl-scrubber-track" style="flex: 1; position: relative; height: 12px; cursor: pointer; margin-left: 30px;">
        <div style="position: absolute; top: 5px; left: 0; right: 0; height: 2px; background: rgba(200,170,100,0.12);"></div>
        <div id="tl-scrubber-thumb" style="
          position: absolute; top: 1px; width: 10px; height: 10px;
          background: var(--color-hud-accent); border-radius: 50%;
          box-shadow: 0 0 6px var(--color-hud-accent);
          transform: translateX(-5px);
          right: 0;
          cursor: grab;
        "></div>
      </div>
      <span id="tl-newest" style="font-size: 7px; width: 52px; color: rgba(200,170,100,0.4);">NOW</span>
    </div>

    <!-- Controls -->
    <div style="display: flex; justify-content: space-between; align-items: center;">
      <div style="display: flex; gap: 4px;">
        <button id="tl-jump-1h" class="timeline-btn">-1H</button>
        <button id="tl-jump-6h" class="timeline-btn">-6H</button>
        <button id="tl-jump-1d" class="timeline-btn">-1D</button>
        <button id="tl-jump-7d" class="timeline-btn">-7D</button>
      </div>

      <div style="display: flex; align-items: center; gap: 6px;">
        <button id="tl-step-back" class="timeline-btn" title="Step back">◀◀</button>
        <button id="tl-play" class="timeline-btn" style="min-width: 60px; color: var(--color-hud-accent);">▶ PLAY</button>
        <button id="tl-step-fwd" class="timeline-btn" title="Step forward">▶▶</button>
        <button id="tl-speed" class="timeline-btn" style="min-width: 36px; font-size: 8px;">10×</button>
      </div>

      <div style="display: flex; align-items: center; gap: 8px;">
        <span id="tl-current-time" style="color: var(--color-hud-text); letter-spacing: 0.08em; font-size: 10px;">--</span>
        <button id="tl-live" class="timeline-btn" style="color: #00ff88; border-color: rgba(0,255,136,0.4);">● LIVE</button>
      </div>
    </div>
  `;
}

// ── Events ──

function attachEvents(): void {
  if (!panel) return;

  const el = (id: string) => panel!.querySelector(`#${id}`) as HTMLElement;

  // Scrubber drag
  const track = el('tl-scrubber-track');
  let dragging = false;

  const scrubFromEvent = (e: MouseEvent) => {
    const rect = track.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (pct >= 0.995) {
      goLive();
    } else {
      const ts = rangeOldest + pct * (rangeNewest - rangeOldest);
      void seekTo(ts);
    }
  };

  track.addEventListener('mousedown', (e) => {
    dragging = true;
    scrubFromEvent(e as MouseEvent);
  });
  document.addEventListener('mousemove', (e) => {
    if (dragging) scrubFromEvent(e);
  });
  document.addEventListener('mouseup', () => { dragging = false; });

  // Lane clicks — same scrubbing
  for (const store of STORES) {
    const canvas = el(`tl-lane-${store}`) as HTMLCanvasElement;
    canvas.addEventListener('click', (e) => {
      const rect = canvas.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      if (pct >= 0.995) {
        goLive();
      } else {
        const ts = rangeOldest + pct * (rangeNewest - rangeOldest);
        void seekTo(ts);
      }
    });
  }

  // Jump buttons
  const jumpMap: Record<string, number> = {
    'tl-jump-1h': 60 * 60 * 1000,
    'tl-jump-6h': 6 * 60 * 60 * 1000,
    'tl-jump-1d': 24 * 60 * 60 * 1000,
    'tl-jump-7d': 7 * 24 * 60 * 60 * 1000,
  };
  for (const [id, offset] of Object.entries(jumpMap)) {
    el(id).addEventListener('click', () => void seekTo(Date.now() - offset));
  }

  // Transport controls
  el('tl-play').addEventListener('click', togglePlayback);
  el('tl-step-back').addEventListener('click', () => stepTime(-1));
  el('tl-step-fwd').addEventListener('click', () => stepTime(1));
  el('tl-speed').addEventListener('click', cycleSpeed);
  el('tl-live').addEventListener('click', goLive);
  el('tl-close').addEventListener('click', () => {
    if (panel) panel.style.display = 'none';
    stopPlayback();
    goLive();
  });
}

// ── Playback ──

function togglePlayback(): void {
  if (isPlaying) {
    stopPlayback();
  } else {
    startPlayback();
  }
}

function startPlayback(): void {
  if (isLive) {
    // Start from 1 hour ago
    void seekTo(Date.now() - 60 * 60 * 1000);
  }

  isPlaying = true;
  updatePlayButton();

  playbackTimer = setInterval(() => {
    const speed = PLAYBACK_SPEEDS[playbackSpeedIndex];
    const stepMs = speed * 1000 * (PLAYBACK_STEP_MS / 1000);
    const newTs = selectedTimestamp + stepMs;

    if (newTs >= Date.now()) {
      stopPlayback();
      goLive();
      return;
    }

    void seekTo(newTs);
  }, PLAYBACK_STEP_MS);
}

function stopPlayback(): void {
  isPlaying = false;
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  updatePlayButton();
}

function updatePlayButton(): void {
  const btn = panel?.querySelector('#tl-play') as HTMLElement | null;
  if (btn) {
    btn.textContent = isPlaying ? '⏸ PAUSE' : '▶ PLAY';
  }
}

function cycleSpeed(): void {
  playbackSpeedIndex = (playbackSpeedIndex + 1) % PLAYBACK_SPEEDS.length;
  const speedBtn = panel?.querySelector('#tl-speed') as HTMLElement | null;
  if (speedBtn) {
    speedBtn.textContent = `${PLAYBACK_SPEEDS[playbackSpeedIndex]}×`;
  }
}

function stepTime(direction: 1 | -1): void {
  // Step 5 minutes in the given direction
  const stepMs = 5 * 60 * 1000;
  const newTs = (isLive ? Date.now() : selectedTimestamp) + direction * stepMs;

  if (newTs >= Date.now()) {
    goLive();
  } else {
    void seekTo(newTs);
  }
}

// ── Navigation ──

function goLive(): void {
  isLive = true;
  selectedTimestamp = Date.now();
  stopPlayback();

  const statusEl = panel?.querySelector('#tl-status') as HTMLElement | null;
  if (statusEl) {
    statusEl.textContent = '● LIVE';
    statusEl.style.color = 'rgba(0,255,136,0.8)';
  }

  const timeEl = panel?.querySelector('#tl-current-time');
  if (timeEl) timeEl.textContent = 'NOW';

  updatePlayhead(1);
  callbacks?.onLiveMode();
}

async function seekTo(timestamp: number): Promise<void> {
  isLive = false;
  selectedTimestamp = Math.max(rangeOldest, Math.min(timestamp, Date.now()));

  // Update UI
  const statusEl = panel?.querySelector('#tl-status') as HTMLElement | null;
  if (statusEl) {
    statusEl.textContent = '● HISTORICAL';
    statusEl.style.color = 'rgba(255,102,0,0.8)';
  }

  const timeEl = panel?.querySelector('#tl-current-time');
  if (timeEl) {
    timeEl.textContent = formatDateTime(new Date(selectedTimestamp));
  }

  // Update playhead position
  if (rangeNewest > rangeOldest) {
    const pct = (selectedTimestamp - rangeOldest) / (rangeNewest - rangeOldest);
    updatePlayhead(pct);
  }

  // Fetch snapshots for ALL stores simultaneously
  const results = await Promise.all(
    STORES.map(async (store) => {
      const snapshot = await getSnapshotAt(store, selectedTimestamp);
      return { store, snapshot };
    }),
  );

  // Deliver all snapshots to callbacks
  for (const { store, snapshot } of results) {
    if (snapshot && callbacks) {
      callbacks.onTimeChange(store, snapshot);
    }
  }
}

function updatePlayhead(pct: number): void {
  const playhead = panel?.querySelector('#tl-playhead') as HTMLElement | null;
  const thumb = panel?.querySelector('#tl-scrubber-thumb') as HTMLElement | null;

  if (playhead) {
    // The lanes container starts after the 30px label area
    const laneOffset = 30; // label width + gap
    const lanes = panel?.querySelector('#tl-lanes') as HTMLElement | null;
    if (lanes) {
      const lanesWidth = lanes.clientWidth - laneOffset;
      const leftPx = laneOffset + pct * lanesWidth;
      playhead.style.left = `${leftPx}px`;
      playhead.style.right = 'auto';
    }
  }

  if (thumb) {
    thumb.style.left = `${pct * 100}%`;
    thumb.style.right = 'auto';
  }
}

// ── Coverage Rendering ──

async function refreshData(): Promise<void> {
  if (!panel) return;

  try {
    const stats = await getStorageStats();
    let total = 0;
    let oldest = Infinity;
    let newest = 0;

    for (const store of STORES) {
      const info = stats[store];
      if (info) {
        total += info.count;
        if (info.range) {
          oldest = Math.min(oldest, info.range.oldest);
          newest = Math.max(newest, info.range.newest);
        }
      }
    }

    totalSnapshots = total;
    if (oldest < Infinity && newest > 0) {
      rangeOldest = oldest;
      rangeNewest = newest;
    } else {
      // No data — default to last 24h
      rangeNewest = Date.now();
      rangeOldest = rangeNewest - 24 * 60 * 60 * 1000;
    }

    // Update labels
    const countEl = panel.querySelector('#tl-snap-count');
    if (countEl) countEl.textContent = `${totalSnapshots.toLocaleString()} SNAPSHOTS`;

    const oldestEl = panel.querySelector('#tl-oldest');
    if (oldestEl) oldestEl.textContent = formatDateShort(new Date(rangeOldest));

    // Fetch coverage for all stores
    const coverageResults = await Promise.all(
      STORES.map(async (store) => ({
        store,
        buckets: await getCoverage(store, rangeOldest, rangeNewest, LANE_BUCKETS),
      })),
    );

    for (const { store, buckets } of coverageResults) {
      coverageData[store] = buckets;
      renderLane(store);
    }
  } catch {
    // Stats unavailable
  }
}

function renderLane(store: HistoricalStore): void {
  const canvas = panel?.querySelector(`#tl-lane-${store}`) as HTMLCanvasElement | null;
  if (!canvas) return;

  // Set canvas width to match CSS width
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * (window.devicePixelRatio || 1);
  canvas.height = 8 * (window.devicePixelRatio || 1);

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
  const width = rect.width;
  const height = 8;
  const color = STORE_COLORS[store];

  // Clear
  ctx.clearRect(0, 0, width, height);

  const buckets = coverageData[store];
  if (buckets.length === 0) {
    // No data — draw dashed empty lane
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    return;
  }

  // Find max count for normalization
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const bucketWidth = width / buckets.length;

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    if (bucket.count === 0) continue;

    const intensity = 0.1 + 0.5 * (bucket.count / maxCount);
    ctx.fillStyle = hexToRgba(color, intensity);
    ctx.fillRect(i * bucketWidth, 0, bucketWidth - 0.5, height);
  }
}

// ── Formatting ──

function formatDateShort(d: Date): string {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]}`;
}

function formatDateTime(d: Date): string {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const day = String(d.getDate()).padStart(2, '0');
  const mon = months[d.getMonth()];
  const year = d.getFullYear();
  const h = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const sec = String(d.getUTCSeconds()).padStart(2, '0');
  return `${day} ${mon} ${year} ${h}:${min}:${sec}Z`;
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// ── Public API ──

export function showTimeline(): void {
  if (panel) {
    panel.style.display = 'block';
    void refreshData();
    // Push locations bar above the timeline
    const locBar = document.getElementById('locations-bar') as HTMLElement | null;
    if (locBar && locBar.style.bottom) {
      locBar.dataset.origBottom = locBar.style.bottom;
      locBar.style.bottom = '140px';
    }
  }
}

export function hideTimeline(): void {
  if (panel) panel.style.display = 'none';
  stopPlayback();
  goLive();
  // Restore locations bar position
  const locBar = document.getElementById('locations-bar') as HTMLElement | null;
  if (locBar && locBar.dataset.origBottom) {
    locBar.style.bottom = locBar.dataset.origBottom;
  }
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
  stopPlayback();
  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
  if (panel) {
    panel.remove();
    panel = null;
  }
}
