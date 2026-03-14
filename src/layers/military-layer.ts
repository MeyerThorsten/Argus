import {
  Viewer,
  Cartesian2,
  Cartesian3,
  Color,
  PointPrimitiveCollection,
  PolylineCollection,
  LabelCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  NearFarScalar,
  Math as CesiumMath,
  Material,
} from 'cesium';
import type { DataLayer } from '../types';
import { showEntityInfo } from '../ui/entity-info-panel';

// ── adsb.lol API (free, no key, CORS-friendly) ──
// Also try ADS-B Exchange via RapidAPI if key is set

const ADSB_LOL_MIL_URL = 'https://api.adsb.lol/v2/mil';
const ADSB_RAPIDAPI_URL = 'https://adsbexchange-com1.p.rapidapi.com/v2/mil/';

interface MilitaryAircraft {
  icao: string;
  callsign: string;
  type: string;
  lat: number;
  lng: number;
  altitude: number; // feet
  speed: number;    // knots
  heading: number;
  country: string;
  squawk?: string;
  dbFlags?: number;
  registration?: string;
}

function parseADSBResponse(data: { ac?: unknown[] }): MilitaryAircraft[] {
  if (!data.ac || !Array.isArray(data.ac)) return [];

  const results: MilitaryAircraft[] = [];
  for (const ac of data.ac) {
    const a = ac as Record<string, unknown>;
    const lat = a.lat as number | undefined;
    const lon = a.lon as number | undefined;
    if (lat == null || lon == null) continue;

    // adsb.lol uses alt_baro (string or number), gs for ground speed
    let altitude = 0;
    const altBaro = a.alt_baro ?? a.alt;
    if (typeof altBaro === 'number') altitude = altBaro;
    else if (typeof altBaro === 'string' && altBaro !== 'ground') altitude = parseInt(altBaro, 10) || 0;

    results.push({
      icao: (a.hex as string) || '',
      callsign: ((a.flight as string) || '').trim(),
      type: (a.t as string) || (a.desc as string) || 'UNKNOWN',
      lat,
      lng: lon,
      altitude,
      speed: (a.gs as number) || 0,
      heading: (a.track as number) || (a.true_heading as number) || 0,
      country: (a.country as string) || '',
      squawk: (a.squawk as string) || undefined,
      dbFlags: (a.dbFlags as number) || 0,
      registration: (a.r as string) || undefined,
    });
  }
  return results;
}

// ── Military Layer ──

export default class MilitaryLayer implements DataLayer {
  readonly id = 'military';
  readonly name = 'Military (ADS-B)';

  private viewer: Viewer | null = null;
  private points: PointPrimitiveCollection | null = null;
  private labels: LabelCollection | null = null;
  private trackLines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private aircraft: MilitaryAircraft[] = [];
  private selectedIndex = -1;
  private backoffUntil = 0;
  private consecutiveFailures = 0;

  async init(viewer: Viewer): Promise<void> {
    this.viewer = viewer;

    this.points = new PointPrimitiveCollection();
    this.points.show = false;
    viewer.scene.primitives.add(this.points);

    this.labels = new LabelCollection({ scene: viewer.scene });
    this.labels.show = false;
    viewer.scene.primitives.add(this.labels);

    this.trackLines = new PolylineCollection();
    this.trackLines.show = false;
    viewer.scene.primitives.add(this.trackLines);

    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((click: { position: { x: number; y: number } }) => {
      if (!this.enabled || !this.viewer) return;
      this.handleClick(click.position);
    }, ScreenSpaceEventType.LEFT_CLICK);
  }

  enable(): void {
    this.enabled = true;
    if (this.points) this.points.show = true;
    if (this.labels) this.labels.show = true;
    if (this.trackLines) this.trackLines.show = true;
  }

  disable(): void {
    this.enabled = false;
    if (this.points) this.points.show = false;
    if (this.labels) this.labels.show = false;
    if (this.trackLines) this.trackLines.show = false;
    this.clearSelection();
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.points || !this.labels) return;

    // Exponential backoff
    if (Date.now() < this.backoffUntil) return;

    let newAircraft: MilitaryAircraft[] = [];

    // Try adsb.lol first (free, no key)
    try {
      const response = await fetch(ADSB_LOL_MIL_URL);

      if (response.status === 429) {
        this.consecutiveFailures++;
        const backoffSec = Math.min(300, 30 * Math.pow(2, this.consecutiveFailures - 1));
        this.backoffUntil = Date.now() + backoffSec * 1000;
        console.warn(`[MILITARY] Rate limited — backing off ${backoffSec}s`);
        return;
      }

      if (response.ok) {
        const data = await response.json() as { ac?: unknown[] };
        newAircraft = parseADSBResponse(data);
      }
    } catch {
      // adsb.lol failed — try RapidAPI fallback
    }

