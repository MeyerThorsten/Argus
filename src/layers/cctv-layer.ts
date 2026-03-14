import * as Cesium from 'cesium';
import type { DataLayer } from '../types';

interface CCTVCamera {
  id: string;
  name: string;
  lat: number;
  lng: number;
  feedUrl: string;
  heading: number; // degrees from north
  pitch: number; // degrees from horizontal
  fov: number; // field of view in degrees
}

// Public CCTV cameras — NYC DOT traffic cams (reliable, CORS-friendly, JPEG snapshots)
const NYC_CAMERAS: CCTVCamera[] = [
  {
    id: 'nyc-times-sq',
    name: 'Times Square',
    lat: 40.758,
    lng: -73.9855,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/f6b9c4ef-fc09-4558-a35e-979da820e563/image',
    heading: 180,
    pitch: -15,
    fov: 60,
  },
  {
    id: 'nyc-fdr-brooklyn',
    name: 'FDR Dr @ Brooklyn Bridge',
    lat: 40.7081,
    lng: -73.9971,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/9dcead49-4dbd-4dab-82db-3c03e286e712/image',
    heading: 0,
    pitch: -20,
    fov: 70,
  },
  {
    id: 'nyc-lincoln-tunnel',
    name: 'Lincoln Tunnel Approach',
    lat: 40.7625,
    lng: -73.9985,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/3f7d0c49-84c5-42af-a764-e0d9a883ddba/image',
    heading: 270,
    pitch: -10,
    fov: 65,
  },
  {
    id: 'nyc-holland-tunnel',
    name: 'Holland Tunnel Approach',
    lat: 40.7265,
    lng: -74.0094,
    feedUrl: 'https://webcams.nyctmc.org/api/cameras/57074e82-1e64-4b78-8be0-8d4e370a8b28/image',
    heading: 90,
    pitch: -25,
    fov: 60,
  },
];

export default class CCTVLayer implements DataLayer {
  id = 'cctv';
  name = 'CCTV FEEDS';

  private viewer: Cesium.Viewer | null = null;
  private enabled = false;
  private entities: Cesium.Entity[] = [];
  private billboards: Cesium.BillboardCollection | null = null;
  private labels: Cesium.LabelCollection | null = null;
  private cameras: CCTVCamera[] = NYC_CAMERAS;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private imageCache: Map<string, HTMLCanvasElement> = new Map();

  async init(viewer: Cesium.Viewer): Promise<void> {
    this.viewer = viewer;
    this.billboards = new Cesium.BillboardCollection({ scene: viewer.scene });
    this.labels = new Cesium.LabelCollection({ scene: viewer.scene });
    viewer.scene.primitives.add(this.billboards);
    viewer.scene.primitives.add(this.labels);
    this.billboards.show = false;
    this.labels.show = false;
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;

    if (this.billboards && this.billboards.length === 0) {
      this.createCameraMarkers();
    }

    this.startRefresh();
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    this.stopRefresh();
  }

  async update(): Promise<void> {
    await this.refreshFeeds();
  }

  destroy(): void {
    this.stopRefresh();
    if (this.billboards && this.viewer) {
      this.viewer.scene.primitives.remove(this.billboards);
    }
    if (this.labels && this.viewer) {
      this.viewer.scene.primitives.remove(this.labels);
    }
    this.imageCache.clear();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.cameras.length;
  }

  private createCameraMarkers(): void {
    if (!this.billboards || !this.labels) return;

    for (const cam of this.cameras) {
      const position = Cesium.Cartesian3.fromDegrees(cam.lng, cam.lat, 30);

      // Create a camera icon as a canvas billboard
      const canvas = this.createCameraIcon(cam.id);
      this.billboards.add({
        position,
        image: canvas,
        width: 64,
        height: 48,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      // Label
      this.labels.add({
        position,
        text: `[CAM] ${cam.name}`,
        font: '10px monospace',
        fillColor: Cesium.Color.fromCssColorString('#00ccff'),
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 5),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }
  }

  private createCameraIcon(camId: string): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext('2d')!;

    // Draw camera feed placeholder with scan effect
    ctx.fillStyle = '#0a1a0a';
    ctx.fillRect(0, 0, 64, 48);

    // Border
    ctx.strokeStyle = '#00ccff';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, 64, 48);

    // "LIVE" indicator
    ctx.fillStyle = '#ff0044';
    ctx.beginPath();
    ctx.arc(6, 6, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#00ccff';
    ctx.font = '8px monospace';
    ctx.fillText('LIVE', 12, 9);

    // Camera icon
    ctx.fillStyle = '#00ffaa';
    ctx.font = '16px monospace';
    ctx.fillText('📹', 22, 32);

    this.imageCache.set(camId, canvas);
    return canvas;
  }

  private async refreshFeeds(): Promise<void> {
    if (!this.enabled || !this.billboards) return;

    for (let i = 0; i < this.cameras.length; i++) {
      const cam = this.cameras[i];

      try {
        // Attempt to load the actual feed image
        const img = new Image();
        img.crossOrigin = 'anonymous';

        await new Promise<void>((resolve, reject) => {
          img.onload = () => {
            // Draw the real feed onto the billboard canvas
            const canvas = this.imageCache.get(cam.id);
            if (canvas) {
              const ctx = canvas.getContext('2d')!;
              ctx.drawImage(img, 0, 0, 64, 48);

              // Re-add "LIVE" overlay
              ctx.fillStyle = '#ff0044';
              ctx.beginPath();
              ctx.arc(6, 6, 3, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#00ccff';
              ctx.font = '7px monospace';
              ctx.fillText('LIVE', 12, 9);

              // Scanline overlay
              ctx.strokeStyle = 'rgba(0, 255, 170, 0.1)';
              for (let y = 0; y < 48; y += 3) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(64, y);
                ctx.stroke();
              }

              // Update billboard
              const bb = this.billboards!.get(i);
              if (bb) {
                bb.image = canvas as any;
              }
            }
            resolve();
          };
          img.onerror = () => reject(new Error('Feed unavailable'));
          img.src = `${cam.feedUrl}?t=${Date.now()}`;
        });
      } catch {
        // Feed unavailable - keep placeholder
        console.debug(`[CCTV] Feed unavailable: ${cam.name}`);
      }
    }
  }

  private startRefresh(): void {
    // Refresh feeds every 60 seconds (cameras update ~1 frame/min)
    this.refreshTimer = setInterval(() => this.refreshFeeds(), 60000);
    // Initial fetch
    this.refreshFeeds();
  }

  private stopRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }
}
