// ── Data Capture Service ──
// Continuously fetches satellite, aircraft, and military data
// and stores snapshots to SQLite — runs independently of the browser

import { storeSnapshot, type StoreName } from './db.js';

// ── API URLs ──
const TLE_API_BASE = 'https://tle.ivanstanojevic.me/api/tle';
const OPENSKY_API_URL = 'https://opensky-network.org/api/states/all';
const ADSB_LOL_MIL_URL = 'https://api.adsb.lol/v2/mil';

// ── Capture intervals (ms) ──
const INTERVALS: Record<StoreName, number> = {
  satellites: 5 * 60 * 1000,    // 5 min (TLEs change slowly)
  aircraft: 30 * 1000,          // 30s (OpenSky rate limit friendly)
  military: 30 * 1000,          // 30s
  traffic: 60 * 1000,           // 60s (browser-driven local snapshots)
  cctv: 5 * 60 * 1000,          // 5 min (browser-driven local snapshots)
};

// ── Backoff tracking ──
const backoff: Record<StoreName, { until: number; failures: number }> = {
  satellites: { until: 0, failures: 0 },
  aircraft: { until: 0, failures: 0 },
  military: { until: 0, failures: 0 },
  traffic: { until: 0, failures: 0 },
  cctv: { until: 0, failures: 0 },
};

function applyBackoff(store: StoreName): void {
  backoff[store].failures++;
  const sec = Math.min(600, 30 * Math.pow(2, backoff[store].failures - 1));
  backoff[store].until = Date.now() + sec * 1000;
  log(store, `backing off ${sec}s (failure #${backoff[store].failures})`, 'warn');
}

function clearBackoff(store: StoreName): void {
  backoff[store].failures = 0;
  backoff[store].until = 0;
}

function isBackedOff(store: StoreName): boolean {
  return Date.now() < backoff[store].until;
}

function log(store: string, msg: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const ts = new Date().toISOString().slice(11, 19);
  const prefix = `[${ts}] [${store.toUpperCase()}]`;
  if (level === 'warn') console.warn(`${prefix} ${msg}`);
  else if (level === 'error') console.error(`${prefix} ${msg}`);
  else console.log(`${prefix} ${msg}`);
}

// ── Satellite Capture ──