    // Fallback: ADS-B Exchange via RapidAPI (if key is set)
    if (newAircraft.length === 0) {
      const apiKey = import.meta.env.VITE_ADSB_API_KEY;
      if (apiKey) {
        try {
          const response = await fetch(ADSB_RAPIDAPI_URL, {
            headers: {
              'X-RapidAPI-Key': apiKey,
              'X-RapidAPI-Host': 'adsbexchange-com1.p.rapidapi.com',
            },
          });
          if (response.ok) {
            const data = await response.json() as { ac?: unknown[] };
            newAircraft = parseADSBResponse(data);
          }
        } catch {
          // Both sources failed
        }
      }
    }

    if (newAircraft.length === 0) {
      if (this.consecutiveFailures === 0) {
        console.warn('[MILITARY] No data from any source');
      }
      this.consecutiveFailures++;
      return; // keep existing data on screen
    }

    this.consecutiveFailures = 0;
    this.aircraft = newAircraft;

    // Don't overwrite historical view — data is still fetched for storage
    if (this.historicalMode) return;

    this.clearSelection();
    this.points.removeAll();
    this.labels.removeAll();

    const milColor = Color.fromCssColorString('#ff6600');
    const labelColor = Color.fromCssColorString('#ff6600').withAlpha(0.9);

