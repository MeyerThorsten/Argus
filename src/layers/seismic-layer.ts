import {
  Viewer,
  Cartesian2,
  Cartesian3,
  Color,
  BillboardCollection,
  LabelCollection,
  NearFarScalar,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  defined,
} from 'cesium';
import type { DataLayer } from '../types';

// ── USGS Earthquake API ──

const USGS_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';

interface QuakeFeature {
  id: string;
  lat: number;
  lng: number;
  depth: number;    // km
  magnitude: number;
  place: string;
  time: number;     // epoch ms
}

function parseUSGSResponse(data: GeoJSONResponse): QuakeFeature[] {
  const results: QuakeFeature[] = [];

  for (const feature of data.features) {
    const coords = feature.geometry.coordinates;
    const props = feature.properties;
    if (coords.length < 3) continue;

    results.push({
      id: feature.id,
      lng: coords[0],
      lat: coords[1],
      depth: coords[2],
      magnitude: props.mag ?? 0,
      place: props.place ?? 'Unknown',
      time: props.time ?? 0,
    });
  }

  return results;
}

interface GeoJSONResponse {
  features: Array<{
    id: string;
    geometry: { coordinates: number[] };
    properties: {
      mag: number | null;
      place: string | null;
      time: number | null;
    };
  }>;
}

// ── Magnitude -> Color ──

function magnitudeColor(mag: number): Color {
  if (mag < 2) return Color.fromCssColorString('#44ff44');          // green
  if (mag < 3) return Color.fromCssColorString('#88ff44');          // yellow-green
  if (mag < 4) return Color.fromCssColorString('#ccff00');          // yellow
  if (mag < 5) return Color.fromCssColorString('#ffcc00');          // orange-yellow
  if (mag < 6) return Color.fromCssColorString('#ff6600');          // orange
  return Color.fromCssColorString('#ff0044');                        // red
}

function magnitudeSize(mag: number): number {
  // Size proportional to magnitude: 8px for mag 1, up to 32px for mag 7+
  return Math.max(6, Math.min(36, 4 + mag * 4));
}

// ── Billboard Canvas Generator ──

function createQuakeBillboard(size: number, color: Color, isPulsing: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const s = size * 2;
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;

  const cx = s / 2;
  const cy = s / 2;
  const r = size * 0.7;

  // Outer glow
  if (isPulsing) {
    const gradient = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 1.5);
    gradient.addColorStop(0, `rgba(${Math.round(color.red * 255)}, ${Math.round(color.green * 255)}, ${Math.round(color.blue * 255)}, 0.6)`);
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, s, s);
  }

  // Main circle
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${Math.round(color.red * 255)}, ${Math.round(color.green * 255)}, ${Math.round(color.blue * 255)}, 0.9)`;
  ctx.fill();

  // Inner bright core
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.2, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 255, 255, 0.8)`;
  ctx.fill();

  return canvas;
}

// ── Seismic Layer ──

