import * as Cesium from 'cesium';
import type { DataLayer } from '../types';
import { LOCAL_API_BASE } from '../config/api';
import { showEntityInfo } from '../ui/entity-info-panel';
import { boundsToBbox, getViewBounds } from '../utils/view-bounds';
import { persistLocalSnapshot } from '../utils/local-snapshots';

type CCTVSource = 'nyc-dot' | 'usgs-nims' | '511ny';
const CCTV_SOURCES: CCTVSource[] = ['nyc-dot', 'usgs-nims', '511ny'];

interface CCTVCamera {
  id: string;
  name: string;
  lat: number;
  lng: number;
  feedUrl?: string;
  videoUrl?: string;
  source: CCTVSource;
  subtitle?: string;
  roadway?: string;
  direction?: string;
  location?: string;
  newestImageAt?: string;
}

const NIMS_CAMERAS_URL = 'https://api.waterdata.usgs.gov/nims/v0/cameras';
const MAX_VISIBLE_CAMERAS = 48;
const DEBOUNCE_MS = 2000;

const NYC_CAMERAS: CCTVCamera[] = [
  {
    id: 'nyc-times-sq',
    name: 'Times Square',
    lat: 40.758,
    lng: -73.9855,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/f6b9c4ef-fc09-4558-a35e-979da820e563/image',
    source: 'nyc-dot',
    subtitle: 'NYC DOT traffic camera',
    location: 'Times Square',
  },
  {
    id: 'nyc-fdr-brooklyn',
    name: 'FDR Dr @ Brooklyn Bridge',
    lat: 40.7081,
    lng: -73.9971,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/9dcead49-4dbd-4dab-82db-3c03e286e712/image',
    source: 'nyc-dot',
    subtitle: 'NYC DOT traffic camera',
    roadway: 'FDR Drive',
    location: 'Brooklyn Bridge',
  },
  {
    id: 'nyc-lincoln-tunnel',
    name: 'Lincoln Tunnel Approach',
    lat: 40.7625,
    lng: -73.9985,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/3f7d0c49-84c5-42af-a764-e0d9a883ddba/image',
    source: 'nyc-dot',
    subtitle: 'NYC DOT traffic camera',
    roadway: 'Lincoln Tunnel',
  },
  {
    id: 'nyc-holland-tunnel',
    name: 'Holland Tunnel Approach',
    lat: 40.7265,
    lng: -74.0094,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/57074e82-1e64-4b78-8be0-8d4e370a8b28/image',
    source: 'nyc-dot',
    subtitle: 'NYC DOT traffic camera',
    roadway: 'Holland Tunnel',
  },
];

export default class CCTVLayer implements DataLayer {
  id = 'cctv';
  name = 'CCTV FEEDS';

