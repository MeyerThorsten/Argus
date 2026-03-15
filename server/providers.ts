export interface BoundingBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface AircraftFeedRecord {
  icao24: string;
  callsign: string;
  originCountry: string;
  longitude: number | null;
  latitude: number | null;
  baroAltitude: number | null;
  geoAltitude: number | null;
  onGround: boolean;
  velocity: number | null;
  trueTrack: number | null;
  verticalRate: number | null;
  registration?: string;
  type?: string;
  category?: number | null;
  dbFlags?: number;
  source: 'opensky' | 'adsbexchange' | 'aviationedge';
}

export interface MilitaryFeedRecord {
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
  dbFlags?: number;
  registration?: string;
  source: 'adsblol' | 'adsbexchange' | 'opensky';
}

export interface CameraFeedRecord {
  id: string;
  name: string;
  lat: number;
  lng: number;
  feedUrl?: string;
  videoUrl?: string;
  source: string;
  roadway?: string;
  direction?: string;
  location?: string;
}

export interface TrafficFlowRecord {
  id: string;
  lat: number;
  lng: number;
  currentSpeed: number;
  freeFlowSpeed: number;
  currentTravelTime: number | null;
  freeFlowTravelTime: number | null;
  confidence: number | null;
  roadClosure: boolean;
  coordinates: Array<{ lat: number; lng: number }>;
}

class ProviderError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const cache = new Map<string, { expiresAt: number; data: unknown }>();

function getEnv(keys: string[], label: string): string {
  for (const key of keys) {
    const value = process.env[key];
    if (value) return value;
  }
  throw new ProviderError(503, `${label} credentials are not configured.`);
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function metersFromFeet(value: number | null): number | null {
  return value == null ? null : value * 0.3048;
}

function metersPerSecondFromKnots(value: number | null): number | null {
  return value == null ? null : value * 0.514444;
}

function nauticalMilesFromKilometers(value: number): number {
  return value / 1.852;
}

function isInBounds(lat: number, lng: number, bounds: BoundingBox | null): boolean {
  if (!bounds) return true;
  return lng >= bounds.west && lng <= bounds.east && lat >= bounds.south && lat <= bounds.north;
}

function getBboxCenter(bounds: BoundingBox): { lat: number; lng: number } {
  return {
    lat: (bounds.south + bounds.north) / 2,
    lng: (bounds.west + bounds.east) / 2,
  };
}

function getBboxRadiusKm(bounds: BoundingBox): number {
  const center = getBboxCenter(bounds);
  const latKm = ((bounds.north - bounds.south) * 111) / 2;
  const lngKm = ((bounds.east - bounds.west) * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)) * 111) / 2;
  return Math.max(10, Math.min(450, Math.sqrt(latKm * latKm + lngKm * lngKm)));
}

function buildCacheKey(prefix: string, parts: Array<string | number | null | undefined>): string {
  return `${prefix}:${parts.map((part) => String(part ?? '')).join(':')}`;
}

async function withCache<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as T;
  }

  const data = await loader();
  cache.set(key, { expiresAt: Date.now() + ttlMs, data });
  return data;
}

export function parseBoundingBox(raw: string | null | undefined): BoundingBox | null {
  if (!raw) return null;
  const parts = raw.split(',').map((part) => Number.parseFloat(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new ProviderError(400, 'bbox query must be west,south,east,north');
  }
  const [west, south, east, north] = parts;
  return { west, south, east, north };
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const message = response.status === 429
      ? `Provider rate-limited the request (${response.status}).`
      : `Provider request failed (${response.status}).`;
    throw new ProviderError(response.status, message);
  }
  return response.json();
}