export default class SeismicLayer implements DataLayer {
  readonly id = 'seismic';
  readonly name = 'Earthquakes (USGS)';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private selectedLabel: number = -1;
  private enabled = false;
  private entityCount = 0;
  private quakes: QuakeFeature[] = [];
  private pulseIntervalId: ReturnType<typeof setInterval> | null = null;
  private pulsingBillboardIndices: number[] = [];
  private pulsePhase = 0;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;

    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    // Click handler for quake info
    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: { x: number; y: number } }) => {
      if (!this.enabled || !this.viewer) return;
      this.handleClick(click.position);
    }, ScreenSpaceEventType.LEFT_CLICK);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
    this.startPulseAnimation();
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    this.stopPulseAnimation();
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.billboards || !this.labels) return;

    try {
      const response = await fetch(USGS_URL);
      if (!response.ok) {
        console.warn(`[SEISMIC] Fetch failed: ${response.status}`);
        return;
      }
      const data = await response.json() as GeoJSONResponse;
      this.quakes = parseUSGSResponse(data);
    } catch (err) {
      console.warn('[SEISMIC] Fetch error:', err);
      return;
    }

    // Clear existing
    this.billboards.removeAll();
    this.clearInfoLabel();
    this.pulsingBillboardIndices = [];

    const now = Date.now();
    const ONE_HOUR = 3600000;

    for (let i = 0; i < this.quakes.length; i++) {
      const q = this.quakes[i];
      const isRecent = (now - q.time) < ONE_HOUR;
      const color = magnitudeColor(q.magnitude);
      const size = magnitudeSize(q.magnitude);

      const billboard = createQuakeBillboard(size, color, isRecent);

      this.billboards.add({
        position: Cartesian3.fromDegrees(q.lng, q.lat, 0),
        image: billboard,
        width: size * 2,
        height: size * 2,
        scaleByDistance: new NearFarScalar(1e5, 1.5, 1e7, 0.4),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      if (isRecent) {
        this.pulsingBillboardIndices.push(i);
      }
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[SEISMIC] Updated: ${this.entityCount} earthquakes (${this.pulsingBillboardIndices.length} recent)`, 'color: #ffcc00;');
  }

  destroy(): void {
    this.stopPulseAnimation();
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }
    if (this.viewer && this.billboards) {
      this.viewer.scene.primitives.remove(this.billboards);
    }
    if (this.viewer && this.labels) {
      this.viewer.scene.primitives.remove(this.labels);
    }
    this.billboards = null;
    this.labels = null;
    this.viewer = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.entityCount;
  }

  // ── Private ──

  private startPulseAnimation(): void {
    if (this.pulseIntervalId !== null) return;

    this.pulseIntervalId = setInterval(() => {
      if (!this.billboards) return;
      this.pulsePhase = (this.pulsePhase + 1) % 60;
      const scale = 0.8 + 0.4 * Math.sin((this.pulsePhase / 60) * Math.PI * 2);

      for (const idx of this.pulsingBillboardIndices) {
        if (idx < this.billboards.length) {
          const bb = this.billboards.get(idx);
          bb.scale = scale;
        }
      }
    }, 50);
  }

  private stopPulseAnimation(): void {
    if (this.pulseIntervalId !== null) {
      clearInterval(this.pulseIntervalId);
      this.pulseIntervalId = null;
    }
  }

  private handleClick(screenPos: { x: number; y: number }): void {
    if (!this.viewer || !this.billboards || !this.labels) return;

    const screenCartesian2 = new Cartesian2(screenPos.x, screenPos.y);
    const picked = this.viewer.scene.pick(screenCartesian2);

    if (defined(picked) && picked.primitive === this.billboards) {
      // Find which billboard was picked
      const cartesian = this.viewer.scene.pickPosition(screenCartesian2);
      if (cartesian) {
        this.selectNearestQuake(cartesian);
      }
    } else {
      this.clearInfoLabel();
    }
  }

  private selectNearestQuake(cartesian: Cartesian3): void {
    if (!this.labels) return;

    let minDist = Infinity;
    let nearestIdx = -1;

    for (let i = 0; i < this.quakes.length; i++) {
      const q = this.quakes[i];
      const pos = Cartesian3.fromDegrees(q.lng, q.lat, 0);
      const dist = Cartesian3.distance(pos, cartesian);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }

    if (nearestIdx >= 0 && minDist < 500000) {
      this.showInfoLabel(nearestIdx);
    } else {
      this.clearInfoLabel();
    }
  }

  private showInfoLabel(index: number): void {
    if (!this.labels || index >= this.quakes.length) return;

    this.clearInfoLabel();
    this.selectedLabel = index;

    const q = this.quakes[index];
    const timeStr = new Date(q.time).toUTCString();

    this.labels.add({
      position: Cartesian3.fromDegrees(q.lng, q.lat, 50000),
      text: `M${q.magnitude.toFixed(1)} - ${q.place}\nDepth: ${q.depth.toFixed(1)} km\n${timeStr}`,
      font: '12px monospace',
      fillColor: magnitudeColor(q.magnitude),
      outlineColor: Color.BLACK,
      outlineWidth: 2,
      pixelOffset: { x: 10, y: -10 } as unknown as import('cesium').Cartesian2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
  }

  private clearInfoLabel(): void {
    if (this.labels) this.labels.removeAll();
    this.selectedLabel = -1;
  }
}
