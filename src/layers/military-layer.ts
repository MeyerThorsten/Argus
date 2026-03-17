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
import { persistLocalSnapshot } from '../utils/local-snapshots';

const ADSB_LOL_MIL_URL = '/proxy/adsb-mil';
const OPENSKY_API_URL = 'https://opensky-network.org/api/states/all';
const OPENSKY_TOKEN_URL = 'https://opensky-network.org/api/oauth/token';
const MILITARY_CALLSIGN_PREFIXES = [
  'RCH', 'REACH', 'MC', 'CNV', 'CMB', 'SAM', 'PAT', 'NATO', 'DUKE', 'QID',
  'RRR', 'SHF', 'BOXER', 'LAGR', 'ASY', 'IAM', 'HAF', 'FAF', 'GAF', 'BAF',
  'VM', 'NVY', 'HERKY', 'KING',
];

type MilitarySource = 'adsblol' | 'adsbexchange' | 'opensky';

interface MilitarySnapshotRecord {
  icao: string;
  callsign: string;
  type: string;
  lat: number;
  lng: number;
  altitude: number;
  speed: number;
  heading: number;
  country: string;
  squawk?: string;
  registration?: string;
  source: MilitarySource;
}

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
  source?: MilitarySource;
}

interface OpenSkyStateVector {
  icao24: string;
  callsign: string;
  originCountry: string;
  longitude: number | null;
  latitude: number | null;
  baroAltitude: number | null;
  velocity: number | null;
  trueTrack: number | null;
  geoAltitude: number | null;
  category: number | null;
}

let cachedToken: string | null = null;
let tokenExpiry = 0;
const MILITARY_SOURCES: MilitarySource[] = ['adsblol', 'adsbexchange', 'opensky'];

function parseADSBResponse(data: { ac?: unknown[] }, source: MilitarySource = 'adsblol'): MilitaryAircraft[] {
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
      source,
    });
  }
  return results;
}

function parseOpenSkyResponse(data: { states: unknown[] | null }): OpenSkyStateVector[] {
  if (!data.states) return [];

  const results: OpenSkyStateVector[] = [];
  for (const state of data.states) {
    const sv = state as (string | number | boolean | null)[];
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
      velocity: sv[9] as number | null,
      trueTrack: sv[10] as number | null,
      geoAltitude: sv[13] as number | null,
      category: typeof sv[17] === 'number' ? (sv[17] as number) : null,
    });
  }
  return results;
}

function isLikelyMilitary(state: OpenSkyStateVector): boolean {
  const callsign = state.callsign.replace(/\s+/g, '').toUpperCase();
  if (!callsign) return false;
  if (MILITARY_CALLSIGN_PREFIXES.some((prefix) => callsign.startsWith(prefix))) return true;
  if ((state.category === 7 || state.category === 8) && callsign.length <= 7) return true;
  return false;
}

function normalizeOpenSkyMilitary(state: OpenSkyStateVector): MilitaryAircraft | null {
  if (state.latitude == null || state.longitude == null) return null;
  const altitudeMeters = state.geoAltitude ?? state.baroAltitude ?? 0;
  return {
    icao: state.icao24,
    callsign: state.callsign,
    type: state.category === 8 ? 'ROTORCRAFT' : state.category === 7 ? 'HIGH-PERF' : 'UNKNOWN',
    lat: state.latitude,
    lng: state.longitude,
    altitude: Math.round(altitudeMeters * 3.28084),
    speed: Math.round((state.velocity ?? 0) * 1.94384),
    heading: state.trueTrack ?? 0,
    country: state.originCountry,
    source: 'opensky',
  };
}

function mergeMilitaryAircraft(base: MilitaryAircraft, incoming: MilitaryAircraft): MilitaryAircraft {
  return {
    ...base,
    callsign: base.callsign || incoming.callsign,
    type: base.type !== 'UNKNOWN' ? base.type : incoming.type,
    lat: Number.isFinite(base.lat) ? base.lat : incoming.lat,
    lng: Number.isFinite(base.lng) ? base.lng : incoming.lng,
    altitude: base.altitude || incoming.altitude,
    speed: base.speed || incoming.speed,
    heading: base.heading || incoming.heading,
    country: base.country || incoming.country,
    squawk: base.squawk ?? incoming.squawk,
    dbFlags: base.dbFlags ?? incoming.dbFlags,
    registration: base.registration ?? incoming.registration,
    source: base.source ?? incoming.source,
  };
}

