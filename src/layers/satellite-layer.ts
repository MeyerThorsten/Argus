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
import { showEntityInfo, hideEntityInfo } from '../ui/entity-info-panel';
import { persistLocalSnapshot } from '../utils/local-snapshots';

// ── TLE Parsing & Propagation ──

interface TLERecord {
  name: string;
  noradId: number;
  line1: string;
  line2: string;
  intlDesignator: string;
  inclination: number;      // degrees
  raan: number;             // degrees (Right Ascension of Ascending Node)
  eccentricity: number;
  argPerigee: number;       // degrees
  meanAnomaly: number;      // degrees
  meanMotion: number;       // revs/day
  epochYear: number;
  epochDay: number;
  bstar: number;            // drag term
  revNumber: number;
  classification: string;   // U = unclassified
}

interface SatPosition {
  lat: number;
  lng: number;
  alt: number; // km
}

// TLE API — fetch a few pages sequentially (free API, be polite)
const TLE_API_BASE = 'https://tle.ivanstanojevic.me/api/tle';
const TLE_API_PAGE_SIZE = 200;    // larger pages = fewer requests
const TLE_API_MAX_PAGES = 10;     // 200 × 10 = up to 2000 satellites
const EARTH_RADIUS = 6371; // km
const GM = 398600.4418; // km^3/s^2

function parseTLEs(raw: string): TLERecord[] {
  const lines = raw.trim().split('\n').map((l) => l.trim());
  const records: TLERecord[] = [];

  for (let i = 0; i + 2 < lines.length; i += 3) {
    const name = lines[i];
    const line1 = lines[i + 1];
    const line2 = lines[i + 2];

    if (!line1.startsWith('1') || !line2.startsWith('2')) continue;

    try {
      const noradId = parseInt(line1.substring(2, 7).trim(), 10);
      const classification = line1.substring(7, 8).trim() || 'U';
      const intlDesignator = line1.substring(9, 17).trim();
      const epochYearShort = parseInt(line1.substring(18, 20).trim(), 10);
      const epochYear = epochYearShort >= 57 ? 1900 + epochYearShort : 2000 + epochYearShort;
      const epochDay = parseFloat(line1.substring(20, 32).trim());

      // BSTAR drag term
      let bstarStr = line1.substring(53, 61).trim();
      let bstar = 0;
      if (bstarStr) {
        // Format: ±DDDDD±E -> ±0.DDDDD * 10^±E
        const mantissa = parseFloat(bstarStr.substring(0, bstarStr.length - 2));
        const exponent = parseInt(bstarStr.substring(bstarStr.length - 2), 10);
        bstar = mantissa * Math.pow(10, exponent - 5);
      }

      const revNumber = parseInt(line2.substring(63, 68).trim(), 10) || 0;
      const inclination = parseFloat(line2.substring(8, 16).trim());
      const raan = parseFloat(line2.substring(17, 25).trim());
      const eccentricity = parseFloat('0.' + line2.substring(26, 33).trim());
      const argPerigee = parseFloat(line2.substring(34, 42).trim());
      const meanAnomaly = parseFloat(line2.substring(43, 51).trim());
      const meanMotion = parseFloat(line2.substring(52, 63).trim());

      records.push({
        name,
        noradId,
        line1,
        line2,
        intlDesignator,
        inclination,
        raan,
        eccentricity,
        argPerigee,
        meanAnomaly,
        meanMotion,
        epochYear,
        epochDay,
        bstar,
        revNumber,
        classification,
      });
    } catch {
      // Skip malformed TLEs
    }
  }

  return records;
}

/**
 * Simplified Keplerian propagation.
 */