function normalizeAdsbRecord(raw: Record<string, unknown>): AircraftFeedRecord | null {
  const latitude = parseNumber(raw.lat);
  const longitude = parseNumber(raw.lon);
  if (latitude == null || longitude == null) return null;

  const rawBaro = raw.alt_baro ?? raw.altitude ?? raw.alt;
  const rawGeom = raw.alt_geom ?? raw.altitudeGeom;
  const baroFeet = typeof rawBaro === 'string' && rawBaro === 'ground' ? 0 : parseNumber(rawBaro);
  const geomFeet = parseNumber(rawGeom);
  const onGround = baroFeet === 0 || rawBaro === 'ground';

  return {
    icao24: String(raw.hex ?? raw.icao ?? '').toLowerCase(),
    callsign: String(raw.flight ?? raw.callsign ?? '').trim(),
    originCountry: String(raw.country ?? raw.ownOp ?? ''),
    longitude,
    latitude,
    baroAltitude: metersFromFeet(baroFeet),
    geoAltitude: metersFromFeet(geomFeet),
    onGround,
    velocity: metersPerSecondFromKnots(parseNumber(raw.gs ?? raw.speed)),
    trueTrack: parseNumber(raw.track ?? raw.true_heading ?? raw.nav_heading),
    verticalRate: parseNumber(raw.baro_rate ?? raw.geom_rate),
    registration: String(raw.r ?? raw.registration ?? '').trim() || undefined,
    type: String(raw.t ?? raw.type ?? raw.desc ?? '').trim() || undefined,
    category: parseNumber(raw.category),
    dbFlags: parseNumber(raw.dbFlags) ?? undefined,
    source: 'adsbexchange',
  };
}

function normalizeMilitaryAdsbRecord(raw: Record<string, unknown>, source: 'adsblol' | 'adsbexchange'): MilitaryFeedRecord | null {
  const lat = parseNumber(raw.lat);
  const lng = parseNumber(raw.lon);
  if (lat == null || lng == null) return null;

  const rawAltitude = raw.alt_baro ?? raw.altitude ?? raw.alt;
  let altitude = 0;
  if (typeof rawAltitude === 'number') altitude = rawAltitude;
  if (typeof rawAltitude === 'string' && rawAltitude !== 'ground') altitude = Number.parseInt(rawAltitude, 10) || 0;

  return {
    icao: String(raw.hex ?? raw.icao ?? '').toLowerCase(),
    callsign: String(raw.flight ?? raw.callsign ?? '').trim(),
    type: String(raw.t ?? raw.type ?? raw.desc ?? 'UNKNOWN').trim() || 'UNKNOWN',
    lat,
    lng,
    altitude,
    speed: parseNumber(raw.gs ?? raw.speed) ?? 0,
    heading: parseNumber(raw.track ?? raw.true_heading ?? raw.nav_heading) ?? 0,
    country: String(raw.country ?? raw.ownOp ?? ''),
    squawk: String(raw.squawk ?? '').trim() || undefined,
    dbFlags: parseNumber(raw.dbFlags) ?? undefined,
    registration: String(raw.r ?? raw.registration ?? '').trim() || undefined,
    source,
  };
}

export async function fetchAircraftFeed(
  source: 'adsbexchange' | 'aviationedge',
  bounds: BoundingBox | null,
  limit: number,
): Promise<AircraftFeedRecord[]> {
  if (source === 'adsbexchange') {
    return fetchAdsbExchangeAircraft(bounds, limit);
  }
  return fetchAviationEdgeAircraft(bounds, limit);
}

export async function fetchMilitaryFeed(
  source: 'adsbexchange',
  bounds: BoundingBox | null,
  limit: number,
): Promise<MilitaryFeedRecord[]> {
  if (source !== 'adsbexchange') {
    throw new ProviderError(400, `Unsupported military source "${source}"`);
  }

  const cacheKey = buildCacheKey('military-adsbx', [
    bounds?.west?.toFixed(2),
    bounds?.south?.toFixed(2),
    bounds?.east?.toFixed(2),
    bounds?.north?.toFixed(2),
    limit,
  ]);

  return withCache(cacheKey, 20_000, async () => {
    const payload = await fetchAdsbExchangePayload('/v2/mil/');
    const rows = Array.isArray((payload as { ac?: unknown[] }).ac) ? (payload as { ac?: unknown[] }).ac ?? [] : [];
    return rows
      .map((row) => normalizeMilitaryAdsbRecord((row ?? {}) as Record<string, unknown>, 'adsbexchange'))
      .filter((row): row is MilitaryFeedRecord => row !== null)
      .filter((row) => isInBounds(row.lat, row.lng, bounds))
      .slice(0, limit);
  });
}

