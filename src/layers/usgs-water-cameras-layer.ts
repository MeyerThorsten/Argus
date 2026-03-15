import {
  BillboardCollection,
  Cartographic,
  Cartesian2,
  Cartesian3,
  Color,
  LabelCollection,
  Math as CesiumMath,
  NearFarScalar,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
} from 'cesium';
import type { DataLayer } from '../types';
import { showEntityInfo } from '../ui/entity-info-panel';

const NIMS_CAMERAS_URL = 'https://api.waterdata.usgs.gov/nims/v0/cameras';
const MAX_VISIBLE_CAMERAS = 72;

interface WaterCamera {
  id: string;
  name: string;
  siteId: string;
  siteName: string;
  lat: number;
  lng: number;
  newestImageAt?: string;
  imageUrl?: string;
}

function getField(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] != null) return record[key];
  }
  return undefined;
}

function getNumberField(record: Record<string, unknown>, keys: string[]): number | null {
  const value = getField(record, keys);
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function getStringField(record: Record<string, unknown>, keys: string[]): string {
  const value = getField(record, keys);
  return typeof value === 'string' ? value : '';
}

function createCameraMarker(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 44;
  canvas.height = 34;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = 'rgba(6, 20, 24, 0.9)';
  ctx.fillRect(4, 5, 36, 24);
  ctx.strokeStyle = 'rgba(92, 184, 196, 0.9)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(4, 5, 36, 24);

  ctx.fillStyle = '#ff0044';
  ctx.beginPath();
  ctx.arc(10, 11, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#5cb8c4';
  ctx.font = 'bold 8px monospace';
  ctx.fillText('CAM', 16, 13);
  ctx.fillStyle = '#00ffaa';
  ctx.font = '12px monospace';
  ctx.fillText('~', 20, 23);

  return canvas;
}

export default class USGSWaterCamerasLayer implements DataLayer {
  readonly id = 'watercams';
  readonly name = 'USGS WATER CAMS';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private cameras: WaterCamera[] = [];
  private catalogLoaded = false;
  private marker: HTMLCanvasElement | null = null;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;
    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    this.marker = createCameraMarker();
    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: Cartesian2 }) => {
      if (!this.enabled || !this.viewer) return;
      const picked = this.viewer.scene.pick(click.position) as { id?: { kind?: string; data?: WaterCamera } } | undefined;
      if (picked?.id?.kind === 'water-camera' && picked.id.data) {
        this.showCameraInfo(picked.id.data);
      }
    }, ScreenSpaceEventType.LEFT_CLICK);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.billboards || !this.labels || !this.marker) return;

    if (!this.catalogLoaded) {
      await this.loadCatalog();
    }

    const rectangle = this.viewer.camera.computeViewRectangle();
    if (!rectangle) return;

    const centerLat = CesiumMath.toDegrees((rectangle.south + rectangle.north) / 2);
    const centerLng = CesiumMath.toDegrees((rectangle.west + rectangle.east) / 2);

    const visible = this.cameras
      .filter((camera) => isInRectangle(camera, rectangle))
      .sort((a, b) => distanceScore(a, centerLat, centerLng) - distanceScore(b, centerLat, centerLng))
      .slice(0, MAX_VISIBLE_CAMERAS);

    this.billboards.removeAll();
    this.labels.removeAll();

    for (const camera of visible) {
      const id = { kind: 'water-camera', data: camera };
      this.billboards.add({
        id,
        position: Cartesian3.fromDegrees(camera.lng, camera.lat, 60),
        image: this.marker,
        width: 32,
        height: 24,
        scaleByDistance: new NearFarScalar(2e4, 1.5, 5e6, 0.55),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        id,
        position: Cartesian3.fromDegrees(camera.lng, camera.lat, 60),
        text: truncate(camera.name.toUpperCase(), 24),
        font: '10px monospace',
        fillColor: Color.fromCssColorString('#5cb8c4'),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, 18),
        scaleByDistance: new NearFarScalar(2e4, 1.1, 1.5e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = visible.length;
    console.log(`%c[WATER-CAMS] Updated: ${this.entityCount} visible USGS cameras`, 'color: #5cb8c4;');
  }

  destroy(): void {
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }
    if (this.viewer && this.billboards) this.viewer.scene.primitives.remove(this.billboards);
    if (this.viewer && this.labels) this.viewer.scene.primitives.remove(this.labels);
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

  private async loadCatalog(): Promise<void> {
    try {
      const apiKey = import.meta.env.VITE_USGS_WATER_API_KEY;
      const response = await fetch(NIMS_CAMERAS_URL, {
        headers: apiKey ? { 'x-api-key': apiKey } : undefined,
      });
      if (!response.ok) {
        console.warn(`[WATER-CAMS] Catalog fetch failed: ${response.status}`);
        return;
      }

      const payload = await response.json() as unknown;
      const rows = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as { data?: unknown[] }).data)
          ? (payload as { data?: unknown[] }).data ?? []
          : Array.isArray((payload as { cameras?: unknown[] }).cameras)
            ? (payload as { cameras?: unknown[] }).cameras ?? []
            : [];

      this.cameras = rows
        .map((row) => this.parseCamera(row))
        .filter((row): row is WaterCamera => row !== null);
      this.catalogLoaded = true;
      console.log(`%c[WATER-CAMS] Catalog loaded: ${this.cameras.length} cameras`, 'color: #5cb8c4;');
    } catch (err) {
      console.warn('[WATER-CAMS] Catalog fetch error:', err);
    }
  }

  private parseCamera(raw: unknown): WaterCamera | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    const lat = getNumberField(record, ['latitude', 'lat', 'siteLat', 'siteLatitude', 'cameraLat']);
    const lng = getNumberField(record, ['longitude', 'lon', 'lng', 'siteLng', 'siteLongitude', 'cameraLng']);
    if (lat == null || lng == null) return null;

    const id = getStringField(record, ['camId', 'cameraId', 'id']);
    if (!id) return null;

    const imageRoot = getStringField(record, ['smallDir', 'thumbDir', 'imageDir']);
    return {
      id,
      name: getStringField(record, ['camName', 'cameraName', 'name']) || `USGS CAM ${id}`,
      siteId: getStringField(record, ['siteId', 'siteNo']),
      siteName: getStringField(record, ['siteName', 'siteNm']),
      lat,
      lng,
      newestImageAt: getStringField(record, ['newestImageDT', 'newestImageDt', 'lastImageTime']),
      imageUrl: imageRoot ? `${imageRoot}${id}_newest.jpg` : undefined,
    };
  }

  private showCameraInfo(camera: WaterCamera): void {
    showEntityInfo({
      title: camera.name,
      subtitle: camera.siteName || 'USGS National Imagery Management System',
      icon: '📹',
      color: '#5cb8c4',
      fields: [
        { label: 'SITE', value: camera.siteId || 'Unknown', accent: true },
        { label: 'LAT', value: camera.lat.toFixed(4) },
        { label: 'LNG', value: camera.lng.toFixed(4) },
        { label: 'IMAGE', value: camera.imageUrl ? 'AVAILABLE' : 'METADATA ONLY' },
        { label: 'UPDATED', value: camera.newestImageAt || 'Unknown' },
      ],
    });
  }
}

function isInRectangle(camera: WaterCamera, rectangle: Rectangle): boolean {
  const lat = CesiumMath.toRadians(camera.lat);
  const lng = CesiumMath.toRadians(camera.lng);
  return Rectangle.contains(rectangle, new Cartographic(lng, lat));
}

function distanceScore(camera: WaterCamera, centerLat: number, centerLng: number): number {
  return Math.abs(camera.lat - centerLat) + Math.abs(camera.lng - centerLng);
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}