function toSnapshotRecords(aircraft: MilitaryAircraft[]): MilitarySnapshotRecord[] {
  return aircraft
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
      source: ac.source ?? 'adsblol',
    }));
}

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

// ── Military Layer ──

export default class MilitaryLayer implements DataLayer {
  readonly id = 'military';
  readonly name = 'MILITARY AIR';

  private viewer: Viewer | null = null;
  private points: PointPrimitiveCollection | null = null;
  private labels: LabelCollection | null = null;
  private trackLines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private entityCount = 0;
  private aircraft: MilitaryAircraft[] = [];
  private sourceAircraft: Record<MilitarySource, MilitaryAircraft[]> = {
    adsblol: [],
    adsbexchange: [],
    opensky: [],
  };
  private selectedIndex = -1;
  private sourceHealth: Record<MilitarySource, { backoffUntil: number; failures: number }> = {
    adsblol: { backoffUntil: 0, failures: 0 },
    adsbexchange: { backoffUntil: 0, failures: 0 },
    opensky: { backoffUntil: 0, failures: 0 },
  };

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

    const now = Date.now();
    const pendingSources = MILITARY_SOURCES.filter((source) => now >= this.sourceHealth[source].backoffUntil);

    if (pendingSources.length > 0) {
      const results = await Promise.allSettled(
        pendingSources.map(async (source) => ({
          source,
          aircraft: await this.fetchSourceAircraft(source),
        })),
      );

      for (const result of results) {
        if (result.status === 'fulfilled') {
          const { source, aircraft } = result.value;
          this.sourceHealth[source] = { backoffUntil: 0, failures: 0 };
          this.sourceAircraft[source] = aircraft;
          persistLocalSnapshot('military', source, toSnapshotRecords(aircraft), 15_000);
          continue;
        }

        const err = result.reason;
        const source = (typeof err === 'object' && err && 'source' in err
          ? (err as { source: MilitarySource }).source
          : 'adsblol') as MilitarySource;
        const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
        const failures = this.sourceHealth[source].failures + 1;
        const backoffSec = status === 429 ? Math.min(300, 30 * Math.pow(2, failures - 1)) : 0;

        this.sourceHealth[source] = {
          failures,
          backoffUntil: backoffSec > 0 ? Date.now() + backoffSec * 1000 : 0,
        };

        if (status === 429) {
          console.warn(`[MILITARY] ${source} rate limited — backing off ${backoffSec}s`);
        } else {
          console.warn(`[MILITARY] ${source} fetch error:`, err);
        }
      }
    }

    const merged = this.mergeSourceAircraft();
    // Keep showing last known data when all sources fail
    if (merged.length > 0) {
      this.aircraft = merged;
    } else if (this.aircraft.length > 0) {
      return; // keep existing data on screen
    } else {
      // Fresh launch with no live data — try loading latest historical snapshot
      await this.loadLatestSnapshot();
      if (this.aircraft.length === 0) return;
    }

