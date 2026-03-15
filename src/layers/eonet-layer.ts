import {
  BillboardCollection,
  Cartesian2,
  Cartesian3,
  Color,
  LabelCollection,
  NearFarScalar,
  PolylineCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
} from 'cesium';
import type { DataLayer } from '../types';
import { geometryCentroid, geometryToLineRings, ringToDegreesArray } from '../utils/geojson';
import { showEntityInfo } from '../ui/entity-info-panel';

const EONET_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events/geojson?status=open&days=30';
const MAX_OUTLINE_EVENTS = 80;

interface EONETGeometry {
  type: string;
  coordinates: unknown;
  date?: string;
}

interface EONETFeature {
  id: string;
  geometry: EONETGeometry | null;
  properties: {
    title?: string;
    description?: string | null;
    link?: string;
    closed?: string | null;
    categories?: Array<{ id?: string | number; title?: string }>;
    sources?: Array<{ id?: string; url?: string }>;
  };
}

interface EONETResponse {
  features?: EONETFeature[];
}

function eventColor(category: string): Color {
  const value = category.toLowerCase();
  if (value.includes('wildfire')) return Color.fromCssColorString('#ff6600');
  if (value.includes('storm')) return Color.fromCssColorString('#00aaff');
  if (value.includes('volcano')) return Color.fromCssColorString('#ff0044');
  if (value.includes('ice')) return Color.fromCssColorString('#99ddff');
  if (value.includes('dust') || value.includes('haze')) return Color.fromCssColorString('#d6b56f');
  return Color.fromCssColorString('#5cb8c4');
}

function createEventMarker(color: Color): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 36;
  canvas.height = 36;
  const ctx = canvas.getContext('2d')!;

  const r = Math.round(color.red * 255);
  const g = Math.round(color.green * 255);
  const b = Math.round(color.blue * 255);
  const gradient = ctx.createRadialGradient(18, 18, 4, 18, 18, 16);
  gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.95)`);
  gradient.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, 0.36)`);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 36, 36);

  ctx.beginPath();
  ctx.arc(18, 18, 6, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.95)`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

export default class EONETLayer implements DataLayer {
  readonly id = 'eonet';
  readonly name = 'NATURAL EVENTS';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private outlines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private events: EONETFeature[] = [];

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;

    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    this.outlines = new PolylineCollection();
    this.outlines.show = false;
    viewer.scene.primitives.add(this.outlines);

    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: Cartesian2 }) => {
      if (!this.enabled || !this.viewer) return;
      const picked = this.viewer.scene.pick(click.position) as { id?: { kind?: string; data?: EONETFeature } } | undefined;
      if (picked?.id?.kind === 'eonet-event' && picked.id.data) {
        this.showEventInfo(picked.id.data);
      }
    }, ScreenSpaceEventType.LEFT_CLICK);
  }

  enable(): void {
    this.enabled = true;
    if (this.billboards) this.billboards.show = true;
    if (this.labels) this.labels.show = true;
    if (this.outlines) this.outlines.show = true;
  }

  disable(): void {
    this.enabled = false;
    if (this.billboards) this.billboards.show = false;
    if (this.labels) this.labels.show = false;
    if (this.outlines) this.outlines.show = false;
  }

  async update(): Promise<void> {
    if (!this.billboards || !this.labels || !this.outlines) return;

    try {
      const response = await fetch(EONET_URL);
      if (!response.ok) {
        console.warn(`[EONET] Fetch failed: ${response.status}`);
        return;
      }

      const data = await response.json() as EONETResponse;
      this.events = (data.features ?? []).filter((feature) => geometryCentroid(feature.geometry) !== null);
    } catch (err) {
      console.warn('[EONET] Fetch error:', err);
      return;
    }

    this.billboards.removeAll();
    this.labels.removeAll();
    this.outlines.removeAll();

    for (let i = 0; i < this.events.length; i++) {
      const event = this.events[i];
      const centroid = geometryCentroid(event.geometry);
      if (!centroid) continue;

      const category = event.properties.categories?.[0]?.title ?? 'Natural Event';
      const color = eventColor(category);
      const id = { kind: 'eonet-event', data: event };

      this.billboards.add({
        id,
        position: Cartesian3.fromDegrees(centroid.lng, centroid.lat, 120),
        image: createEventMarker(color),
        width: 26,
        height: 26,
        scaleByDistance: new NearFarScalar(8e4, 1.5, 2e7, 0.45),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        id,
        position: Cartesian3.fromDegrees(centroid.lng, centroid.lat, 120),
        text: truncate(event.properties.title ?? category, 26).toUpperCase(),
        font: '10px monospace',
        fillColor: color,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, 20),
        scaleByDistance: new NearFarScalar(3e4, 1.2, 2e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      if (i >= MAX_OUTLINE_EVENTS || !event.geometry) continue;
      for (const ring of geometryToLineRings(event.geometry).slice(0, 3)) {
        if (ring.length < 2) continue;
        this.outlines.add({
          positions: Cartesian3.fromDegreesArray(ringToDegreesArray(ring, true)),
          width: 1.25,
          material: color.withAlpha(0.38),
        });
      }
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[EONET] Updated: ${this.entityCount} open natural events`, 'color: #5cb8c4;');
  }

  destroy(): void {
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }
    if (this.viewer && this.billboards) this.viewer.scene.primitives.remove(this.billboards);
    if (this.viewer && this.labels) this.viewer.scene.primitives.remove(this.labels);
    if (this.viewer && this.outlines) this.viewer.scene.primitives.remove(this.outlines);
    this.billboards = null;
    this.labels = null;
    this.outlines = null;
    this.viewer = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.entityCount;
  }

  private showEventInfo(event: EONETFeature): void {
    const category = event.properties.categories?.[0]?.title ?? 'Natural Event';
    const sources = (event.properties.sources ?? []).map((source) => source.id).filter(Boolean).join(', ') || 'NASA';
    showEntityInfo({
      title: event.properties.title ?? 'NATURAL EVENT',
      subtitle: category.toUpperCase(),
      icon: '🌎',
      color: eventColor(category).toCssColorString(),
      fields: [
        { label: 'CATEGORY', value: category.toUpperCase(), accent: true },
        { label: 'STATUS', value: event.properties.closed ? 'CLOSED' : 'OPEN' },
        { label: 'UPDATED', value: formatTimestamp(event.geometry?.date) },
        { label: 'SOURCES', value: sources },
        { label: 'EVENT ID', value: event.id },
      ],
    });
  }
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

function formatTimestamp(value: string | undefined): string {
  if (!value) return '--';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}