export async function fetchTomTomTraffic(
  lat: number,
  lng: number,
  radiusKm: number,
  sampleCount: number,
): Promise<TrafficFlowRecord[]> {
  const apiKey = getEnv(['TOMTOM_API_KEY', 'VITE_TOMTOM_API_KEY'], 'TomTom');
  const cacheKey = buildCacheKey('traffic-tomtom', [
    lat.toFixed(3),
    lng.toFixed(3),
    radiusKm.toFixed(1),
    sampleCount,
  ]);

  return withCache(cacheKey, 60_000, async () => {
    const points = buildTrafficSamplePoints(lat, lng, radiusKm, sampleCount);
    const segments = await Promise.all(points.map(async (point) => {
      const url = new URL('https://api.tomtom.com/traffic/services/4/flowSegmentData/relative0/10/json');
      url.searchParams.set('point', `${point.lat},${point.lng}`);
      url.searchParams.set('unit', 'KMPH');
      url.searchParams.set('key', apiKey);
      const payload = await fetchJson(url.toString()) as { flowSegmentData?: Record<string, unknown> };
      return normalizeTomTomSegment(point.lat, point.lng, payload.flowSegmentData ?? {});
    }));

    const deduped = new Map<string, TrafficFlowRecord>();
    for (const segment of segments) {
      if (!segment) continue;
      deduped.set(segment.id, segment);
    }

    return Array.from(deduped.values());
  });
}

export async function fetch511NyCameras(bounds: BoundingBox | null, limit: number): Promise<CameraFeedRecord[]> {
  const apiKey = getEnv(['NY511_API_KEY', 'VITE_511NY_API_KEY'], '511NY');

  const rows = await withCache('cctv-511ny-all', 300_000, async () => {
    const url = new URL('https://511ny.org/api/v2/get/cameras');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('format', 'json');
    const payload = await fetchJson(url.toString());
    const data = Array.isArray(payload)
      ? payload
      : Array.isArray((payload as { cameras?: unknown[] }).cameras)
        ? (payload as { cameras?: unknown[] }).cameras ?? []
        : [];

    return data
      .map((row) => normalize511NyCamera((row ?? {}) as Record<string, unknown>))
      .filter((row): row is CameraFeedRecord => row !== null);
  });

  return rows
    .filter((row) => isInBounds(row.lat, row.lng, bounds))
    .slice(0, limit);
}

async function fetchAdsbExchangeAircraft(bounds: BoundingBox | null, limit: number): Promise<AircraftFeedRecord[]> {
  const center = bounds ? getBboxCenter(bounds) : { lat: 39.5, lng: -98.35 };
  const radiusNm = Math.round(nauticalMilesFromKilometers(bounds ? getBboxRadiusKm(bounds) : 400));

  const cacheKey = buildCacheKey('aircraft-adsbx', [
    center.lat.toFixed(2),
    center.lng.toFixed(2),
    radiusNm,
    limit,
  ]);

  return withCache(cacheKey, 20_000, async () => {
    const payload = await fetchAdsbExchangePayload(`/v2/lat/${center.lat}/lon/${center.lng}/dist/${Math.max(25, Math.min(250, radiusNm))}/`);
    const rows = Array.isArray((payload as { ac?: unknown[] }).ac) ? (payload as { ac?: unknown[] }).ac ?? [] : [];
    return rows
      .map((row) => normalizeAdsbRecord((row ?? {}) as Record<string, unknown>))
      .filter((row): row is AircraftFeedRecord => row !== null)
      .filter((row) => row.latitude != null && row.longitude != null && isInBounds(row.latitude, row.longitude, bounds))
      .slice(0, limit);
  });
}

