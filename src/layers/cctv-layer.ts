import * as Cesium from 'cesium';
import type { DataLayer } from '../types';
import { LOCAL_API_BASE } from '../config/api';
import { showEntityInfo } from '../ui/entity-info-panel';
import { boundsToBbox, getViewBounds, getViewRadiusKm } from '../utils/view-bounds';
import { persistLocalSnapshot } from '../utils/local-snapshots';

type CCTVSource = 'nyc-dot' | 'usgs-nims' | '511ny' | 'windy';
const CCTV_SOURCES: CCTVSource[] = ['nyc-dot', 'usgs-nims', '511ny', 'windy'];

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
const MAX_VISIBLE_CAMERAS = 80;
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

    const [nycCameras, nimsCameras, stateCameras, windyCameras] = await Promise.all([
      Promise.resolve(this.sortAndLimit(bounds, NYC_CAMERAS)),
      this.loadNimsVisibleCameras(bounds),
      this.load511NyVisibleCameras(bounds),
      this.loadWindyWebcams(bounds),
    ]);

    persistLocalSnapshot('cctv', 'nyc-dot', nycCameras, 60_000);
    persistLocalSnapshot('cctv', 'usgs-nims', nimsCameras, 60_000);
    persistLocalSnapshot('cctv', '511ny', stateCameras, 60_000);
    persistLocalSnapshot('cctv', 'windy', windyCameras, 60_000);

    const merged = [...nycCameras, ...nimsCameras, ...stateCameras, ...windyCameras];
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
    // Skip when zoomed out too far (whole-globe view)
    if (bounds.north - bounds.south > 30) return [];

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

  private windyCache: CCTVCamera[] = [];
  private windyCacheKey = '';

  private async loadWindyWebcams(bounds: ReturnType<typeof getViewBounds>): Promise<CCTVCamera[]> {
    const apiKey = import.meta.env.VITE_WINDY_WEBCAMS_KEY;
    if (!apiKey || !bounds) return [];
    // Skip when zoomed out too far — Windy needs a reasonable radius
    if (bounds.north - bounds.south > 40) return [];

    // Cache by rounded bounds to avoid excessive API calls
    const cacheKey = `${bounds.south.toFixed(1)},${bounds.west.toFixed(1)},${bounds.north.toFixed(1)},${bounds.east.toFixed(1)}`;
    if (cacheKey === this.windyCacheKey && this.windyCache.length > 0) {
      return this.sortAndLimit(bounds, this.windyCache);
    }

    try {
      const radiusKm = Math.max(10, Math.min(250, Math.round(getViewRadiusKm(bounds))));
      const url = `https://api.windy.com/webcams/api/v3/webcams?lang=en&limit=50&offset=0&include=location,images&nearby=${bounds.centerLat},${bounds.centerLng},${radiusKm}`;
      const response = await fetch(url, {
        headers: { 'x-windy-api-key': apiKey },
      });

      if (!response.ok) {
        if (response.status !== 403) console.warn(`[CCTV] Windy fetch failed: ${response.status}`);
        return [];
      }

      const data = await response.json() as {
        webcams?: Array<{
          webcamId: number;
          title: string;
          location: { latitude: number; longitude: number; city?: string; country?: string };
          images?: { current?: { preview?: string; thumbnail?: string } };
          urls?: { detail?: string };
        }>;
      };

      const cameras: CCTVCamera[] = (data.webcams ?? []).map((wc) => ({
        id: `windy-${wc.webcamId}`,
        name: wc.title || `Webcam ${wc.webcamId}`,
        lat: wc.location.latitude,
        lng: wc.location.longitude,
        source: 'windy' as CCTVSource,
        subtitle: [wc.location.city, wc.location.country].filter(Boolean).join(', '),
        location: wc.location.city || undefined,
        feedUrl: wc.images?.current?.preview || wc.images?.current?.thumbnail || undefined,
      }));

      this.windyCache = cameras;
      this.windyCacheKey = cacheKey;
      console.log(`%c[CCTV] Windy webcams loaded: ${cameras.length}`, 'color: #e8a0ff;');
      return this.sortAndLimit(bounds, cameras);
    } catch (err) {
      console.warn('[CCTV] Windy fetch error:', err);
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
      const sourceColor = getSourceColor(camera.source);

      // Pulsing point marker visible from far away
      this.billboards.add({
        id: { kind: 'cctv-camera', data: camera },
        position,
        image: createGlowDot(sourceColor),
        width: 16,
        height: 16,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        scaleByDistance: new Cesium.NearFarScalar(1e4, 1.5, 5e6, 0.4),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      // Preview billboard (only visible when zoomed in)
      const billboard = this.billboards.add({
        id: { kind: 'cctv-camera', data: camera },
        position: Cesium.Cartesian3.fromDegrees(camera.lng, camera.lat, 40),
        image: canvas,
        width: 80,
        height: 60,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        scaleByDistance: new Cesium.NearFarScalar(500, 1.2, 8e4, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.billboardMap.set(camera.id, billboard);

      this.labels.add({
        id: { kind: 'cctv-camera', data: camera },
        position,
        text: truncate(camera.name.toUpperCase(), 28),
        font: '10px monospace',
        fillColor: sourceColor,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 8),
        scaleByDistance: new Cesium.NearFarScalar(1e4, 1.0, 3e5, 0.0),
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
  ctx.fillText(camera.source === 'usgs-nims' ? 'NIMS' : camera.source === '511ny' ? '511' : camera.source === 'windy' ? 'WRLD' : 'LIVE', 12, 9);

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
  ctx.fillText(camera.source === 'usgs-nims' ? 'NIMS' : camera.source === '511ny' ? '511' : camera.source === 'windy' ? 'WRLD' : 'LIVE', 12, 9);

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

function createGlowDot(color: Cesium.Color): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const css = color.toCssColorString();

  // Outer glow
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, css);
  gradient.addColorStop(0.3, css.replace(')', ', 0.6)').replace('rgb(', 'rgba('));
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);

  // Bright center
  ctx.beginPath();
  ctx.arc(16, 16, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(16, 16, 6, 0, Math.PI * 2);
  ctx.strokeStyle = css;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  return canvas;
}

function getSourceColor(source: CCTVSource): Cesium.Color {
  if (source === 'usgs-nims') return Cesium.Color.fromCssColorString('#5cb8c4');
  if (source === '511ny') return Cesium.Color.fromCssColorString('#00ff88');
  if (source === 'windy') return Cesium.Color.fromCssColorString('#e8a0ff');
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

let feedPanel: HTMLElement | null = null;
let feedRefreshTimer: ReturnType<typeof setInterval> | null = null;

function showCameraInfo(camera: CCTVCamera): void {
  // Remove existing feed panel
  closeFeedPanel();

  const color = camera.source === 'usgs-nims' ? '#5cb8c4' : camera.source === '511ny' ? '#00ff88' : camera.source === 'windy' ? '#e8a0ff' : '#00ccff';

  feedPanel = document.createElement('div');
  feedPanel.id = 'cctv-feed-panel';
  feedPanel.className = 'hud-panel glow-border';
  feedPanel.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 500;
    pointer-events: auto;
    min-width: 380px;
    max-width: 520px;
    background: rgba(5, 8, 11, 0.96);
    border: 1px solid ${color}44;
    box-shadow: 0 0 30px rgba(0,0,0,0.8), 0 0 15px ${color}22;
  `;

  const hasImage = !!camera.feedUrl;
  const hasVideo = !!camera.videoUrl;

  feedPanel.innerHTML = `
    <div style="padding: 8px 12px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid ${color}33;">
      <div style="width: 8px; height: 8px; border-radius: 50%; background: #ff0044; box-shadow: 0 0 6px #ff0044; animation: rec-blink 1s ease-in-out infinite;"></div>
      <div style="flex: 1; min-width: 0;">
        <div style="font-family: var(--font-family-mono); font-size: 12px; font-weight: bold; color: ${color}; letter-spacing: 0.12em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          ${camera.name.toUpperCase()}
        </div>
        <div style="font-family: var(--font-family-mono); font-size: 8px; color: rgba(200,170,100,0.5); letter-spacing: 0.1em; margin-top: 1px;">
          ${camera.source.toUpperCase()} — ${camera.lat.toFixed(4)}°N ${camera.lng.toFixed(4)}°E
        </div>
      </div>
      <div id="cctv-feed-close" style="cursor: pointer; font-size: 16px; color: var(--color-hud-dim); padding: 2px 6px; transition: color 0.2s; border: 1px solid rgba(200,170,100,0.2); font-family: var(--font-family-mono);">X</div>
    </div>

    <!-- Feed image area -->
    <div id="cctv-feed-image" style="position: relative; background: #0a0a0f; min-height: 200px; display: flex; align-items: center; justify-content: center;">
      ${hasImage ? `
        <img id="cctv-feed-img" crossorigin="anonymous" src="${camera.feedUrl}?t=${Date.now()}" style="width: 100%; display: block; opacity: 0; transition: opacity 0.3s;" />
        <div id="cctv-feed-loading" style="position: absolute; font-family: var(--font-family-mono); font-size: 10px; color: ${color}; letter-spacing: 0.15em;">
          LOADING FEED...
        </div>
      ` : `
        <div style="padding: 40px; font-family: var(--font-family-mono); font-size: 10px; color: rgba(200,170,100,0.4); letter-spacing: 0.15em; text-align: center;">
          NO DIRECT FEED AVAILABLE<br>
          <span style="font-size: 8px; color: rgba(200,170,100,0.25);">Camera metadata only</span>
        </div>
      `}
    </div>

    <!-- Scanline overlay on feed -->
    ${hasImage ? `
      <div style="position: absolute; top: 36px; left: 0; right: 0; bottom: 44px; pointer-events: none;
        background: repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,255,170,0.015) 2px, rgba(0,255,170,0.015) 4px);
      "></div>
    ` : ''}

    <!-- Info bar -->
    <div style="padding: 6px 12px; border-top: 1px solid ${color}22; display: flex; justify-content: space-between; align-items: center;">
      <div style="font-family: var(--font-family-mono); font-size: 8px; color: rgba(200,170,100,0.4); letter-spacing: 0.1em;">
        ${camera.roadway ? `${camera.roadway.toUpperCase()} ` : ''}${camera.location ? camera.location.toUpperCase() : ''}
      </div>
      <div style="display: flex; gap: 6px; align-items: center;">
        ${hasImage ? '<span id="cctv-feed-timestamp" style="font-family: var(--font-family-mono); font-size: 7px; color: rgba(200,170,100,0.3);"></span>' : ''}
        ${hasImage ? `<span style="font-family: var(--font-family-mono); font-size: 7px; color: ${color}; letter-spacing: 0.1em;">AUTO-REFRESH 30s</span>` : ''}
      </div>
    </div>
  `;

  document.body.appendChild(feedPanel);

  // Close button
  feedPanel.querySelector('#cctv-feed-close')?.addEventListener('click', closeFeedPanel);

  // ESC to close
  const escHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeFeedPanel();
      document.removeEventListener('keydown', escHandler);
    }
  };
  document.addEventListener('keydown', escHandler);

  // Handle image load
  if (hasImage) {
    const img = feedPanel.querySelector('#cctv-feed-img') as HTMLImageElement | null;
    const loading = feedPanel.querySelector('#cctv-feed-loading') as HTMLElement | null;

    if (img) {
      img.onload = () => {
        img.style.opacity = '1';
        if (loading) loading.style.display = 'none';
        updateFeedTimestamp();
      };
      img.onerror = () => {
        if (loading) {
          loading.textContent = 'FEED UNAVAILABLE';
          loading.style.color = '#ff0044';
        }
      };
    }

    // Auto-refresh every 30s
    feedRefreshTimer = setInterval(() => {
      if (img && camera.feedUrl) {
        img.src = `${camera.feedUrl}?t=${Date.now()}`;
      }
    }, 30_000);
  }
}

function updateFeedTimestamp(): void {
  const el = document.getElementById('cctv-feed-timestamp');
  if (el) {
    const now = new Date();
    el.textContent = `${now.getUTCHours().toString().padStart(2, '0')}:${now.getUTCMinutes().toString().padStart(2, '0')}:${now.getUTCSeconds().toString().padStart(2, '0')}Z`;
  }
}

function closeFeedPanel(): void {
  if (feedRefreshTimer) {
    clearInterval(feedRefreshTimer);
    feedRefreshTimer = null;
  }
  if (feedPanel) {
    feedPanel.remove();
    feedPanel = null;
  }
}