  private viewer: Cesium.Viewer | null = null;
  private enabled = false;
  private billboards: Cesium.BillboardCollection | null = null;
  private labels: Cesium.LabelCollection | null = null;
  private handler: Cesium.ScreenSpaceEventHandler | null = null;
  private visibleCameras: CCTVCamera[] = [];
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private imageCache: Map<string, HTMLCanvasElement> = new Map();
  private billboardMap: Map<string, Cesium.Billboard> = new Map();
  private nimsCatalog: CCTVCamera[] = [];
  private nimsLoaded = false;
  private cameraChangeRemover: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  async init(viewer: Cesium.Viewer): Promise<void> {
    this.viewer = viewer;
    this.billboards = new Cesium.BillboardCollection({ scene: viewer.scene });
    this.labels = new Cesium.LabelCollection({ scene: viewer.scene });
    viewer.scene.primitives.add(this.billboards);
    viewer.scene.primitives.add(this.labels);
    this.billboards.show = false;
    this.labels.show = false;

    this.handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: Cesium.Cartesian2 }) => {
      if (!this.enabled || !this.viewer) return;
      const picked = this.viewer.scene.pick(click.position) as { id?: { kind?: string; data?: CCTVCamera } } | undefined;
      if (picked?.id?.kind === 'cctv-camera' && picked.id.data) {
        showCameraInfo(picked.id.data);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
    this.startListening();
    this.startRefresh();
    void this.update();
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    this.stopRefresh();
    this.stopListening();
  }

  async update(): Promise<void> {
    if (!this.enabled || !this.viewer || !this.billboards || !this.labels) return;

    this.visibleCameras = await this.loadVisibleCameras();
    this.renderVisibleCameras();
    await this.refreshPreviewImages(this.visibleCameras.slice(0, 12));
  }

  destroy(): void {
    this.stopRefresh();
    this.stopListening();
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }
    if (this.billboards && this.viewer) {
      this.viewer.scene.primitives.remove(this.billboards);
    }
    if (this.labels && this.viewer) {
      this.viewer.scene.primitives.remove(this.labels);
    }
    this.imageCache.clear();
    this.billboardMap.clear();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.visibleCameras.length;
  }

  getAvailableSources(): string[] {
    return CCTV_SOURCES;
  }

  getActiveSources(): string[] {
    return CCTV_SOURCES;
  }

  private startRefresh(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(() => {
      void this.update();
    }, 60_000);
  }

  private stopRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private startListening(): void {
    if (!this.viewer || this.cameraChangeRemover) return;

    const handler = (): void => {
      if (!this.enabled) return;
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        void this.update();
      }, DEBOUNCE_MS);
    };

    this.viewer.camera.changed.addEventListener(handler);
    this.cameraChangeRemover = () => {
      this.viewer?.camera.changed.removeEventListener(handler);
    };
    this.viewer.camera.percentageChanged = 0.12;
  }

  private stopListening(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.cameraChangeRemover) {
      this.cameraChangeRemover();
      this.cameraChangeRemover = null;
    }
  }

  private async loadVisibleCameras(): Promise<CCTVCamera[]> {
    if (!this.viewer) return [];
    const bounds = getViewBounds(this.viewer);

    const [nycCameras, nimsCameras, stateCameras] = await Promise.all([
      Promise.resolve(this.sortAndLimit(bounds, NYC_CAMERAS)),
      this.loadNimsVisibleCameras(bounds),
      this.load511NyVisibleCameras(bounds),
    ]);

    persistLocalSnapshot('cctv', 'nyc-dot', nycCameras, 60_000);
    persistLocalSnapshot('cctv', 'usgs-nims', nimsCameras, 60_000);
    persistLocalSnapshot('cctv', '511ny', stateCameras, 60_000);

    const merged = [...nycCameras, ...nimsCameras, ...stateCameras];
    const deduped = new Map<string, CCTVCamera>();
    for (const camera of merged) {
      deduped.set(`${camera.source}:${camera.id}`, camera);
    }

    return this.sortAndLimit(bounds, Array.from(deduped.values()));
  }

  private async loadNimsVisibleCameras(bounds: ReturnType<typeof getViewBounds>): Promise<CCTVCamera[]> {
    if (!this.nimsLoaded) {
      await this.loadNimsCatalog();
    }
    return this.sortAndLimit(bounds, this.nimsCatalog);
  }

  private async load511NyVisibleCameras(bounds: ReturnType<typeof getViewBounds>): Promise<CCTVCamera[]> {
    if (!bounds) return [];

    try {
      const response = await fetch(
        `${LOCAL_API_BASE}/cctv/511ny?bbox=${boundsToBbox(bounds).join(',')}&limit=${MAX_VISIBLE_CAMERAS * 3}`,
      );
      if (!response.ok) {
        console.warn(`[CCTV] 511NY fetch failed: ${response.status}`);
        return [];
      }
      const payload = await response.json() as { cameras?: CCTVCamera[] };
      return this.sortAndLimit(bounds, payload.cameras ?? []);
    } catch (err) {
      console.warn('[CCTV] 511NY fetch error:', err);
      return [];
    }
  }

  private renderVisibleCameras(): void {
    if (!this.billboards || !this.labels) return;

    this.billboards.removeAll();
    this.labels.removeAll();
    this.billboardMap.clear();

    for (const camera of this.visibleCameras) {
      const position = Cesium.Cartesian3.fromDegrees(camera.lng, camera.lat, 28);
      const canvas = this.createCameraIcon(camera);
      const billboard = this.billboards.add({
        id: { kind: 'cctv-camera', data: camera },
        position,
        image: canvas,
        width: 64,
        height: 48,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.billboardMap.set(camera.id, billboard);

      this.labels.add({
        id: { kind: 'cctv-camera', data: camera },
        position,
        text: truncate(camera.name.toUpperCase(), 24),
        font: '10px monospace',
        fillColor: getSourceColor(camera.source),
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 5),
        scaleByDistance: new Cesium.NearFarScalar(4e4, 1.2, 2.5e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }
  }

  private async refreshPreviewImages(cameras: CCTVCamera[]): Promise<void> {
    for (const camera of cameras) {
      if (!camera.feedUrl) continue;
      const feedUrl = camera.feedUrl;

      try {
        const image = new Image();
        image.crossOrigin = 'anonymous';

        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error('Preview unavailable'));
          image.src = `${feedUrl}${feedUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
        });

        const canvas = this.imageCache.get(camera.id) ?? this.createCameraIcon(camera);
        drawCameraPreview(canvas, camera, image);
        this.imageCache.set(camera.id, canvas);

        const billboard = this.billboardMap.get(camera.id);
        if (billboard) {
          billboard.image = canvas as any;
        }
      } catch {
        // keep generic marker
      }
    }
  }

  private async loadNimsCatalog(): Promise<void> {
    try {
      const apiKey = import.meta.env.VITE_USGS_WATER_API_KEY;
      const response = await fetch(NIMS_CAMERAS_URL, {
        headers: apiKey ? { 'x-api-key': apiKey } : undefined,
      });
      if (!response.ok) {
        console.warn(`[CCTV] USGS NIMS catalog fetch failed: ${response.status}`);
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

      this.nimsCatalog = rows
        .map((row) => parseNimsCamera(row))
        .filter((row): row is CCTVCamera => row !== null);
      this.nimsLoaded = true;
      console.log(`[CCTV] USGS NIMS cameras loaded: ${this.nimsCatalog.length}`);
    } catch (err) {
      console.warn('[CCTV] USGS NIMS fetch error:', err);
    }
  }

  private sortAndLimit(bounds: ReturnType<typeof getViewBounds>, cameras: CCTVCamera[]): CCTVCamera[] {
    const filtered = bounds
      ? cameras.filter((camera) => camera.lng >= bounds.west && camera.lng <= bounds.east && camera.lat >= bounds.south && camera.lat <= bounds.north)
      : cameras;

    if (!bounds) return filtered.slice(0, MAX_VISIBLE_CAMERAS);

    return filtered
      .sort((a, b) => distanceScore(a, bounds.centerLat, bounds.centerLng) - distanceScore(b, bounds.centerLat, bounds.centerLng))
      .slice(0, MAX_VISIBLE_CAMERAS);
  }

  private createCameraIcon(camera: CCTVCamera): HTMLCanvasElement {
    const cached = this.imageCache.get(camera.id);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    drawCameraPlaceholder(canvas, camera);
    this.imageCache.set(camera.id, canvas);
    return canvas;
  }
}

function drawCameraPlaceholder(canvas: HTMLCanvasElement, camera: CCTVCamera): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0a1618';
  ctx.fillRect(0, 0, 64, 48);

  ctx.strokeStyle = getSourceColor(camera.source).toCssColorString();
  ctx.lineWidth = 1.4;
  ctx.strokeRect(0.7, 0.7, 62.6, 46.6);

  ctx.fillStyle = '#ff0044';
  ctx.beginPath();
  ctx.arc(6, 6, 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#d0fff3';
  ctx.font = '7px monospace';
  ctx.fillText(camera.source === 'usgs-nims' ? 'NIMS' : camera.source === '511ny' ? '511' : 'LIVE', 12, 9);

  ctx.fillStyle = getSourceColor(camera.source).toCssColorString();
  ctx.font = '16px monospace';
  ctx.fillText('[]', 20, 30);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(6, 34, 52, 7);
}

function drawCameraPreview(canvas: HTMLCanvasElement, camera: CCTVCamera, image: HTMLImageElement): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, 64, 48);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fillRect(0, 0, 64, 12);
  ctx.fillStyle = '#ff0044';
  ctx.beginPath();
  ctx.arc(6, 6, 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#d9fff3';
  ctx.font = '7px monospace';
  ctx.fillText(camera.source === 'usgs-nims' ? 'NIMS' : camera.source === '511ny' ? '511' : 'LIVE', 12, 9);

  ctx.strokeStyle = getSourceColor(camera.source).toCssColorString();
  ctx.lineWidth = 1.1;
  ctx.strokeRect(0.8, 0.8, 62.4, 46.4);

  ctx.strokeStyle = 'rgba(0, 255, 170, 0.12)';
  for (let y = 0; y < 48; y += 4) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(64, y);
    ctx.stroke();
  }
}

function getSourceColor(source: CCTVSource): Cesium.Color {
  if (source === 'usgs-nims') return Cesium.Color.fromCssColorString('#5cb8c4');
  if (source === '511ny') return Cesium.Color.fromCssColorString('#00ff88');
  return Cesium.Color.fromCssColorString('#00ccff');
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

function parseNimsCamera(raw: unknown): CCTVCamera | null {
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
    lat,
    lng,
    source: 'usgs-nims',
    subtitle: getStringField(record, ['siteName', 'siteNm']) || 'USGS National Imagery Management System',
    location: getStringField(record, ['siteName', 'siteNm']),
    newestImageAt: getStringField(record, ['newestImageDT', 'newestImageDt', 'lastImageTime']),
    feedUrl: imageRoot ? `${imageRoot}${id}_newest.jpg` : undefined,
  };
}

function distanceScore(camera: CCTVCamera, centerLat: number, centerLng: number): number {
  return Math.abs(camera.lat - centerLat) + Math.abs(camera.lng - centerLng);
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

function showCameraInfo(camera: CCTVCamera): void {
  showEntityInfo({
    title: camera.name,
    subtitle: camera.subtitle || camera.location || 'Public camera feed',
    icon: 'CAM',
    color: camera.source === 'usgs-nims' ? '#5cb8c4' : camera.source === '511ny' ? '#00ff88' : '#00ccff',
    fields: [
      { label: 'SOURCE', value: camera.source.toUpperCase(), accent: true },
      { label: 'LAT', value: camera.lat.toFixed(4) },
      { label: 'LNG', value: camera.lng.toFixed(4) },
      ...(camera.roadway ? [{ label: 'ROADWAY', value: camera.roadway }] : []),
      ...(camera.direction ? [{ label: 'DIRECTION', value: camera.direction }] : []),
      ...(camera.location ? [{ label: 'LOCATION', value: camera.location }] : []),
      { label: 'SNAPSHOT', value: camera.feedUrl ? 'AVAILABLE' : 'UNKNOWN' },
      { label: 'VIDEO', value: camera.videoUrl ? 'AVAILABLE' : 'N/A' },
      ...(camera.newestImageAt ? [{ label: 'UPDATED', value: camera.newestImageAt }] : []),
    ],
  });
}