async function fetchAviationEdgeAircraft(bounds: BoundingBox | null, limit: number): Promise<AircraftFeedRecord[]> {
  const apiKey = getEnv(['AVIATION_EDGE_API_KEY', 'VITE_AVIATION_EDGE_API_KEY'], 'Aviation Edge');
  const center = bounds ? getBboxCenter(bounds) : { lat: 39.5, lng: -98.35 };
  const radiusKm = Math.round(bounds ? getBboxRadiusKm(bounds) : 400);

  const cacheKey = buildCacheKey('aircraft-aviationedge', [
    center.lat.toFixed(2),
    center.lng.toFixed(2),
    radiusKm,
    limit,
  ]);

  return withCache(cacheKey, 45_000, async () => {
    const url = new URL('https://aviation-edge.com/v2/public/flights');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('lat', `${center.lat}`);
    url.searchParams.set('lng', `${center.lng}`);
    url.searchParams.set('distance', `${Math.max(50, Math.min(600, radiusKm))}`);
    url.searchParams.set('limit', `${Math.max(200, limit)}`);

    const payload = await fetchJson(url.toString());
    const rows = Array.isArray(payload) ? payload : [];

    return rows
      .map((row) => normalizeAviationEdgeRecord((row ?? {}) as Record<string, unknown>))
      .filter((row): row is AircraftFeedRecord => row !== null)
      .filter((row) => row.latitude != null && row.longitude != null && isInBounds(row.latitude, row.longitude, bounds))
      .slice(0, limit);
  });
}

async function fetchAdsbExchangePayload(path: string): Promise<unknown> {
  const directKey = process.env.ADSBX_API_KEY || process.env.VITE_ADSBX_API_KEY;
  if (directKey) {
    return fetchJson(`https://api.adsbexchange.com${path}`, {
      headers: {
        'api-auth': directKey,
      },
    });
  }

  const rapidApiKey = process.env.ADSB_API_KEY || process.env.VITE_ADSB_API_KEY;
  if (rapidApiKey) {
    return fetchJson(`https://adsbexchange-com1.p.rapidapi.com${path}`, {
      headers: {
        'X-RapidAPI-Key': rapidApiKey,
        'X-RapidAPI-Host': 'adsbexchange-com1.p.rapidapi.com',
      },
    });
  }

  throw new ProviderError(503, 'ADS-B Exchange credentials are not configured.');
}

function normalizeAviationEdgeRecord(raw: Record<string, unknown>): AircraftFeedRecord | null {
  const geography = (raw.geography ?? {}) as Record<string, unknown>;
  const speed = (raw.speed ?? {}) as Record<string, unknown>;
  const aircraft = (raw.aircraft ?? {}) as Record<string, unknown>;
  const flight = (raw.flight ?? {}) as Record<string, unknown>;
  const airline = (raw.airline ?? {}) as Record<string, unknown>;

  const latitude = parseNumber(geography.latitude);
  const longitude = parseNumber(geography.longitude);
  if (latitude == null || longitude == null) return null;

  const callsign = String(flight.icaoNumber ?? flight.iataNumber ?? flight.number ?? '').trim();
  const originCountry = String(airline.name ?? airline.icaoCode ?? airline.iataCode ?? '').trim();

  return {
    icao24: String(aircraft.icao24 ?? '').toLowerCase(),
    callsign,
    originCountry,
    longitude,
    latitude,
    baroAltitude: parseNumber(geography.altitude),
    geoAltitude: parseNumber(geography.altitude),
    onGround: speed.isGround === true || parseNumber(speed.isGround) === 1,
    velocity: (() => {
      const horizontal = parseNumber(speed.horizontal);
      return horizontal == null ? null : horizontal / 3.6;
    })(),
    trueTrack: parseNumber(geography.direction),
    verticalRate: parseNumber(speed.vspeed),
    registration: String(aircraft.regNumber ?? '').trim() || undefined,
    type: String(aircraft.icaoCode ?? aircraft.iataCode ?? '').trim() || undefined,
    source: 'aviationedge',
  };
}

