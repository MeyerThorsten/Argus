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
import { getCurrentWeather } from '../utils/google-maps-api';

// ── WMO Code to Icon Type ──

type WeatherIconType =
  | 'clear' | 'partly_cloudy' | 'fog' | 'drizzle' | 'rain'
  | 'snow' | 'rain_showers' | 'snow_showers' | 'thunderstorm' | 'unknown';

function wmoToIconType(code: number): WeatherIconType {
  if (code === 0) return 'clear';
  if (code <= 3) return 'partly_cloudy';
  if (code <= 48) return 'fog';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'rain_showers';
  if (code <= 86) return 'snow_showers';
  if (code <= 99) return 'thunderstorm';
  return 'unknown';
}

// ── Temperature Color ──

function tempColor(temp: number): string {
  if (temp < 0) return '#4488ff';     // blue
  if (temp < 10) return '#00cccc';    // cyan
  if (temp < 20) return '#44cc44';    // green
  if (temp < 30) return '#cccc00';    // yellow
  if (temp < 40) return '#ff8800';    // orange
  return '#ff2244';                    // red
}

function tempCesiumColor(temp: number): Color {
  return Color.fromCssColorString(tempColor(temp));
}

// ── Canvas Weather Icons (48x48, military-style, cyan/white on dark) ──

const iconCache = new Map<string, HTMLCanvasElement>();

function createWeatherIcon(iconType: WeatherIconType, temp: number): HTMLCanvasElement {
  const key = `${iconType}:${Math.round(temp)}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Semi-transparent dark background circle
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 20, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 10, 20, 0.6)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 200, 220, 0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Draw weather symbol
  ctx.strokeStyle = '#00ddee';
  ctx.fillStyle = '#00ddee';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';

  const cx = size / 2;
  const cy = size / 2 - 2;

  switch (iconType) {
    case 'clear':
      drawSun(ctx, cx, cy, 8);
      break;
    case 'partly_cloudy':
      drawSun(ctx, cx + 4, cy - 3, 5);
      drawCloud(ctx, cx - 2, cy + 2, 0.8);
      break;
    case 'fog':
      drawFog(ctx, cx, cy);
      break;
    case 'drizzle':
      drawCloud(ctx, cx, cy - 2, 0.9);
      drawRainDrops(ctx, cx, cy + 6, 2);
      break;
    case 'rain':
      drawCloud(ctx, cx, cy - 2, 0.9);
      drawRainDrops(ctx, cx, cy + 6, 4);
      break;
    case 'rain_showers':
      drawCloud(ctx, cx, cy - 2, 0.9);
      drawRainDrops(ctx, cx, cy + 6, 3);
      break;
    case 'snow':
    case 'snow_showers':
      drawCloud(ctx, cx, cy - 2, 0.9);
      drawSnowflakes(ctx, cx, cy + 6);
      break;
    case 'thunderstorm':
      drawCloud(ctx, cx, cy - 2, 0.9);
      drawLightning(ctx, cx, cy + 4);
      break;
    default:
      drawCloud(ctx, cx, cy, 1.0);
      break;
  }

  iconCache.set(key, canvas);
  return canvas;
}

function drawSun(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  // Core circle
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
  ctx.fillStyle = '#00ddee';
  ctx.fill();

  // Rays
  ctx.strokeStyle = '#00ddee';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI * 2) / 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r * 0.6, cy + Math.sin(angle) * r * 0.6);
    ctx.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
    ctx.stroke();
  }
}

function drawCloud(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number): void {
  ctx.fillStyle = 'rgba(200, 220, 240, 0.7)';
  ctx.beginPath();
  const s = scale;
  ctx.arc(cx - 4 * s, cy, 5 * s, 0, Math.PI * 2);
  ctx.arc(cx + 2 * s, cy - 2 * s, 6 * s, 0, Math.PI * 2);
  ctx.arc(cx + 6 * s, cy, 4 * s, 0, Math.PI * 2);
  ctx.fill();
}

function drawFog(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.strokeStyle = 'rgba(200, 220, 240, 0.6)';
  ctx.lineWidth = 1.5;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy + i * 5);
    ctx.bezierCurveTo(cx - 5, cy + i * 5 - 2, cx + 5, cy + i * 5 + 2, cx + 10, cy + i * 5);
    ctx.stroke();
  }
}

function drawRainDrops(ctx: CanvasRenderingContext2D, cx: number, startY: number, count: number): void {
  ctx.strokeStyle = '#00aadd';
  ctx.lineWidth = 1;
  const offsets = [-6, -2, 2, 6];
  for (let i = 0; i < count && i < offsets.length; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + offsets[i], startY);
    ctx.lineTo(cx + offsets[i] - 1, startY + 4);
    ctx.stroke();
  }
}

function drawSnowflakes(ctx: CanvasRenderingContext2D, cx: number, startY: number): void {
  ctx.fillStyle = '#cceeff';
  const offsets = [-5, 0, 5];
  for (const ox of offsets) {
    ctx.beginPath();
    ctx.arc(cx + ox, startY + 1, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawLightning(ctx: CanvasRenderingContext2D, cx: number, startY: number): void {
  ctx.strokeStyle = '#ffdd00';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(cx, startY);
  ctx.lineTo(cx - 2, startY + 4);
  ctx.lineTo(cx + 1, startY + 4);
  ctx.lineTo(cx - 1, startY + 8);
  ctx.stroke();
}

// ── Wind Direction Arrow Canvas ──

function createWindArrow(direction: number): HTMLCanvasElement {
  const key = `wind:${Math.round(direction / 10) * 10}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const size = 24;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.translate(size / 2, size / 2);
  // Wind direction is where wind comes FROM, arrow points in the direction wind blows TO
  const rad = ((direction + 180) * Math.PI) / 180;
  ctx.rotate(rad);

  ctx.strokeStyle = 'rgba(0, 200, 220, 0.6)';
  ctx.fillStyle = 'rgba(0, 200, 220, 0.6)';
  ctx.lineWidth = 1.2;

  // Arrow shaft
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.lineTo(0, -6);
  ctx.stroke();

  // Arrow head
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(-3, -2);
  ctx.lineTo(3, -2);
  ctx.closePath();
  ctx.fill();

  iconCache.set(key, canvas);
  return canvas;
}