function propagate(tle: TLERecord, date: Date): SatPosition {
  const DEG2RAD = Math.PI / 180;

  const epochDate = new Date(Date.UTC(tle.epochYear, 0, 1));
  epochDate.setTime(epochDate.getTime() + (tle.epochDay - 1) * 86400000);
  const dtMin = (date.getTime() - epochDate.getTime()) / 60000;

  const n = (tle.meanMotion * 2 * Math.PI) / 1440;
  const nRadSec = (tle.meanMotion * 2 * Math.PI) / 86400;
  const a = Math.pow(GM / (nRadSec * nRadSec), 1 / 3);

  const M = ((tle.meanAnomaly * DEG2RAD + n * dtMin) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);

  let E = M;
  for (let i = 0; i < 10; i++) {
    E = E - (E - tle.eccentricity * Math.sin(E) - M) / (1 - tle.eccentricity * Math.cos(E));
  }

  const sinV = (Math.sqrt(1 - tle.eccentricity * tle.eccentricity) * Math.sin(E)) / (1 - tle.eccentricity * Math.cos(E));
  const cosV = (Math.cos(E) - tle.eccentricity) / (1 - tle.eccentricity * Math.cos(E));
  const v = Math.atan2(sinV, cosV);

  const r = a * (1 - tle.eccentricity * Math.cos(E));
  const u = v + tle.argPerigee * DEG2RAD;

  const incRad = tle.inclination * DEG2RAD;
  const raanRad = tle.raan * DEG2RAD;
  const gmst = getGMST(date);
  const adjustedRaan = raanRad - gmst;

  const x = r * (Math.cos(adjustedRaan) * Math.cos(u) - Math.sin(adjustedRaan) * Math.sin(u) * Math.cos(incRad));
  const y = r * (Math.sin(adjustedRaan) * Math.cos(u) + Math.cos(adjustedRaan) * Math.sin(u) * Math.cos(incRad));
  const z = r * Math.sin(u) * Math.sin(incRad);

  const lng = CesiumMath.toDegrees(Math.atan2(y, x));
  const lat = CesiumMath.toDegrees(Math.asin(z / r));
  const alt = r - EARTH_RADIUS;

  return { lat, lng, alt: Math.max(alt, 100) };
}

function getGMST(date: Date): number {
  const JD = date.getTime() / 86400000 + 2440587.5;
  const T = (JD - 2451545.0) / 36525.0;
  let gmst = 280.46061837 + 360.98564736629 * (JD - 2451545.0) + 0.000387933 * T * T;
  gmst = ((gmst % 360) + 360) % 360;
  return gmst * (Math.PI / 180);
}

function computeOrbitPositions(tle: TLERecord, date: Date, numPoints: number = 120): Cartesian3[] {
  const periodMin = 1440 / tle.meanMotion;
  const positions: Cartesian3[] = [];

  for (let i = 0; i <= numPoints; i++) {
    const t = new Date(date.getTime() + (i / numPoints) * periodMin * 60000);
    const pos = propagate(tle, t);
    positions.push(Cartesian3.fromDegrees(pos.lng, pos.lat, pos.alt * 1000));
  }

  return positions;
}

function classifyOrbit(tle: TLERecord, altKm: number): string {
  if (altKm > 34000 && altKm < 37000 && tle.inclination < 5) return 'GEO';
  if (altKm > 34000 && altKm < 37000) return 'GEO (inclined)';
  if (altKm > 19000 && altKm < 24000) return 'MEO';
  if (altKm < 2000) return 'LEO';
  if (tle.eccentricity > 0.25) return 'HEO';
  return 'OTHER';
}

function getOrbitalPeriod(meanMotion: number): string {
  const periodMin = 1440 / meanMotion;
  if (periodMin < 120) return `${periodMin.toFixed(1)} min`;
  return `${(periodMin / 60).toFixed(2)} hrs`;
}

function getSemiMajorAxis(meanMotion: number): number {
  const nRadSec = (meanMotion * 2 * Math.PI) / 86400;
  return Math.pow(GM / (nRadSec * nRadSec), 1 / 3);
}

function getPerigeeApogee(a: number, e: number): { perigee: number; apogee: number } {
  return {
    perigee: a * (1 - e) - EARTH_RADIUS,
    apogee: a * (1 + e) - EARTH_RADIUS,
  };
}

function getVelocity(a: number, altKm: number): number {
  const r = EARTH_RADIUS + altKm;
  return Math.sqrt(GM * (2 / r - 1 / a)); // km/s
}