function normalize511NyCamera(raw: Record<string, unknown>): CameraFeedRecord | null {
  const lat = parseNumber(raw.Latitude ?? raw.latitude);
  const lng = parseNumber(raw.Longitude ?? raw.longitude);
  if (lat == null || lng == null) return null;

  const views = Array.isArray(raw.Views) ? raw.Views : [];
  const enabledView = views.find((view) => {
    const status = String((view as Record<string, unknown>).Status ?? '').toLowerCase();
    return !status || status === 'enabled';
  }) as Record<string, unknown> | undefined;

  return {
    id: String(raw.Id ?? raw.SourceId ?? ''),
    name: String(raw.Location ?? raw.Roadway ?? raw.Source ?? '511 CAMERA').trim(),
    lat,
    lng,
    feedUrl: String(enabledView?.Url ?? '').trim() || undefined,
    videoUrl: String(enabledView?.VideoUrl ?? '').trim() || undefined,
    source: '511ny',
    roadway: String(raw.Roadway ?? '').trim() || undefined,
    direction: String(raw.Direction ?? '').trim() || undefined,
    location: String(raw.Location ?? '').trim() || undefined,
  };
}

function normalizeTomTomSegment(
  lat: number,
  lng: number,
  raw: Record<string, unknown>,
): TrafficFlowRecord | null {
  const coordinatesRoot = (raw.coordinates ?? {}) as { coordinate?: Array<{ latitude?: number; longitude?: number }> };
  const coordinates = Array.isArray(coordinatesRoot.coordinate)
    ? coordinatesRoot.coordinate
        .map((point) => {
          const pointLat = parseNumber(point.latitude);
          const pointLng = parseNumber(point.longitude);
          return pointLat == null || pointLng == null ? null : { lat: pointLat, lng: pointLng };
        })
        .filter((point): point is { lat: number; lng: number } => point !== null)
    : [];

  const anchor = coordinates[0] ?? { lat, lng };
  const tail = coordinates[coordinates.length - 1] ?? anchor;
  const id = `${anchor.lat.toFixed(4)},${anchor.lng.toFixed(4)}:${tail.lat.toFixed(4)},${tail.lng.toFixed(4)}`;

  return {
    id,
    lat: anchor.lat,
    lng: anchor.lng,
    currentSpeed: parseNumber(raw.currentSpeed) ?? 0,
    freeFlowSpeed: parseNumber(raw.freeFlowSpeed) ?? 0,
    currentTravelTime: parseNumber(raw.currentTravelTime),
    freeFlowTravelTime: parseNumber(raw.freeFlowTravelTime),
    confidence: parseNumber(raw.confidence),
    roadClosure: Boolean(raw.roadClosure),
    coordinates,
  };
}

function buildTrafficSamplePoints(
  centerLat: number,
  centerLng: number,
  radiusKm: number,
  sampleCount: number,
): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [{ lat: centerLat, lng: centerLng }];
  const halfStep = Math.max(2, radiusKm / 2.2);
  const offsets = [-halfStep, 0, halfStep];

  for (const northKm of offsets) {
    for (const eastKm of offsets) {
      if (northKm === 0 && eastKm === 0) continue;
      points.push(offsetLatLng(centerLat, centerLng, northKm, eastKm));
      if (points.length >= sampleCount) return points;
    }
  }

  return points;
}

function offsetLatLng(
  lat: number,
  lng: number,
  northKm: number,
  eastKm: number,
): { lat: number; lng: number } {
  return {
    lat: lat + northKm / 111,
    lng: lng + eastKm / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180))),
  };
}

export function getProviderErrorStatus(error: unknown): number {
  return error instanceof ProviderError ? error.status : 500;
}

export function getProviderErrorMessage(error: unknown): string {
  if (error instanceof ProviderError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Unexpected provider error.';
}