    for (const ac of this.aircraft) {
      if (ac.altitude <= 0) continue; // skip ground
      const altMeters = ac.altitude * 0.3048;

      this.points.add({
        position: Cartesian3.fromDegrees(ac.lng, ac.lat, altMeters),
        pixelSize: 5,
        color: milColor,
        outlineColor: Color.fromCssColorString('#ff6600').withAlpha(0.4),
        outlineWidth: 2,
        scaleByDistance: new NearFarScalar(5e5, 2.5, 5e7, 0.8),
      });

      const altStr = ac.altitude >= 1000
        ? `FL${Math.round(ac.altitude / 100)}`
        : `${Math.round(ac.altitude)}ft`;

      const labelText = ac.callsign
        ? `${ac.callsign} ${altStr}`
        : `${ac.icao.toUpperCase()} ${altStr}`;

      this.labels.add({
        position: Cartesian3.fromDegrees(ac.lng, ac.lat, altMeters + 1000),
        text: labelText,
        font: '10px monospace',
        fillColor: labelColor,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: { x: 10, y: -6 } as unknown as import('cesium').Cartesian2,
        scaleByDistance: new NearFarScalar(2e5, 1.0, 5e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = this.points.length;
    console.log(`%c[MILITARY] Updated: ${this.entityCount} military aircraft`, 'color: #ff6600;');
  }

  destroy(): void {
    if (this.handler) { this.handler.destroy(); this.handler = null; }
    if (this.viewer && this.points) this.viewer.scene.primitives.remove(this.points);
    if (this.viewer && this.labels) this.viewer.scene.primitives.remove(this.labels);
    if (this.viewer && this.trackLines) this.viewer.scene.primitives.remove(this.trackLines);
    this.points = null;
    this.labels = null;
    this.trackLines = null;
    this.viewer = null;
  }

  isEnabled(): boolean { return this.enabled; }
  getEntityCount(): number { return this.entityCount; }

  getSnapshotData(): unknown[] {
    return this.aircraft
      .filter((ac) => ac.altitude > 0)
      .map((ac) => ({
        icao: ac.icao,
        callsign: ac.callsign,
        type: ac.type,
        lat: ac.lat,
        lng: ac.lng,
        altitude: ac.altitude,
        speed: ac.speed,
        heading: ac.heading,
        country: ac.country,
        squawk: ac.squawk,
        registration: ac.registration,
      }));
  }

  private historicalMode = false;

  renderHistorical(data: unknown[]): void {
    if (!this.points || !this.labels) return;
    this.historicalMode = true;
    this.clearSelection();
    this.points.removeAll();
    this.labels.removeAll();

    const milColor = Color.fromCssColorString('#ff6600').withAlpha(0.6);
    const labelColor = Color.fromCssColorString('#ff6600').withAlpha(0.5);

    for (const raw of data) {
      const d = raw as Record<string, unknown>;
      const lat = d.lat as number;
      const lng = d.lng as number;
      const altitude = (d.altitude as number) || 10000;
      const altMeters = altitude * 0.3048;
      const callsign = (d.callsign as string) || '';
      const icao = (d.icao as string) || '';

      this.points.add({
        position: Cartesian3.fromDegrees(lng, lat, altMeters),
        pixelSize: 5,
        color: milColor,
        outlineColor: Color.fromCssColorString('#ff6600').withAlpha(0.2),
        outlineWidth: 2,
        scaleByDistance: new NearFarScalar(5e5, 2.5, 5e7, 0.8),
      });

      const altStr = altitude >= 1000
        ? `FL${Math.round(altitude / 100)}`
        : `${Math.round(altitude)}ft`;
      const labelText = callsign ? `${callsign} ${altStr}` : `${icao.toUpperCase()} ${altStr}`;

      this.labels.add({
        position: Cartesian3.fromDegrees(lng, lat, altMeters + 1000),
        text: labelText,
        font: '10px monospace',
        fillColor: labelColor,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: { x: 10, y: -6 } as unknown as import('cesium').Cartesian2,
        scaleByDistance: new NearFarScalar(2e5, 1.0, 5e6, 0.0),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    this.entityCount = this.points.length;
  }

  resumeLive(): void {
    this.historicalMode = false;
  }

  // ── Click handling ──

  private handleClick(screenPos: { x: number; y: number }): void {
    if (!this.viewer || !this.points) return;

    const screenCartesian = new Cartesian2(screenPos.x, screenPos.y);
    const cartesian = this.viewer.scene.pickPosition(screenCartesian);
    if (!cartesian) return;

    let minDist = Infinity;
    let nearestIdx = -1;

    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points.get(i);
      const dist = Cartesian3.distance(pt.position, cartesian);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }

    const camHeight = this.viewer.camera.positionCartographic.height;
    const threshold = Math.max(80000, camHeight * 0.15);

    if (nearestIdx >= 0 && minDist < threshold) {
      this.selectAircraft(nearestIdx);
    }
  }

  private selectAircraft(index: number): void {
    if (!this.points || !this.trackLines) return;

    // Map point index to aircraft (skipping ground aircraft)
    let acIdx = -1;
    let pIdx = 0;
    for (let i = 0; i < this.aircraft.length; i++) {
      if (this.aircraft[i].altitude <= 0) continue;
      if (pIdx === index) { acIdx = i; break; }
      pIdx++;
    }
    if (acIdx < 0) return;

    this.clearSelection();
    this.selectedIndex = index;

    const ac = this.aircraft[acIdx];
    const altMeters = ac.altitude * 0.3048;

    // Highlight point
    const pt = this.points.get(index);
    if (pt) {
      pt.pixelSize = 10;
      pt.color = Color.WHITE;
      pt.outlineColor = Color.fromCssColorString('#ff6600');
      pt.outlineWidth = 3;
    }

    // Draw heading line (~5 min forward)
    if (ac.heading != null && ac.speed > 0) {
      const headingRad = CesiumMath.toRadians(ac.heading);
      const speedKmS = ac.speed * 1.852 / 3600;
      const distKm = speedKmS * 300;
      const dLat = (distKm / 111) * Math.cos(headingRad);
      const dLng = (distKm / (111 * Math.cos(CesiumMath.toRadians(ac.lat)))) * Math.sin(headingRad);

      const steps = 20;
      for (let i = 0; i < steps; i += 2) {
        const f0 = i / steps;
        const f1 = (i + 1) / steps;
        this.trackLines.add({
          positions: [
            Cartesian3.fromDegrees(ac.lng + dLng * f0, ac.lat + dLat * f0, altMeters),
            Cartesian3.fromDegrees(ac.lng + dLng * f1, ac.lat + dLat * f1, altMeters),
          ],
          width: 2,
          material: Material.fromType('Color', { color: Color.fromCssColorString('#ff6600').withAlpha(0.5 - f0 * 0.4) }),
        });
      }
    }

    // Show info panel
    const altStr = ac.altitude >= 1000 ? `FL${Math.round(ac.altitude / 100)}` : `${ac.altitude} ft`;
    const speedKmh = (ac.speed * 1.852).toFixed(0);

    showEntityInfo({
      title: ac.callsign || ac.icao.toUpperCase(),
      subtitle: `${ac.type} \u2014 ${ac.country || 'Unknown'}`,
      icon: '\uD83C\uDF96',
      color: '#ff6600',
      fields: [
        { label: 'AIRCRAFT TYPE', value: ac.type, accent: true },
        ...(ac.country ? [{ label: 'COUNTRY', value: ac.country, accent: true }] : []),
        { label: 'CALLSIGN', value: ac.callsign || '\u2014' },
        { label: 'ICAO HEX', value: ac.icao.toUpperCase() },
        ...(ac.registration ? [{ label: 'REGISTRATION', value: ac.registration }] : []),
        { label: 'ALTITUDE', value: `${ac.altitude.toLocaleString()} ft (${altStr})` },
        { label: 'GROUND SPEED', value: `${ac.speed} kts / ${speedKmh} km/h` },
        { label: 'HEADING', value: `${ac.heading.toFixed(1)}\u00b0` },
        { label: 'POSITION', value: `${ac.lat.toFixed(4)}, ${ac.lng.toFixed(4)}` },
        ...(ac.squawk ? [{ label: 'SQUAWK', value: ac.squawk }] : []),
      ],
    });
  }

  private clearSelection(): void {
    if (this.trackLines) this.trackLines.removeAll();

    if (this.points && this.selectedIndex >= 0 && this.selectedIndex < this.points.length) {
      const pt = this.points.get(this.selectedIndex);
      pt.pixelSize = 5;
      pt.color = Color.fromCssColorString('#ff6600');
      pt.outlineColor = Color.fromCssColorString('#ff6600').withAlpha(0.4);
      pt.outlineWidth = 2;
    }

    this.selectedIndex = -1;
  }
}
