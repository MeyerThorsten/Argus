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
import { LOCAL_API_BASE } from '../config/api';
import { boundsToBbox, getViewBounds } from '../utils/view-bounds';

// ── OpenSky API ──

const OPENSKY_API_URL = 'https://opensky-network.org/api/states/all';
const OPENSKY_TOKEN_URL = 'https://opensky-network.org/api/oauth/token';
const OPENSKY_TRACK_URL = 'https://opensky-network.org/api/tracks/all';

interface StateVector {
  icao24: string;
  callsign: string;
  originCountry: string;
  longitude: number | null;
  latitude: number | null;
  baroAltitude: number | null;
  onGround: boolean;
  velocity: number | null;
  trueTrack: number | null;
  verticalRate: number | null;
  geoAltitude: number | null;
  lastContact: number | null;
  registration?: string;
  type?: string;
  category?: number | null;
  dbFlags?: number;
  source?: 'opensky' | 'adsbexchange' | 'aviationedge';
}

type AircraftSource = 'opensky' | 'adsbexchange' | 'aviationedge';

interface ProviderAircraftResponse {
  aircraft?: StateVector[];
}

function parseStateVectors(data: { states: unknown[] | null }): StateVector[] {
  if (!data.states) return [];

  const results: StateVector[] = [];
  for (const s of data.states) {
    const sv = s as (string | number | boolean | null)[];
    if (!sv || sv.length < 17) continue;

    const lat = sv[6] as number | null;
    const lng = sv[5] as number | null;
    if (lat == null || lng == null) continue;

    results.push({
      icao24: (sv[0] as string) || '',
      callsign: ((sv[1] as string) || '').trim(),
      originCountry: (sv[2] as string) || '',
      longitude: lng,
      latitude: lat,
      baroAltitude: sv[7] as number | null,
      onGround: sv[8] as boolean,
      velocity: sv[9] as number | null,
      trueTrack: sv[10] as number | null,
      verticalRate: sv[11] as number | null,
      geoAltitude: sv[13] as number | null,
      lastContact: sv[4] as number | null,
      category: typeof sv[17] === 'number' ? (sv[17] as number) : null,
      source: 'opensky',
    });
  }
  return results;
}

// ── OAuth2 Token Management ──

let cachedToken: string | null = null;
let tokenExpiry = 0;

async function getOAuth2Token(): Promise<string | null> {
  const clientId = import.meta.env.VITE_OPENSKY_CLIENT_ID;
  const clientSecret = import.meta.env.VITE_OPENSKY_CLIENT_SECRET;

  if (!clientId || !clientSecret) return null;

  if (cachedToken && Date.now() < tokenExpiry - 30000) {
    return cachedToken;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    const response = await fetch(OPENSKY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) return null;

    const data = await response.json() as { access_token: string; expires_in: number };
    cachedToken = data.access_token;
    tokenExpiry = Date.now() + data.expires_in * 1000;
    return cachedToken;
  } catch {
    return null;
  }
}

// ── Aircraft Layer ──

export default class AircraftLayer implements DataLayer {
  readonly id = 'aircraft';
  readonly name = 'AIR TRAFFIC';

  private viewer: Viewer | null = null;
  private points: PointPrimitiveCollection | null = null;
  private labels: LabelCollection | null = null;
  private trackLines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private stateVectors: StateVector[] = [];
  private selectedIndex = -1;
  private backoffUntil = 0;
  private consecutiveFailures = 0;
  private activeSource: AircraftSource = 'opensky';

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

    if (Date.now() < this.backoffUntil) return;

