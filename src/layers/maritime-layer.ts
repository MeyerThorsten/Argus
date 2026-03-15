import {
  BillboardCollection,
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
import { LOCAL_API_BASE } from '../config/api';

const MAX_VISIBLE_SHIPS = 260;
const MAX_ALTITUDE_METERS = 18_000_000;

interface ShipRecord {
  mmsi: string;
  name: string;
  lat: number;
  lng: number;
  sog: number | null;
  cog: number | null;
  heading: number | null;
  navStatus: string;
  lastSeen: number;
}

interface ShipsResponse {
  configured: boolean;
  connected: boolean;
  ships: ShipRecord[];
}

function createShipMarker(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 28;
  canvas.height = 28;
  const ctx = canvas.getContext('2d')!;

  ctx.translate(14, 14);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(6, 8);
  ctx.lineTo(0, 4);
  ctx.lineTo(-6, 8);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 255, 136, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

export default class MaritimeLayer implements DataLayer {
  readonly id = 'ships';
  readonly name = 'MARITIME AIS';

  private viewer: Viewer | null = null;
  private billboards: BillboardCollection | null = null;
  private labels: LabelCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private ships: ShipRecord[] = [];
  private marker: HTMLCanvasElement | null = null;
  private warnedNoConfig = false;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;
    this.billboards = new BillboardCollection({ scene: viewer.scene });
    this.billboards.show = false;
    viewer.scene.primitives.add(this.billboards);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    this.marker = createShipMarker();
    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: Cartesian2 }) => {
      if (!this.enabled || !this.viewer) return;
      const picked = this.viewer.scene.pick(click.position) as { id?: { kind?: string; data?: ShipRecord } } | undefined;
      if (picked?.id?.kind === 'ship' && picked.id.data) {
        this.showShipInfo(picked.id.data);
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

    const height = this.viewer.camera.positionCartographic.height;
    if (height > MAX_ALTITUDE_METERS) {
      this.billboards.removeAll();
      this.labels.removeAll();
      this.entityCount = 0;
      return;
    }

    const rectangle = this.viewer.camera.computeViewRectangle();
    if (!rectangle) return;

    const bbox = rectangleToBbox(rectangle);
    if (!bbox) return;

    try {
      const response = await fetch(
        `${LOCAL_API_BASE}/ais/ships?bbox=${bbox.join(',')}&limit=${MAX_VISIBLE_SHIPS}`,
      );
      if (!response.ok) {
        console.warn(`[SHIPS] Fetch failed: ${response.status}`);
        return;
      }

      const data = await response.json() as ShipsResponse;
      if (!data.configured) {
        if (!this.warnedNoConfig) {
          console.warn('[SHIPS] AISStream API key not configured in the local server.');
          this.warnedNoConfig = true;
        }
        this.ships = [];
      } else {
        this.ships = data.ships ?? [];
      }
    } catch (err) {
      console.warn('[SHIPS] Fetch error:', err);
      return;
    }

    this.billboards.removeAll();
    this.labels.removeAll();

    for (const ship of this.ships) {
      const id = { kind: 'ship', data: ship };
      this.billboards.add({
        id,
        position: Cartesian3.fromDegrees(ship.lng, ship.lat, 30),
        image: this.marker,
        width: 22,
        height: 22,
        rotation: CesiumMath.toRadians(ship.heading ?? ship.cog ?? 0),
        color: Color.fromCssColorString('#00ff88'),
        scaleByDistance: new NearFarScalar(2e4, 1.4, 7e6, 0.45),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      this.labels.add({
        id,
        position: Cartesian3.fromDegrees(ship.lng, ship.lat, 30),
        text: truncate((ship.name || ship.mmsi).toUpperCase(), 22),
        font: '10px monospace',
        fillColor: Color.fromCssColorString('#00ff88'),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, 16),
        scaleByDistance: new NearFarScalar(1e4, 1.1, 1e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = this.ships.length;
    console.log(`%c[SHIPS] Updated: ${this.entityCount} vessels in view`, 'color: #00ff88;');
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

  private showShipInfo(ship: ShipRecord): void {
    showEntityInfo({
      title: ship.name || `MMSI ${ship.mmsi}`,
      subtitle: 'AISStream maritime relay',
      icon: '⛴',
      color: '#00ff88',
      fields: [
        { label: 'MMSI', value: ship.mmsi, accent: true },
        { label: 'SPEED', value: ship.sog != null ? `${ship.sog.toFixed(1)} kn` : 'Unknown' },
        { label: 'COURSE', value: ship.cog != null ? `${Math.round(ship.cog)}°` : 'Unknown' },
        { label: 'HEADING', value: ship.heading != null ? `${Math.round(ship.heading)}°` : 'Unknown' },
        { label: 'STATUS', value: ship.navStatus || 'Unknown' },
        { label: 'LAST SEEN', value: new Date(ship.lastSeen).toLocaleTimeString() },
      ],
    });
  }
}

function rectangleToBbox(rectangle: Rectangle): [number, number, number, number] | null {
  const west = CesiumMath.toDegrees(rectangle.west);
  const south = CesiumMath.toDegrees(rectangle.south);
  const east = CesiumMath.toDegrees(rectangle.east);
  const north = CesiumMath.toDegrees(rectangle.north);
  if (east < west) return null;
  return [west, south, east, north];
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}