// ── Weather Layer ──

export default class WeatherLayer implements DataLayer {
  readonly id = 'weather';
  readonly name = 'WEATHER';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private windBillboards: BillboardCollection | null = null;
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

    this.windBillboards = new BillboardCollection({ scene: viewer.scene });
    this.windBillboards.show = false;
    viewer.scene.primitives.add(this.windBillboards);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
    if (this.windBillboards) this.windBillboards.show = true;

    // Refresh every 10 minutes
    this.refreshTimer = setInterval(() => {
      void this.update();
    }, 600_000);
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    if (this.windBillboards) this.windBillboards.show = false;

    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.billboards || !this.labels || !this.windBillboards) return;

    // Check camera altitude - skip if too high (>2000km)
    const height = this.viewer.camera.positionCartographic.height;
    if (height > 2_000_000) {
      this.billboards.removeAll();
      this.labels.removeAll();
      this.windBillboards.removeAll();
      this.entityCount = 0;
      return;
    }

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
    // At 2000km -> ~5 degree spacing, at 100km -> ~0.5, at 10km -> ~0.1
    const spacing = Math.max(0.1, Math.min(5, height / 300_000));
    const gridSize = 1; // -1 to +1 => 3x3 = 9 points (diamond: 5-9)

    // Clear existing
    this.billboards.removeAll();
    this.labels.removeAll();
    this.windBillboards.removeAll();

    const promises: Array<{ lat: number; lng: number; promise: ReturnType<typeof getCurrentWeather> }> = [];

    for (let row = -gridSize; row <= gridSize; row++) {
      for (let col = -gridSize; col <= gridSize; col++) {
        // Diamond pattern
        if (Math.abs(row) + Math.abs(col) > gridSize) continue;

        const lat = centerLat + row * spacing;
        const lng = centerLng + col * spacing;
        promises.push({ lat, lng, promise: getCurrentWeather(lat, lng) });
      }
    }

    const results = await Promise.allSettled(promises.map((p) => p.promise));

    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.status !== 'fulfilled' || !result.value) continue;

      const weather = result.value;
      const { lat, lng } = promises[i];

      // Weather icon billboard
      const iconType = weather.icon as WeatherIconType;
      const image = createWeatherIcon(iconType, weather.temperature);

      this.billboards.add({
        position: Cartesian3.fromDegrees(lng, lat, 100),
        image,
        width: 48,
        height: 48,
        scaleByDistance: new NearFarScalar(1e4, 2.0, 1e7, 0.5),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      // Temperature label below icon
      this.labels.add({
        position: Cartesian3.fromDegrees(lng, lat, 100),
        text: `${Math.round(weather.temperature)}°C`,
        font: 'bold 12px monospace',
        fillColor: tempCesiumColor(weather.temperature),
        outlineColor: Color.BLACK,
        outlineWidth: 3,
        pixelOffset: new Cartesian2(0, 28),
        scaleByDistance: new NearFarScalar(1e4, 1.5, 1e7, 0.4),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      // Condition label
      this.labels.add({
        position: Cartesian3.fromDegrees(lng, lat, 100),
        text: weather.condition.toUpperCase(),
        font: '9px monospace',
        fillColor: Color.fromCssColorString('rgba(200, 220, 240, 0.6)'),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, 40),
        scaleByDistance: new NearFarScalar(1e4, 1.5, 1e7, 0.4),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      // Wind direction arrow
      if (weather.windSpeed > 0) {
        const windArrow = createWindArrow(weather.windDirection);
        this.windBillboards.add({
          position: Cartesian3.fromDegrees(lng, lat, 100),
          image: windArrow,
          width: 24,
          height: 24,
          pixelOffset: new Cartesian2(30, -10),
          scaleByDistance: new NearFarScalar(1e4, 1.5, 1e7, 0.4),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });

        // Wind speed label next to arrow
        this.labels.add({
          position: Cartesian3.fromDegrees(lng, lat, 100),
          text: `${Math.round(weather.windSpeed)}km/h`,
          font: '8px monospace',
          fillColor: Color.fromCssColorString('rgba(0, 200, 220, 0.5)'),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          pixelOffset: new Cartesian2(30, 4),
          scaleByDistance: new NearFarScalar(1e4, 1.5, 1e7, 0.4),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[WEATHER] Updated: ${this.entityCount} sample points`, 'color: #00ddee;');
  }

  destroy(): void {
    this.disable();
    if (this.viewer && this.billboards) {
      this.viewer.scene.primitives.remove(this.billboards);
    }
    if (this.viewer && this.labels) {
      this.viewer.scene.primitives.remove(this.labels);
    }
    if (this.viewer && this.windBillboards) {
      this.viewer.scene.primitives.remove(this.windBillboards);
    }
    this.billboards = null;
    this.labels = null;
    this.windBillboards = null;
    this.viewer = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.entityCount;
  }
}