    try {
      const newVectors = await this.fetchActiveSourceVectors();
      if (newVectors.length === 0) return;

      this.consecutiveFailures = 0;
      this.stateVectors = newVectors;
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
      if (status === 429) {
        this.consecutiveFailures++;
        const backoffSec = Math.min(300, 30 * Math.pow(2, this.consecutiveFailures - 1));
        this.backoffUntil = Date.now() + backoffSec * 1000;
        console.warn(`[AIRCRAFT] ${this.activeSource} rate limited — backing off ${backoffSec}s`);
        return;
      }

      this.consecutiveFailures++;
      console.warn(`[AIRCRAFT] ${this.activeSource} fetch error:`, err);
      return;
    }

    if (this.historicalMode) return;

    this.clearSelection();
    this.points.removeAll();
    this.labels.removeAll();

    const aircraftColor = Color.fromCssColorString('#00ff88');
    const labelColor = Color.fromCssColorString('#00ff88').withAlpha(0.9);

    for (const sv of this.stateVectors) {
      if (sv.onGround) continue;
      if (sv.longitude == null || sv.latitude == null) continue;

      const alt = (sv.geoAltitude ?? sv.baroAltitude ?? 10000);

      this.points.add({
        position: Cartesian3.fromDegrees(sv.longitude, sv.latitude, alt),
        pixelSize: 3,
        color: aircraftColor,
        outlineColor: Color.fromCssColorString('#00ff88').withAlpha(0.4),
        outlineWidth: 1,
        scaleByDistance: new NearFarScalar(5e5, 2.0, 5e7, 0.5),
      });

      if (sv.callsign) {
        this.labels.add({
          position: Cartesian3.fromDegrees(sv.longitude, sv.latitude, alt + 500),
          text: sv.callsign,
          font: '10px monospace',
          fillColor: labelColor,
          outlineColor: Color.BLACK,
          outlineWidth: 1,
          pixelOffset: { x: 8, y: -4 } as unknown as import('cesium').Cartesian2,
          scaleByDistance: new NearFarScalar(1e5, 1.0, 2e6, 0.0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }

    this.entityCount = this.points.length;
    console.log(`%c[AIRCRAFT] Updated: ${this.entityCount} aircraft`, 'color: #00ff88;');
  }

  private async fetchActiveSourceVectors(): Promise<StateVector[]> {
    if (this.activeSource === 'opensky') {
      return this.fetchOpenSkyVectors();
    }
    return this.fetchServerVectors(this.activeSource);
  }

  private async fetchOpenSkyVectors(): Promise<StateVector[]> {
    const headers: Record<string, string> = {};
    const token = await getOAuth2Token();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(OPENSKY_API_URL, { headers });
    if (response.status === 429) {
      throw { status: 429 };
    }
    if (!response.ok) {
      throw new Error(`OpenSky fetch failed: ${response.status}`);
    }

    const data = await response.json() as { states: unknown[] | null };
    return parseStateVectors(data);
  }

  private async fetchServerVectors(source: 'adsbexchange' | 'aviationedge'): Promise<StateVector[]> {
    const bounds = this.viewer ? getViewBounds(this.viewer) : null;
    const query = bounds ? `&bbox=${boundsToBbox(bounds).join(',')}` : '';
    const response = await fetch(`${LOCAL_API_BASE}/aircraft/live?source=${source}${query}&limit=600`);
    if (response.status === 429) {
      throw { status: 429 };
    }
    if (!response.ok) {
      throw new Error(`${source} fetch failed: ${response.status}`);
    }

    const data = await response.json() as ProviderAircraftResponse;
    return (data.aircraft ?? []).map((row) => ({
      ...row,
      source,
    }));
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

  getAvailableSources(): string[] {
    return ['opensky', 'adsbexchange', 'aviationedge'];
  }

  getActiveSource(): string {
    return this.activeSource;
  }

  async setActiveSource(sourceId: string): Promise<void> {
    if (sourceId !== 'opensky' && sourceId !== 'adsbexchange' && sourceId !== 'aviationedge') return;
    if (sourceId === this.activeSource) return;

    this.activeSource = sourceId;
    this.backoffUntil = 0;
    this.consecutiveFailures = 0;
    this.stateVectors = [];
    this.entityCount = 0;
    this.clearSelection();
    this.points?.removeAll();
    this.labels?.removeAll();

    if (this.enabled) {
      await this.update();
    }
  }

  getSnapshotData(): unknown[] {
    return this.stateVectors
      .filter((sv) => !sv.onGround && sv.longitude != null && sv.latitude != null)
      .map((sv) => ({
        icao24: sv.icao24,
        callsign: sv.callsign,
        country: sv.originCountry,
        lat: sv.latitude,
        lng: sv.longitude,
        alt: sv.geoAltitude ?? sv.baroAltitude ?? 0,
        speed: sv.velocity,
        heading: sv.trueTrack,
        verticalRate: sv.verticalRate,
        source: sv.source ?? this.activeSource,
        registration: sv.registration,
        type: sv.type,
      }));
  }

  private historicalMode = false;

  renderHistorical(data: unknown[]): void {
    if (!this.points || !this.labels) return;
    this.historicalMode = true;
    this.clearSelection();
    this.points.removeAll();
    this.labels.removeAll();

    const aircraftColor = Color.fromCssColorString('#00ff88').withAlpha(0.6);
    const labelColor = Color.fromCssColorString('#00ff88').withAlpha(0.5);

    for (const raw of data) {
      const d = raw as Record<string, unknown>;
      const lat = d.lat as number;
      const lng = d.lng as number;
      const alt = (d.alt as number) || 10000;
      const callsign = (d.callsign as string) || '';

      this.points.add({
        position: Cartesian3.fromDegrees(lng, lat, alt),
        pixelSize: 3,
        color: aircraftColor,
        outlineColor: Color.fromCssColorString('#00ff88').withAlpha(0.2),
        outlineWidth: 1,
        scaleByDistance: new NearFarScalar(5e5, 2.0, 5e7, 0.5),
      });

      if (callsign) {
        this.labels.add({
          position: Cartesian3.fromDegrees(lng, lat, alt + 500),
          text: callsign,
          font: '10px monospace',
          fillColor: labelColor,
          outlineColor: Color.BLACK,
          outlineWidth: 1,
          pixelOffset: { x: 8, y: -4 } as unknown as import('cesium').Cartesian2,
          scaleByDistance: new NearFarScalar(1e5, 1.0, 2e6, 0.0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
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
    const threshold = Math.max(50000, camHeight * 0.15);

    if (nearestIdx >= 0 && minDist < threshold) {
      this.selectAircraft(nearestIdx);
    }
  }

  private selectAircraft(pointIndex: number): void {
    if (!this.points || !this.trackLines) return;
    this.clearSelection();
    this.selectedIndex = pointIndex;

    const sv = this.getStateVectorForPoint(pointIndex);
    if (!sv || sv.longitude == null || sv.latitude == null) return;

    const alt = sv.geoAltitude ?? sv.baroAltitude ?? 10000;

    const pt = this.points.get(pointIndex);
    if (pt) {
      pt.pixelSize = 8;
      pt.color = Color.WHITE;
      pt.outlineColor = Color.fromCssColorString('#00ff88');
      pt.outlineWidth = 3;
    }

    if (sv.trueTrack != null && sv.velocity != null) {
      const headingRad = CesiumMath.toRadians(sv.trueTrack);
      const distKm = (sv.velocity / 1000) * 300;
      const dLat = (distKm / 111) * Math.cos(headingRad);
      const dLng = (distKm / (111 * Math.cos(CesiumMath.toRadians(sv.latitude!)))) * Math.sin(headingRad);

      this.trackLines.add({
        positions: [
          Cartesian3.fromDegrees(sv.longitude!, sv.latitude!, alt),
          Cartesian3.fromDegrees(sv.longitude! + dLng, sv.latitude! + dLat, alt),
        ],
        width: 2,
        material: Material.fromType('Color', { color: Color.fromCssColorString('#00ff88').withAlpha(0.5) }),
      });
    }

    this.fetchAndDrawTrack(sv, alt);

    const speedKnots = sv.velocity != null ? (sv.velocity * 1.944).toFixed(0) : '\u2014';
    const speedKmh = sv.velocity != null ? ((sv.velocity * 3.6).toFixed(0)) : '\u2014';
    const altFt = Math.round(alt * 3.281);
    const vRate = sv.verticalRate != null ? `${sv.verticalRate > 0 ? '+' : ''}${(sv.verticalRate * 196.85).toFixed(0)} ft/min` : '\u2014';

    showEntityInfo({
      title: sv.callsign || sv.icao24,
      subtitle: sv.callsign ? sv.icao24.toUpperCase() : (sv.type || undefined),
      icon: '\u2708',
      color: '#00ff88',
      fields: [
        { label: 'SOURCE', value: (sv.source ?? this.activeSource).toUpperCase(), accent: true },
        { label: 'COUNTRY', value: sv.originCountry, accent: true },
        { label: 'ICAO24', value: sv.icao24.toUpperCase() },
        ...(sv.type ? [{ label: 'TYPE', value: sv.type }] : []),
        ...(sv.registration ? [{ label: 'REG', value: sv.registration }] : []),
        { label: 'ALTITUDE', value: `${altFt.toLocaleString()} ft (FL${Math.round(altFt / 100)})` },
        { label: 'SPEED', value: `${speedKnots} kts / ${speedKmh} km/h` },
        { label: 'HEADING', value: sv.trueTrack != null ? `${sv.trueTrack.toFixed(1)}\u00b0` : '\u2014' },
        { label: 'VERT RATE', value: vRate },
        { label: 'POSITION', value: `${sv.latitude!.toFixed(4)}, ${sv.longitude!.toFixed(4)}` },
      ],
    });
  }

  private async fetchAndDrawTrack(sv: StateVector, alt: number): Promise<void> {
    if (!this.trackLines || !sv.icao24) return;

    try {
      const headers: Record<string, string> = {};
      const token = await getOAuth2Token();
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const time = Math.floor(Date.now() / 1000);
      const response = await fetch(`${OPENSKY_TRACK_URL}?icao24=${sv.icao24}&time=${time}`, { headers });
      if (!response.ok) return;

      const data = await response.json() as { path?: (number | null)[][] };
      if (!data.path || data.path.length < 2) return;

      const positions: Cartesian3[] = [];
      for (const wp of data.path) {
        const lat = wp[1] as number | null;
        const lng = wp[2] as number | null;
        const wpAlt = wp[3] as number | null;
        if (lat == null || lng == null) continue;
        positions.push(Cartesian3.fromDegrees(lng, lat, wpAlt ?? alt));
      }

      if (positions.length >= 2) {
        this.trackLines.add({
          positions,
          width: 1.5,
          material: Material.fromType('Color', { color: Color.fromCssColorString('#00ff88').withAlpha(0.35) }),
        });
      }
    } catch {
      // Track API may not be available — silent fail
    }
  }

  private getStateVectorForPoint(pointIndex: number): StateVector | null {
    let pIdx = 0;
    for (const sv of this.stateVectors) {
      if (sv.onGround) continue;
      if (sv.longitude == null || sv.latitude == null) continue;
      if (pIdx === pointIndex) return sv;
      pIdx++;
    }
    return null;
  }

  private clearSelection(): void {
    if (this.trackLines) this.trackLines.removeAll();

    if (this.points && this.selectedIndex >= 0 && this.selectedIndex < this.points.length) {
      const pt = this.points.get(this.selectedIndex);
      pt.pixelSize = 3;
      pt.color = Color.fromCssColorString('#00ff88');
      pt.outlineColor = Color.fromCssColorString('#00ff88').withAlpha(0.4);
      pt.outlineWidth = 1;
    }

    this.selectedIndex = -1;
  }
}
