import {
  BillboardCollection,
  Cartesian2,
  Cartesian3,
  Color,
  LabelCollection,
  Material,
  NearFarScalar,
  PolylineCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
} from 'cesium';
import type { DataLayer } from '../types';
import { geometryCentroid, geometryToLineRings, ringToDegreesArray } from '../utils/geojson';
import { showEntityInfo } from '../ui/entity-info-panel';

const ALERTS_URL = 'https://api.weather.gov/alerts/active?status=actual&message_type=alert';
const MAX_OUTLINE_ALERTS = 80;

interface AlertGeometry {
  type: string;
  coordinates: unknown;
}

interface AlertProperties {
  id?: string;
  areaDesc?: string;
  severity?: string;
  certainty?: string;
  urgency?: string;
  event?: string;
  headline?: string;
  description?: string;
  instruction?: string;
  effective?: string;
  expires?: string;
  senderName?: string;
}

interface AlertFeature {
  id: string;
  geometry: AlertGeometry | null;
  properties: AlertProperties;
}

interface AlertsResponse {
  features?: AlertFeature[];
}

function severityColor(severity: string | undefined): Color {
  switch ((severity ?? '').toLowerCase()) {
    case 'extreme':
      return Color.fromCssColorString('#ff0044');
    case 'severe':
      return Color.fromCssColorString('#ff6600');
    case 'moderate':
      return Color.fromCssColorString('#ffcc00');
    case 'minor':
      return Color.fromCssColorString('#5cb8c4');
    default:
      return Color.fromCssColorString('#d6b56f');
  }
}

function createAlertMarker(color: Color): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 40;
  const ctx = canvas.getContext('2d')!;

  const r = Math.round(color.red * 255);
  const g = Math.round(color.green * 255);
  const b = Math.round(color.blue * 255);

  ctx.beginPath();
  ctx.moveTo(20, 4);
  ctx.lineTo(36, 34);
  ctx.lineTo(4, 34);
  ctx.closePath();
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.9)`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#081018';
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('!', 20, 27);

  return canvas;
}

export default class NWSAlertsLayer implements DataLayer {
  readonly id = 'alerts';
  readonly name = 'NWS ALERTS';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private outlines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private alerts: AlertFeature[] = [];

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
      const picked = this.viewer.scene.pick(click.position) as { id?: { kind?: string; data?: AlertFeature } } | undefined;
      if (picked?.id?.kind === 'nws-alert' && picked.id.data) {
        this.showAlertInfo(picked.id.data);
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
      const response = await fetch(ALERTS_URL, {
        headers: {
          Accept: 'application/geo+json, application/json',
        },
      });
      if (!response.ok) {
        console.warn(`[ALERTS] Fetch failed: ${response.status}`);
        return;
      }

      const data = await response.json() as AlertsResponse;
      this.alerts = (data.features ?? []).filter((feature) => geometryCentroid(feature.geometry) !== null);
    } catch (err) {
      console.warn('[ALERTS] Fetch error:', err);
      return;
    }

    this.billboards.removeAll();
    this.labels.removeAll();
    // Recreate outlines collection — removeAll() crashes on polylines with materials
    if (this.viewer) {
      this.viewer.scene.primitives.remove(this.outlines);
      this.outlines = new PolylineCollection();
      this.outlines.show = this.enabled;
      this.viewer.scene.primitives.add(this.outlines);
    }

    for (let i = 0; i < this.alerts.length; i++) {
      const alert = this.alerts[i];
      const centroid = geometryCentroid(alert.geometry);
      if (!centroid) continue;

      const color = severityColor(alert.properties.severity);
      const marker = createAlertMarker(color);
      const id = { kind: 'nws-alert', data: alert };

      this.billboards.add({
        id,
        position: Cartesian3.fromDegrees(centroid.lng, centroid.lat, 120),
        image: marker,
        width: 28,
        height: 28,
        scaleByDistance: new NearFarScalar(5e4, 1.4, 1.5e7, 0.45),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        id,
        position: Cartesian3.fromDegrees(centroid.lng, centroid.lat, 120),
        text: (alert.properties.event ?? 'ALERT').toUpperCase(),
        font: '10px monospace',
        fillColor: color,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, 22),
        scaleByDistance: new NearFarScalar(2e4, 1.1, 2e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      if (i >= MAX_OUTLINE_ALERTS || !alert.geometry) continue;
      const rings = geometryToLineRings(alert.geometry).slice(0, 3);
      for (const ring of rings) {
        if (ring.length < 2) continue;
        this.outlines.add({
          positions: Cartesian3.fromDegreesArray(ringToDegreesArray(ring, true)),
          width: 1.4,
          material: Material.fromType('Color', { color: color.withAlpha(0.42) }),
        });
      }
    }

    this.entityCount = this.billboards.length;
    console.log(`%c[ALERTS] Updated: ${this.entityCount} active NWS alerts`, 'color: #ffcc00;');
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

  private showAlertInfo(alert: AlertFeature): void {
    const severity = alert.properties.severity ?? 'Unknown';
    showEntityInfo({
      title: alert.properties.event ?? 'NWS ALERT',
      subtitle: alert.properties.headline ?? alert.properties.senderName ?? 'National Weather Service',
      icon: '⚠',
      color: severityColor(severity).toCssColorString(),
      fields: [
        { label: 'SEVERITY', value: severity.toUpperCase(), accent: true },
        { label: 'URGENCY', value: (alert.properties.urgency ?? 'Unknown').toUpperCase() },
        { label: 'CERTAINTY', value: (alert.properties.certainty ?? 'Unknown').toUpperCase() },
        { label: 'AREA', value: alert.properties.areaDesc ?? 'Unknown' },
        { label: 'EFFECTIVE', value: formatTimestamp(alert.properties.effective) },
        { label: 'EXPIRES', value: formatTimestamp(alert.properties.expires) },
      ],
    });
  }
}

function formatTimestamp(value: string | undefined): string {
  if (!value) return '--';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}
