import {
  Viewer,
  Cartesian2,
  Cartesian3,
  Color,
  BillboardCollection,
  LabelCollection,
  NearFarScalar,
  Cartographic,
  Math as CesiumMath,
} from 'cesium';
import type { DataLayer } from '../types';
import { getAirQuality } from '../utils/google-maps-api';

// ── AQI Color Mapping ──

function aqiColor(aqi: number): Color {
  if (aqi <= 50) return Color.fromCssColorString('#44ff44');   // green - good
  if (aqi <= 100) return Color.fromCssColorString('#ffff00');  // yellow - moderate
  if (aqi <= 150) return Color.fromCssColorString('#ff8800');  // orange - unhealthy sensitive
  if (aqi <= 200) return Color.fromCssColorString('#ff0044');  // red - unhealthy
  return Color.fromCssColorString('#9900cc');                   // purple - very unhealthy
}

// ── Billboard Canvas: semi-transparent colored circle ──

function createAqiCircle(aqi: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = 48;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const color = aqiColor(aqi);
  const r = Math.round(color.red * 255);
  const g = Math.round(color.green * 255);
  const b = Math.round(color.blue * 255);

  // Outer glow
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.6)`);
  gradient.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.25)`);
  gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  // Inner core
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 8, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.85)`;
  ctx.fill();

  return canvas;
}

// ── Air Quality Layer ──

export default class AirQualityLayer implements DataLayer {
  readonly id = 'airquality';
  readonly name = 'AIR QUALITY';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private enabled = false;
  private entityCount = 0;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;

    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;

    // Refresh every 5 minutes
    this.refreshTimer = setInterval(() => {
      void this.update();
    }, 300_000);
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;

    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.billboards || !this.labels) return;

    // Get camera center point
    const center = new Cartesian2(
      this.viewer.canvas.clientWidth / 2,
      this.viewer.canvas.clientHeight / 2,
    );
    const cartesian = this.viewer.scene.pickPosition(center);
    if (!cartesian) return;

    const carto = Cartographic.fromCartesian(cartesian);
    const centerLat = CesiumMath.toDegrees(carto.latitude);
    const centerLng = CesiumMath.toDegrees(carto.longitude);

    // Determine grid spacing based on camera height
    const height = this.viewer.camera.positionCartographic.height;
    // Roughly: at 1000km -> ~3 degree spacing, at 100km -> ~0.5, etc.
    const spacing = Math.max(0.2, Math.min(5, height / 300_000));
    const gridSize = 2; // -2 to +2 => up to 5x5 = 25, but we sample 3x3 or 4x4

    // Clear existing
    this.billboards.removeAll();
    this.labels.removeAll();

    const promises: Array<{ lat: number; lng: number; promise: ReturnType<typeof getAirQuality> }> = [];

    for (let row = -gridSize; row <= gridSize; row++) {
      for (let col = -gridSize; col <= gridSize; col++) {
        // Skip corners for a diamond-ish pattern (9-16 points)
        if (Math.abs(row) + Math.abs(col) > gridSize) continue;

        const lat = centerLat + row * spacing;
        const lng = centerLng + col * spacing;
        promises.push({ lat, lng, promise: getAirQuality(lat, lng) });
      }
    }

    const results = await Promise.allSettled(promises.map((p) => p.promise));

    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.status !== 'fulfilled' || !result.value) continue;

      const aq = result.value;
      const { lat, lng } = promises[i];

      const image = createAqiCircle(aq.aqi);

      this.billboards.add({
        position: Cartesian3.fromDegrees(lng, lat, 100),
        image,
        width: 48,
        height: 48,
        scaleByDistance: new NearFarScalar(1e4, 2.0, 1e7, 0.5),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        position: Cartesian3.fromDegrees(lng, lat, 100),
        text: `AQI ${aq.aqi}`,
        font: '11px monospace',
        fillColor: Color.fromCssColorString(aq.color),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, -30),
        scaleByDistance: new NearFarScalar(1e4, 1.5, 1e7, 0.4),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[AIR QUALITY] Updated: ${this.entityCount} sample points`, 'color: #44ff44;');
  }

  destroy(): void {
    this.disable();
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
}