async function captureSatellites(): Promise<void> {
  if (isBackedOff('satellites')) return;

  const allRecords: unknown[] = [];

  try {
    for (let page = 1; page <= 10; page++) {
      const url = `${TLE_API_BASE}?page_size=200&page=${page}&sort=popularity&sort_dir=desc`;
      const response = await fetch(url);

      if (response.status === 429 || response.status === 508) {
        applyBackoff('satellites');
        break;
      }

      if (!response.ok) break;

      const data = await response.json() as {
        member?: Array<{ name: string; line1: string; line2: string; satelliteId: number }>;
        totalItems?: number;
      };

      if (!data.member?.length) break;

      for (const m of data.member) {
        // Parse basic orbital params from TLE line 2
        const line2 = m.line2;
        const inclination = parseFloat(line2.substring(8, 16).trim());
        const eccentricity = parseFloat('0.' + line2.substring(26, 33).trim());
        const meanMotion = parseFloat(line2.substring(52, 63).trim());
        const noradId = m.satelliteId;

        allRecords.push({
          noradId,
          name: m.name,
          line1: m.line1,
          line2: m.line2,
          inclination,
          eccentricity,
          meanMotion,
        });
      }

      if (data.totalItems && allRecords.length >= data.totalItems) break;

      // Polite delay between pages
      if (page < 10) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  } catch (err) {
    applyBackoff('satellites');
    log('satellites', `fetch error: ${err}`, 'error');
    return;
  }

  if (allRecords.length > 0) {
    clearBackoff('satellites');
    storeSnapshot('satellites', allRecords);
    log('satellites', `captured ${allRecords.length} satellites`);
  }
}

// ── Aircraft Capture ──

async function captureAircraft(): Promise<void> {
  if (isBackedOff('aircraft')) return;

  try {
    const headers: Record<string, string> = {};

    // OpenSky OAuth2 (optional)
    const clientId = process.env.OPENSKY_CLIENT_ID || process.env.VITE_OPENSKY_CLIENT_ID;
    const clientSecret = process.env.OPENSKY_CLIENT_SECRET || process.env.VITE_OPENSKY_CLIENT_SECRET;
    if (clientId && clientSecret) {
      const token = await getOpenSkyToken(clientId, clientSecret);
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(OPENSKY_API_URL, { headers });

    if (response.status === 429) {
      applyBackoff('aircraft');
      return;
    }

    if (!response.ok) {
      applyBackoff('aircraft');
      log('aircraft', `HTTP ${response.status}`, 'warn');
      return;
    }

    const data = await response.json() as { states: unknown[] | null };
    if (!data.states) return;

    const records: unknown[] = [];
    for (const s of data.states) {
      const sv = s as (string | number | boolean | null)[];
      if (!sv || sv.length < 17) continue;

      const lat = sv[6] as number | null;
      const lng = sv[5] as number | null;
      if (lat == null || lng == null) continue;
      if (sv[8] as boolean) continue; // skip ground

      records.push({
        icao24: (sv[0] as string) || '',
        callsign: ((sv[1] as string) || '').trim(),
        country: (sv[2] as string) || '',
        lat,
        lng,
        alt: (sv[13] as number) ?? (sv[7] as number) ?? 0,
        speed: sv[9] as number | null,
        heading: sv[10] as number | null,
        verticalRate: sv[11] as number | null,
      });
    }

    if (records.length > 0) {
      clearBackoff('aircraft');
      storeSnapshot('aircraft', records);
      log('aircraft', `captured ${records.length} aircraft`);
    }
  } catch (err) {
    applyBackoff('aircraft');
    log('aircraft', `fetch error: ${err}`, 'error');
  }
}

// ── Military Capture ──

async function captureMilitary(): Promise<void> {
  if (isBackedOff('military')) return;

  try {
    const response = await fetch(ADSB_LOL_MIL_URL);

    if (response.status === 429) {
      applyBackoff('military');
      return;
    }

    if (!response.ok) {
      // Try RapidAPI fallback
      const apiKey = process.env.ADSB_API_KEY || process.env.VITE_ADSB_API_KEY;
      if (apiKey) {
        await captureMilitaryRapidAPI(apiKey);
      } else {
        applyBackoff('military');
        log('military', `HTTP ${response.status}`, 'warn');
      }
      return;
    }

    const data = await response.json() as { ac?: unknown[] };
    if (!data.ac || !Array.isArray(data.ac)) return;

    const records: unknown[] = [];
    for (const ac of data.ac) {
      const a = ac as Record<string, unknown>;
      const lat = a.lat as number | undefined;
      const lon = a.lon as number | undefined;
      if (lat == null || lon == null) continue;

      let altitude = 0;
      const altBaro = a.alt_baro ?? a.alt;
      if (typeof altBaro === 'number') altitude = altBaro;
      else if (typeof altBaro === 'string' && altBaro !== 'ground') altitude = parseInt(altBaro, 10) || 0;
      if (altitude <= 0) continue;

      records.push({
        icao: (a.hex as string) || '',
        callsign: ((a.flight as string) || '').trim(),
        type: (a.t as string) || (a.desc as string) || 'UNKNOWN',
        lat,
        lng: lon,
        altitude,
        speed: (a.gs as number) || 0,
        heading: (a.track as number) || 0,
        country: (a.country as string) || '',
        squawk: (a.squawk as string) || undefined,
        registration: (a.r as string) || undefined,
      });
    }

    if (records.length > 0) {
      clearBackoff('military');
      storeSnapshot('military', records);
      log('military', `captured ${records.length} military aircraft`);
    }
  } catch (err) {
    applyBackoff('military');
    log('military', `fetch error: ${err}`, 'error');
  }
}

async function captureMilitaryRapidAPI(apiKey: string): Promise<void> {
  try {
    const response = await fetch('https://adsbexchange-com1.p.rapidapi.com/v2/mil/', {
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': 'adsbexchange-com1.p.rapidapi.com',
      },
    });
    if (!response.ok) return;

    const data = await response.json() as { ac?: unknown[] };
    if (!data.ac?.length) return;

    // Same parsing as adsb.lol — same format
    const records: unknown[] = [];
    for (const ac of data.ac) {
      const a = ac as Record<string, unknown>;
      const lat = a.lat as number | undefined;
      const lon = a.lon as number | undefined;
      if (lat == null || lon == null) continue;

      records.push({
        icao: (a.hex as string) || '',
        callsign: ((a.flight as string) || '').trim(),
        type: (a.t as string) || 'UNKNOWN',
        lat,
        lng: lon,
        altitude: (a.alt_baro as number) || 0,
        speed: (a.gs as number) || 0,
        heading: (a.track as number) || 0,
        country: (a.country as string) || '',
      });
    }

    if (records.length > 0) {
      clearBackoff('military');
      storeSnapshot('military', records);
      log('military', `captured ${records.length} military aircraft (RapidAPI)`);
    }
  } catch {
    // Silent fail for fallback
  }
}

// ── OpenSky OAuth2 ──

let openSkyToken: string | null = null;
let openSkyTokenExpiry = 0;

async function getOpenSkyToken(clientId: string, clientSecret: string): Promise<string | null> {
  if (openSkyToken && Date.now() < openSkyTokenExpiry - 30000) {
    return openSkyToken;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    const response = await fetch('https://opensky-network.org/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) return null;

    const data = await response.json() as { access_token: string; expires_in: number };
    openSkyToken = data.access_token;
    openSkyTokenExpiry = Date.now() + data.expires_in * 1000;
    return openSkyToken;
  } catch {
    return null;
  }
}

// ── Capture Loop ──

const timers: ReturnType<typeof setInterval>[] = [];

export function startCapture(): void {
  log('capture', '=== ARGUS Data Capture Service Started ===');
  log('capture', `Intervals: satellites=${INTERVALS.satellites / 1000}s, aircraft=${INTERVALS.aircraft / 1000}s, military=${INTERVALS.military / 1000}s`);

  // Initial captures (staggered to avoid simultaneous requests)
  setTimeout(() => void captureSatellites(), 1000);
  setTimeout(() => void captureAircraft(), 3000);
  setTimeout(() => void captureMilitary(), 5000);

  // Periodic captures
  timers.push(setInterval(() => void captureSatellites(), INTERVALS.satellites));
  timers.push(setInterval(() => void captureAircraft(), INTERVALS.aircraft));
  timers.push(setInterval(() => void captureMilitary(), INTERVALS.military));
}

export function stopCapture(): void {
  for (const t of timers) clearInterval(t);
  timers.length = 0;
  log('capture', '=== Capture stopped ===');
}
