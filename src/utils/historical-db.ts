// ── Historical Data Client ──
// Queries the ARGUS capture server API for historical snapshots.
// Data is captured and stored by the server (server/index.ts) independently
// of the browser — no IndexedDB needed.

import { LOCAL_API_BASE as API_BASE } from '../config/api';

export type HistoricalStore = 'satellites' | 'aircraft' | 'military';

export interface HistoricalSnapshot {
  timestamp: number;
  entityCount: number;
  data: unknown[];
}

let serverAvailable = true;
let lastCheck = 0;

async function checkServer(): Promise<boolean> {
  // Recheck every 30s if up, every 5 min if down (reduces console noise)
  const recheckInterval = serverAvailable ? 30_000 : 300_000;
  if (Date.now() - lastCheck < recheckInterval) return serverAvailable;
  lastCheck = Date.now();

  try {
    const resp = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(2000) });
    serverAvailable = resp.ok;
  } catch {
    serverAvailable = false;
  }
  return serverAvailable;
}

// ── Read ──

export async function getSnapshots(
  store: HistoricalStore,
  from: number,
  to: number,
  limit = 500,
): Promise<HistoricalSnapshot[]> {
  if (!(await checkServer())) return [];

  try {
    const resp = await fetch(
      `${API_BASE}/snapshots/${store}?from=${from}&to=${to}&limit=${limit}`,
    );
    if (!resp.ok) return [];
    const data = await resp.json() as { snapshots: HistoricalSnapshot[] };
    return data.snapshots;
  } catch {
    return [];
  }
}

export async function getSnapshotAt(
  store: HistoricalStore,
  timestamp: number,
): Promise<HistoricalSnapshot | null> {
  if (!(await checkServer())) return null;

  try {
    const resp = await fetch(`${API_BASE}/snapshot/${store}?at=${timestamp}`);
    if (!resp.ok) return null;
    const data = await resp.json() as { snapshot: HistoricalSnapshot | null };
    return data.snapshot;
  } catch {
    return null;
  }
}

export async function getStorageStats(): Promise<
  Record<HistoricalStore, { count: number; range: { oldest: number; newest: number } | null }>
> {
  const empty: Record<HistoricalStore, { count: number; range: { oldest: number; newest: number } | null }> = {
    satellites: { count: 0, range: null },
    aircraft: { count: 0, range: null },
    military: { count: 0, range: null },
  };

  if (!(await checkServer())) return empty;

  try {
    const resp = await fetch(`${API_BASE}/stats`);
    if (!resp.ok) return empty;

    const data = await resp.json() as Record<string, { count: number; range: { oldest: number; newest: number } | null }>;
    return {
      satellites: data.satellites || empty.satellites,
      aircraft: data.aircraft || empty.aircraft,
      military: data.military || empty.military,
    };
  } catch {
    return empty;
  }
}

export interface CoverageBucket {
  start: number;
  end: number;
  count: number;
}

export async function getCoverage(
  store: HistoricalStore,
  from: number,
  to: number,
  buckets: number = 100,
): Promise<CoverageBucket[]> {
  if (!(await checkServer())) return [];

  try {
    const resp = await fetch(
      `${API_BASE}/coverage/${store}?from=${from}&to=${to}&buckets=${buckets}`,
    );
    if (!resp.ok) return [];
    const data = await resp.json() as { coverage: CoverageBucket[] };
    return data.coverage;
  } catch {
    return [];
  }
}

// ── Init (lightweight — just check if server is running) ──

export async function initHistoricalDB(): Promise<void> {
  const available = await checkServer();
  if (available) {
    console.log('%c[HISTORICAL] Capture server connected (localhost:3001)', 'color: #c8aa64;');

    const stats = await getStorageStats();
    for (const [store, info] of Object.entries(stats)) {
      if (info.count > 0 && info.range) {
        const oldestDate = new Date(info.range.oldest).toLocaleDateString();
        const newestDate = new Date(info.range.newest).toLocaleDateString();
        console.log(
          `%c[HISTORICAL] ${store}: ${info.count.toLocaleString()} snapshots (${oldestDate} → ${newestDate})`,
          'color: #c8aa64;',
        );
      }
    }
  } else {
    console.warn(
      '[HISTORICAL] Capture server not running. Start it with: npm run capture',
    );
  }
}

// No-ops for compatibility (capture is now server-side)
export function startCompaction(): void { /* server handles this */ }
export function stopCompaction(): void { /* server handles this */ }

export function isServerAvailable(): boolean {
  return serverAvailable;
}