function getLaunchYear(intlDesignator: string): string {
  if (!intlDesignator || intlDesignator.length < 2) return '\u2014';
  const yr = parseInt(intlDesignator.substring(0, 2), 10);
  return String(yr >= 57 ? 1900 + yr : 2000 + yr);
}

// ── Satellite Layer ──

export default class SatelliteLayer implements DataLayer {
  readonly id = 'satellites';
  readonly name = 'Satellites (TLE API)';

  private viewer: Viewer | null = null;
  private points: PointPrimitiveCollection | null = null;
  private labels: LabelCollection | null = null;
  private orbitLines: PolylineCollection | null = null;
  private handler: ScreenSpaceEventHandler | null = null;
  private enabled = false;
  private tleRecords: TLERecord[] = [];
  private entityCount = 0;
  private selectedSatIndex = -1;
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

    this.orbitLines = new PolylineCollection();
    this.orbitLines.show = false;
    viewer.scene.primitives.add(this.orbitLines);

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
    if (this.orbitLines) this.orbitLines.show = true;
  }

  disable(): void {
    this.enabled = false;
    if (this.points) this.points.show = false;
    if (this.labels) this.labels.show = false;
    if (this.orbitLines) this.orbitLines.show = false;
    this.clearSelection();
  }

  async update(): Promise<void> {
    if (!this.viewer || !this.points) return;

    // Exponential backoff
    if (Date.now() < this.backoffUntil) {
      // Still re-render existing data at current time (unless in historical mode)
      if (this.tleRecords.length > 0 && !this.historicalMode) this.renderPoints();
      return;
    }

    // Fetch live data from TLE API (sequential, polite)
    const allRecords: TLERecord[] = [];
    try {
      for (let page = 1; page <= TLE_API_MAX_PAGES; page++) {
        const url = `${TLE_API_BASE}?page_size=${TLE_API_PAGE_SIZE}&page=${page}&sort=popularity&sort_dir=desc`;
        const response = await fetch(url);

        if (response.status === 429 || response.status === 508) {
          this.consecutiveFailures++;
          const backoffSec = Math.min(300, 60 * Math.pow(2, this.consecutiveFailures - 1));
          this.backoffUntil = Date.now() + backoffSec * 1000;
          console.warn(`[SATELLITE] Rate limited (${response.status}) — backing off ${backoffSec}s`);
          break;
        }

        if (!response.ok) break;

        const data = await response.json() as {
          member?: Array<{ name: string; line1: string; line2: string; satelliteId: number }>;
          totalItems?: number;
        };

        if (!data.member?.length) break;

        const tleText = data.member.map((m) => `${m.name}\n${m.line1}\n${m.line2}`).join('\n');
        allRecords.push(...parseTLEs(tleText));

        // Stop if we've fetched all available
        if (data.totalItems && allRecords.length >= data.totalItems) break;

        // Delay between pages to avoid rate limiting
        if (page < TLE_API_MAX_PAGES) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    } catch {
      this.consecutiveFailures++;
    }

    if (allRecords.length > 0) {
      this.consecutiveFailures = 0;
      // Deduplicate by NORAD ID
      const seen = new Set<number>();
      this.tleRecords = allRecords.filter((r) => {
        if (seen.has(r.noradId)) return false;
        seen.add(r.noradId);
        return true;
      });
      console.log(`%c[SATELLITE] Live data loaded: ${this.tleRecords.length} satellites`, 'color: #00ffff;');
      const snapshots = this.getSnapshotData();
      persistLocalSnapshot('satellites', 'tle-api', snapshots, 55_000);
      persistLocalSnapshot('satellites', 'merged', snapshots, 55_000);
    } else if (this.tleRecords.length === 0) {
      console.warn('[SATELLITE] No data from TLE API');
      return;
    }

    // Don't overwrite historical view — data is still fetched for storage
    if (!this.historicalMode) {
      this.renderPoints();
    }
  }

  private renderPoints(): void {
    if (!this.points) return;

    this.points.removeAll();
    if (this.labels) this.labels.removeAll();
    if (this.orbitLines) this.orbitLines.removeAll();
    this.selectedSatIndex = -1;

    const now = new Date();
    const satColor = Color.fromCssColorString('#00ffff');
    const satColorTranslucent = Color.fromCssColorString('#00ffff').withAlpha(0.7);

    for (const tle of this.tleRecords) {
      const pos = propagate(tle, now);

      if (isNaN(pos.lat) || isNaN(pos.lng) || isNaN(pos.alt)) continue;

      this.points.add({
        position: Cartesian3.fromDegrees(pos.lng, pos.lat, pos.alt * 1000),
        pixelSize: 4,
        color: satColor,
        outlineColor: satColorTranslucent,
        outlineWidth: 1,
        scaleByDistance: new NearFarScalar(1e6, 1.5, 1e8, 0.5),
      });
    }

    this.entityCount = this.points.length;
  }

  destroy(): void {
    if (this.handler) { this.handler.destroy(); this.handler = null; }
    if (this.viewer && this.points) this.viewer.scene.primitives.remove(this.points);
    if (this.viewer && this.labels) this.viewer.scene.primitives.remove(this.labels);
    if (this.viewer && this.orbitLines) this.viewer.scene.primitives.remove(this.orbitLines);
    this.points = null;
    this.labels = null;
    this.orbitLines = null;
    this.viewer = null;
  }

  isEnabled(): boolean { return this.enabled; }
  getEntityCount(): number { return this.entityCount; }

  getSnapshotData(): unknown[] {
    const now = new Date();
    return this.tleRecords.map((tle) => {
      const pos = propagate(tle, now);
      return {
        noradId: tle.noradId,
        name: tle.name,
        lat: pos.lat,
        lng: pos.lng,
        alt: pos.alt,
        inclination: tle.inclination,
        eccentricity: tle.eccentricity,
        meanMotion: tle.meanMotion,
      };
    });
  }

  private historicalMode = false;

  renderHistorical(data: unknown[]): void {
    if (!this.points) return;
    this.historicalMode = true;
    this.clearSelection();
    this.points.removeAll();
    if (this.labels) this.labels.removeAll();
    if (this.orbitLines) this.orbitLines.removeAll();

    const satColor = Color.fromCssColorString('#00ffff').withAlpha(0.6);
    const satOutline = Color.fromCssColorString('#00ffff').withAlpha(0.3);

    for (const raw of data) {
      const d = raw as Record<string, unknown>;
      const lat = d.lat as number;
      const lng = d.lng as number;
      const alt = ((d.alt as number) || 400) * 1000; // km to meters

      if (isNaN(lat) || isNaN(lng) || isNaN(alt)) continue;

      this.points.add({
        position: Cartesian3.fromDegrees(lng, lat, alt),
        pixelSize: 4,
        color: satColor,
        outlineColor: satOutline,
        outlineWidth: 1,
        scaleByDistance: new NearFarScalar(1e6, 1.5, 1e8, 0.5),
      });
    }

    this.entityCount = this.points.length;
  }

  resumeLive(): void {
    this.historicalMode = false;
  }

  // ── Click Handling ──

  private handleClick(screenPos: { x: number; y: number }): void {
    if (!this.viewer || !this.points) return;

    const screenCartesian = new Cartesian2(screenPos.x, screenPos.y);
    const cartesian = this.viewer.scene.pickPosition(screenCartesian);
    if (!cartesian) {
      // Clicked empty space — clear
      this.clearSelection();
      return;
    }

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

    // Satellites are far away — generous threshold
    const camHeight = this.viewer.camera.positionCartographic.height;
    const threshold = Math.max(200000, camHeight * 0.2);

    if (nearestIdx >= 0 && minDist < threshold) {
      this.selectSatellite(nearestIdx);
    } else {
      this.clearSelection();
    }
  }

  private selectSatellite(index: number): void {
    if (!this.labels || !this.orbitLines || !this.points) return;
    if (index >= this.tleRecords.length) return;

    this.clearSelection();
    this.selectedSatIndex = index;

    const tle = this.tleRecords[index];
    const now = new Date();
    const pos = propagate(tle, now);

    // Highlight point
    if (index < this.points.length) {
      const pt = this.points.get(index);
      pt.pixelSize = 10;
      pt.color = Color.WHITE;
      pt.outlineColor = Color.fromCssColorString('#00ffff');
      pt.outlineWidth = 3;
    }

    // Add name label on globe
    this.labels.add({
      position: Cartesian3.fromDegrees(pos.lng, pos.lat, pos.alt * 1000 + 50000),
      text: tle.name,
      font: '12px monospace',
      fillColor: Color.fromCssColorString('#00ffff'),
      outlineColor: Color.BLACK,
      outlineWidth: 2,
      pixelOffset: { x: 12, y: -12 } as unknown as import('cesium').Cartesian2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });

    // Draw full orbital path
    const orbitPositions = computeOrbitPositions(tle, now);
    this.orbitLines.add({
      positions: orbitPositions,
      width: 1.5,
      material: Material.fromType('Color', { color: Color.fromCssColorString('#00ffff').withAlpha(0.4) }),
    });

    // Compute orbital intel
    const a = getSemiMajorAxis(tle.meanMotion);
    const { perigee, apogee } = getPerigeeApogee(a, tle.eccentricity);
    const velocity = getVelocity(a, pos.alt);
    const orbitType = classifyOrbit(tle, pos.alt);
    const period = getOrbitalPeriod(tle.meanMotion);
    const launchYear = getLaunchYear(tle.intlDesignator);

    // Show detailed intel panel
    showEntityInfo({
      title: tle.name.trim(),
      subtitle: `NORAD ${tle.noradId} \u2014 ${orbitType}`,
      icon: '\uD83D\uDEF0',
      color: '#00ffff',
      fields: [
        { label: 'ORBIT TYPE', value: orbitType, accent: true },
        { label: 'NORAD ID', value: String(tle.noradId) },
        { label: 'INTL DESIGNATOR', value: tle.intlDesignator || '\u2014' },
        { label: 'LAUNCH YEAR', value: launchYear },
        { label: 'CLASSIFICATION', value: tle.classification === 'U' ? 'UNCLASSIFIED' : tle.classification },
        { label: 'ALTITUDE', value: `${Math.round(pos.alt).toLocaleString()} km` },
        { label: 'VELOCITY', value: `${velocity.toFixed(2)} km/s (${(velocity * 3600).toFixed(0)} km/h)` },
        { label: 'INCLINATION', value: `${tle.inclination.toFixed(4)}\u00b0` },
        { label: 'ECCENTRICITY', value: tle.eccentricity.toFixed(7) },
        { label: 'PERIGEE', value: `${Math.round(perigee).toLocaleString()} km` },
        { label: 'APOGEE', value: `${Math.round(apogee).toLocaleString()} km` },
        { label: 'PERIOD', value: period },
        { label: 'MEAN MOTION', value: `${tle.meanMotion.toFixed(8)} rev/day` },
        { label: 'RAAN', value: `${tle.raan.toFixed(4)}\u00b0` },
        { label: 'ARG PERIGEE', value: `${tle.argPerigee.toFixed(4)}\u00b0` },
        { label: 'REVOLUTIONS', value: tle.revNumber > 0 ? tle.revNumber.toLocaleString() : '\u2014' },
        { label: 'BSTAR DRAG', value: tle.bstar.toExponential(4) },
        { label: 'SUB-SAT POINT', value: `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}` },
      ],
    });

    console.log(`%c[SATELLITE] Selected: ${tle.name} (NORAD ${tle.noradId})`, 'color: #00ffff;');
  }

  private clearSelection(): void {
    if (this.labels) this.labels.removeAll();
    if (this.orbitLines) this.orbitLines.removeAll();

    if (this.points && this.selectedSatIndex >= 0 && this.selectedSatIndex < this.points.length) {
      const pt = this.points.get(this.selectedSatIndex);
      pt.pixelSize = 4;
      pt.color = Color.fromCssColorString('#00ffff');
      pt.outlineColor = Color.fromCssColorString('#00ffff').withAlpha(0.7);
      pt.outlineWidth = 1;
    }

    this.selectedSatIndex = -1;
    hideEntityInfo();
  }
}