    persistLocalSnapshot('military', 'merged', toSnapshotRecords(this.aircraft), 15_000);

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
    console.log(`%c[MILITARY] Updated merged feed: ${this.entityCount} military aircraft`, 'color: #ff6600;');
  }

  private async fetchSourceAircraft(source: MilitarySource): Promise<MilitaryAircraft[]> {
    if (source === 'adsblol') {
      const response = await fetch(ADSB_LOL_MIL_URL);
      if (response.status === 429) throw { status: 429, source };
      if (!response.ok) throw { source, message: `adsb.lol fetch failed: ${response.status}` };
      const data = await response.json() as { ac?: unknown[] };
      return parseADSBResponse(data, 'adsblol');
    }

    if (source === 'adsbexchange') {
      const bounds = this.viewer ? getViewBounds(this.viewer) : null;
      const query = bounds ? `&bbox=${boundsToBbox(bounds).join(',')}` : '';
      const response = await fetch(`${LOCAL_API_BASE}/military/live?source=adsbexchange${query}&limit=400`);
      if (response.status === 429) throw { status: 429, source };
      if (!response.ok) throw { source, message: `ADS-B Exchange fetch failed: ${response.status}` };
      const data = await response.json() as { aircraft?: MilitaryAircraft[] };
      return data.aircraft ?? [];
    }

    return this.fetchOpenSkyMilitary();
  }

  private async fetchOpenSkyMilitary(): Promise<MilitaryAircraft[]> {
    const headers: Record<string, string> = {};
    const token = await getOAuth2Token();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url = new URL(OPENSKY_API_URL);
    const bounds = this.viewer ? getViewBounds(this.viewer) : null;
    if (bounds) {
      url.searchParams.set('lamin', `${bounds.south}`);
      url.searchParams.set('lomin', `${bounds.west}`);
      url.searchParams.set('lamax', `${bounds.north}`);
      url.searchParams.set('lomax', `${bounds.east}`);
    }
    url.searchParams.set('extended', '1');

    const response = await fetch(url.toString(), { headers });
    if (response.status === 429) throw { status: 429, source: 'opensky' };
    if (!response.ok) throw { source: 'opensky', message: `OpenSky fetch failed: ${response.status}` };

    const data = await response.json() as { states: unknown[] | null };
    return parseOpenSkyResponse(data)
      .filter(isLikelyMilitary)
      .map((state) => normalizeOpenSkyMilitary(state))
      .filter((state): state is MilitaryAircraft => state !== null);
  }

  private mergeSourceAircraft(): MilitaryAircraft[] {
    const merged = new Map<string, MilitaryAircraft>();
    const fallback: MilitaryAircraft[] = [];

    for (const source of MILITARY_SOURCES) {
      for (const aircraft of this.sourceAircraft[source]) {
        const normalized: MilitaryAircraft = { ...aircraft, source };
        const key = normalized.icao.trim().toLowerCase() || normalized.callsign.trim().toUpperCase();
        if (!key) {
          fallback.push(normalized);
          continue;
        }

        const existing = merged.get(key);
        if (!existing) {
          merged.set(key, normalized);
          continue;
        }

        merged.set(key, mergeMilitaryAircraft(existing, normalized));
      }
    }

    return [...merged.values(), ...fallback];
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
    return MILITARY_SOURCES;
  }

  getActiveSources(): string[] {
    return MILITARY_SOURCES;
  }

  getSnapshotData(): unknown[] {
    return toSnapshotRecords(this.aircraft);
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
        { label: 'SOURCE', value: (ac.source ?? 'merged').toUpperCase(), accent: true },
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

  private async loadLatestSnapshot(): Promise<void> {
    try {
      const { getSnapshotAt } = await import('../utils/historical-db');
      const snapshot = await getSnapshotAt('military', Date.now());
      if (!snapshot || !Array.isArray(snapshot.data) || snapshot.data.length === 0) return;

      const aircraft: MilitaryAircraft[] = [];
      for (const raw of snapshot.data) {
        const d = raw as Record<string, unknown>;
        if (d.lat == null || d.lng == null) continue;
        aircraft.push({
          icao: (d.icao as string) || '',
          callsign: (d.callsign as string) || '',
          type: (d.type as string) || 'UNKNOWN',
          lat: d.lat as number,
          lng: d.lng as number,
          altitude: (d.altitude as number) || 0,
          speed: (d.speed as number) || 0,
          heading: (d.heading as number) || 0,
          country: (d.country as string) || '',
          squawk: (d.squawk as string) || undefined,
          registration: (d.registration as string) || undefined,
          source: (d.source as MilitarySource) || 'adsblol',
        });
      }

      this.aircraft = aircraft;
      const age = Math.round((Date.now() - snapshot.timestamp) / 60000);
      console.log(`%c[MILITARY] Loaded ${aircraft.length} aircraft from last snapshot (${age}min ago)`, 'color: #ff6600;');
    } catch {
      // Historical DB not available
    }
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
