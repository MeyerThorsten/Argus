import type { Viewer } from 'cesium';
import type { DataLayer } from '../types';

// ── Layer Registry ──

const layers: Map<string, DataLayer> = new Map();
let viewer: Viewer | null = null;
let updateIntervalId: ReturnType<typeof setInterval> | null = null;
let updateLoopRunning = false;

// Default refresh intervals per layer (ms) - layers can override
const DEFAULT_INTERVAL = 30_000;

interface LayerMeta {
  lastUpdate: number;
  interval: number;
}

const layerMeta: Map<string, LayerMeta> = new Map();

// ── Public API ──

export function registerLayer(layer: DataLayer, refreshInterval: number = DEFAULT_INTERVAL): void {
  layers.set(layer.id, layer);
  layerMeta.set(layer.id, { lastUpdate: 0, interval: refreshInterval });

  if (viewer) {
    layer.init(viewer).catch((err) => {
      console.warn(`[LAYER-MGR] Failed to init layer "${layer.id}":`, err);
    });
  }
}

export function enableLayer(id: string): void {
  const layer = layers.get(id);
  if (layer) {
    layer.enable();
  }
}

export function disableLayer(id: string): void {
  const layer = layers.get(id);
  if (layer) {
    layer.disable();
  }
}

export function toggleLayer(id: string): boolean {
  const layer = layers.get(id);
  if (!layer) return false;

  if (layer.isEnabled()) {
    layer.disable();
    return false;
  } else {
    layer.enable();
    // Trigger an immediate update when enabling
    layer.update().catch((err) => {
      console.warn(`[LAYER-MGR] Update failed for "${id}":`, err);
    });
    return true;
  }
}

export function getLayer(id: string): DataLayer | undefined {
  return layers.get(id);
}

export function getAllLayers(): DataLayer[] {
  return Array.from(layers.values());
}

export function getEnabledLayers(): DataLayer[] {
  return Array.from(layers.values()).filter((l) => l.isEnabled());
}

// ── Update Loop ──

export function startUpdateLoop(): void {
  if (updateLoopRunning) return;
  updateLoopRunning = true;

  // Tick every 5 seconds, check which layers are due for update
  updateIntervalId = setInterval(() => {
    const now = Date.now();

    for (const [id, layer] of layers) {
      if (!layer.isEnabled()) continue;

      const meta = layerMeta.get(id);
      if (!meta) continue;

      if (now - meta.lastUpdate >= meta.interval) {
        meta.lastUpdate = now;
        layer.update().catch((err) => {
          console.warn(`[LAYER-MGR] Update failed for "${id}":`, err);
        });
      }
    }
  }, 5000);

  console.log('%c[LAYER-MGR] Update loop started', 'color: #00ffaa;');
}

export function stopUpdateLoop(): void {
  if (updateIntervalId !== null) {
    clearInterval(updateIntervalId);
    updateIntervalId = null;
  }
  updateLoopRunning = false;
  console.log('%c[LAYER-MGR] Update loop stopped', 'color: #ff6600;');
}

// ── Init ──

export async function initLayerManager(v: Viewer): Promise<void> {
  viewer = v;

  // Initialize all already-registered layers
  const initPromises: Promise<void>[] = [];
  for (const layer of layers.values()) {
    initPromises.push(
      layer.init(viewer).catch((err) => {
        console.warn(`[LAYER-MGR] Failed to init layer "${layer.id}":`, err);
      }) as Promise<void>,
    );
  }
  await Promise.all(initPromises);

  console.log(`%c[LAYER-MGR] Initialized with ${layers.size} layers`, 'color: #00ffaa;');
}
