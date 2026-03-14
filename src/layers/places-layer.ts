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
import { searchNearbyPlaces } from '../utils/google-maps-api';

// ── Diamond marker canvas ──

function createDiamondMarker(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = 16;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const r = 6;

  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();

  ctx.fillStyle = 'rgba(92, 184, 196, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(92, 184, 196, 1.0)';
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

// ── Places Layer ──

const MAX_ALT_KM = 50;
const DEBOUNCE_MS = 2000;
const CYAN = Color.fromCssColorString('#5cb8c4');

export default class PlacesLayer implements DataLayer {
  readonly id = 'places';
  readonly name = 'NEARBY PLACES';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private enabled = false;
  private entityCount = 0;
  private diamondImage: HTMLCanvasElement | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private cameraChangeRemover: (() => void) | null = null;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;

    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    this.diamondImage = createDiamondMarker();
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
    this.startListening();
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    this.stopListening();
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.billboards || !this.labels || !this.diamondImage) return;

    // Only show when camera is below 50km altitude
    const altMeters = this.viewer.camera.positionCartographic.height;
    if (altMeters > MAX_ALT_KM * 1000) {
      this.billboards.removeAll();
      this.labels.removeAll();
      this.entityCount = 0;
      return;
    }

    // Get camera target
    const center = new Cartesian2(
      this.viewer.canvas.clientWidth / 2,
      this.viewer.canvas.clientHeight / 2,
    );
    const cartesian = this.viewer.scene.pickPosition(center);
    if (!cartesian) return;

    const carto = Cartographic.fromCartesian(cartesian);
    const lat = CesiumMath.toDegrees(carto.latitude);
    const lng = CesiumMath.toDegrees(carto.longitude);

    // Radius based on altitude (wider search at higher altitude)
    const radius = Math.min(50000, Math.max(1000, altMeters / 2));

    const places = await searchNearbyPlaces(lat, lng, radius);

    // Clear and redraw
    this.billboards.removeAll();
    this.labels.removeAll();

    for (const place of places) {
      this.billboards.add({
        position: Cartesian3.fromDegrees(place.lng, place.lat, 50),
        image: this.diamondImage,
        width: 16,
        height: 16,
        scaleByDistance: new NearFarScalar(1e3, 1.5, 5e5, 0.5),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        position: Cartesian3.fromDegrees(place.lng, place.lat, 50),
        text: place.name.toUpperCase(),
        font: '10px monospace',
        fillColor: CYAN,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(12, 0),
        scaleByDistance: new NearFarScalar(1e3, 1.2, 5e5, 0.3),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[PLACES] Updated: ${this.entityCount} nearby places`, 'color: #5cb8c4;');
  }

  destroy(): void {
    this.stopListening();
    if (this.viewer && this.billboards) {
      this.viewer.scene.primitives.remove(this.billboards);
    }
    if (this.viewer && this.labels) {
      this.viewer.scene.primitives.remove(this.labels);
    }
    this.billboards = null;
    this.labels = null;
    this.diamondImage = null;
    this.viewer = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.entityCount;
  }

  // ── Private: Camera change listener with debounce ──

  private startListening(): void {
    if (!this.viewer || this.cameraChangeRemover) return;

    const handler = (): void => {
      if (!this.enabled) return;
      if (this.debounceTimer !== null) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        void this.update();
      }, DEBOUNCE_MS);
    };

    this.viewer.camera.changed.addEventListener(handler);
    this.cameraChangeRemover = () => {
      this.viewer?.camera.changed.removeEventListener(handler);
    };

    // Set a percentage threshold so changed fires more often
    this.viewer.camera.percentageChanged = 0.1;
  }

  private stopListening(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.cameraChangeRemover) {
      this.cameraChangeRemover();
      this.cameraChangeRemover = null;
    }
  }
}
