import * as Cesium from 'cesium';
import type { DataLayer } from '../types';
import { LOCAL_API_BASE } from '../config/api';
import { getTrafficConditions } from '../utils/google-maps-api';
import { getViewBounds, getViewRadiusKm, getViewerCenterLatLng } from '../utils/view-bounds';
import { persistLocalSnapshot } from '../utils/local-snapshots';

type TrafficSource = 'osm' | 'google-routes' | 'tomtom';

interface RoadSegment {
  coords: [number, number][];
  type: 'primary' | 'secondary';
}

interface Particle {
  segmentIndex: number;
  progress: number;
  speed: number;
  pointIndex: number;
}

interface TomTomSegment {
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

interface GoogleRouteProbe {
  lat: number;
  lng: number;
  route: NonNullable<Awaited<ReturnType<typeof getTrafficConditions>>>;
}

const TRAFFIC_SOURCES: TrafficSource[] = ['osm', 'google-routes', 'tomtom'];

const PRIMARY_ROAD_TYPES = ['motorway', 'trunk', 'primary', 'secondary'];
const SECONDARY_ROAD_TYPES = ['tertiary', 'residential', 'unclassified'];
const MAX_PRIMARY_PARTICLES = 5000;
const MAX_SECONDARY_PARTICLES = 3000;
const MAX_ALT_KM = 80;
const DEBOUNCE_MS = 3000;
const MIN_MOVE_DEG = 0.02;
const PROBE_REFRESH_MS = 60_000;

const PARTICLE_COLOR_PRIMARY = Cesium.Color.fromCssColorString('#00ffaa').withAlpha(0.8);
const PARTICLE_COLOR_SECONDARY = Cesium.Color.fromCssColorString('#00ff66').withAlpha(0.5);

export default class TrafficLayer implements DataLayer {
  id = 'traffic';
  name = 'CITY TRAFFIC';

  private viewer: Cesium.Viewer | null = null;
  private enabled = false;
  private points: Cesium.PointPrimitiveCollection | null = null;
  private overlayPoints: Cesium.PointPrimitiveCollection | null = null;
  private lines: Cesium.PolylineCollection | null = null;
  private roads: RoadSegment[] = [];
  private particles: Particle[] = [];
  private animFrameId: number | null = null;
  private cityLat = 0;
  private cityLng = 0;
  private loadingPhase: 'idle' | 'primary' | 'secondary' | 'done' = 'idle';
  private cameraChangeRemover: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private renderedCount = 0;
  private lastProbeRefreshAt = 0;

  async init(viewer: Cesium.Viewer): Promise<void> {
    this.viewer = viewer;
    this.points = new Cesium.PointPrimitiveCollection();
    this.overlayPoints = new Cesium.PointPrimitiveCollection();
    this.lines = new Cesium.PolylineCollection();
    viewer.scene.primitives.add(this.points);
    viewer.scene.primitives.add(this.overlayPoints);
    viewer.scene.primitives.add(this.lines);
    this.points.show = false;
    this.overlayPoints.show = false;
    this.lines.show = false;
  }

  enable(): void {
    this.enabled = true;
    if (this.points) this.points.show = true;
    if (this.overlayPoints) this.overlayPoints.show = true;
    if (this.lines) this.lines.show = true;
    this.startListening();
    this.startAnimation();
    this.onCameraChanged();
  }

  disable(): void {
    this.enabled = false;
    if (this.points) this.points.show = false;
    if (this.overlayPoints) this.overlayPoints.show = false;
    if (this.lines) this.lines.show = false;
    this.stopAnimation();
    this.stopListening();
  }

  async update(): Promise<void> {
    if (!this.enabled) return;
    if (Date.now() - this.lastProbeRefreshAt < PROBE_REFRESH_MS) return;

    const center = this.viewer ? getViewerCenterLatLng(this.viewer) : null;
    if (!center) return;
    this.reloadForCity(center.lat, center.lng);
  }

  destroy(): void {
    this.stopAnimation();
    this.stopListening();
    if (this.points && this.viewer) {
      this.viewer.scene.primitives.remove(this.points);
    }
    if (this.overlayPoints && this.viewer) {
      this.viewer.scene.primitives.remove(this.overlayPoints);
    }
    if (this.lines && this.viewer) {
      this.viewer.scene.primitives.remove(this.lines);
    }
    this.points = null;
    this.overlayPoints = null;
    this.lines = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.particles.length + this.renderedCount;
  }

  getAvailableSources(): string[] {
    return TRAFFIC_SOURCES;
  }

  getActiveSources(): string[] {
    return TRAFFIC_SOURCES;
  }

  private reloadForCity(lat: number, lng: number): void {
    this.cityLat = lat;
    this.cityLng = lng;
    this.loadingPhase = 'idle';
    this.lastProbeRefreshAt = Date.now();
    this.clearRenderedData();

    if (!this.enabled) return;
    this.startAnimation();
    void this.loadRoadsSequentially();
    void this.loadProviderOverlays(lat, lng);
  }

  private clearRenderedData(): void {
    this.roads = [];
    this.particles = [];
    this.renderedCount = 0;
    if (this.points) this.points.removeAll();
    if (this.overlayPoints) this.overlayPoints.removeAll();
    if (this.lines) this.lines.removeAll();
  }

  private startListening(): void {
    if (!this.viewer || this.cameraChangeRemover) return;

    const handler = (): void => {
      if (!this.enabled) return;
      if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.onCameraChanged(), DEBOUNCE_MS);
    };

    this.viewer.camera.changed.addEventListener(handler);
    this.cameraChangeRemover = () => {
      this.viewer?.camera.changed.removeEventListener(handler);
    };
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

  private onCameraChanged(): void {
    if (!this.viewer || !this.enabled) return;

    const altMeters = this.viewer.camera.positionCartographic.height;
    if (altMeters > MAX_ALT_KM * 1000) {
      if (this.points) this.points.show = false;
      if (this.overlayPoints) this.overlayPoints.show = false;
      if (this.lines) this.lines.show = false;
      return;
    }

    if (this.points) this.points.show = true;
    if (this.overlayPoints) this.overlayPoints.show = true;
    if (this.lines) this.lines.show = true;

    const center = getViewerCenterLatLng(this.viewer);
    if (!center) return;

    const dist = Math.abs(center.lat - this.cityLat) + Math.abs(center.lng - this.cityLng);
    if (dist < MIN_MOVE_DEG && (this.loadingPhase !== 'idle' || this.lastProbeRefreshAt > 0)) return;

    console.log(`[TRAFFIC] Camera at ${center.lat.toFixed(3)}, ${center.lng.toFixed(3)} using merged sources`);
    this.reloadForCity(center.lat, center.lng);
  }

  private async loadProviderOverlays(lat: number, lng: number): Promise<void> {
    if (!this.overlayPoints || !this.lines) return;
    this.loadingPhase = 'primary';
    this.overlayPoints.removeAll();
    this.lines.removeAll();

    const [googleRoutes, tomTomSegments] = await Promise.all([
      this.fetchGoogleRoutes(lat, lng),
      this.fetchTomTomSegments(lat, lng),
    ]);

    if (!this.enabled) return;

    const googleCount = this.renderGoogleRoutes(lat, lng, googleRoutes);
    const tomTomCount = this.renderTomTomSegments(lat, lng, tomTomSegments);
    this.renderedCount = googleCount + tomTomCount;

    persistLocalSnapshot(
      'traffic',
      'google-routes',
      googleRoutes.map((result) => ({
        lat: result.lat,
        lng: result.lng,
        route: result.route,
      })),
      60_000,
    );
    persistLocalSnapshot('traffic', 'tomtom', tomTomSegments, 60_000);

    this.loadingPhase = 'done';
  }

  private async fetchGoogleRoutes(lat: number, lng: number): Promise<GoogleRouteProbe[]> {
    const probes = buildGoogleDestinations(lat, lng);
    const results = await Promise.all(probes.map(async (probe) => {
      const route = await getTrafficConditions(lat, lng, probe.lat, probe.lng);
      return route ? { ...probe, route } : null;
    }));

    return results.filter((result): result is GoogleRouteProbe => result !== null && result.route !== null);
  }

  private renderGoogleRoutes(lat: number, lng: number, results: GoogleRouteProbe[]): number {
    if (!this.overlayPoints || !this.lines) return 0;
    const origin = Cesium.Cartesian3.fromDegrees(lng, lat, 12);
    let count = 0;

    for (const result of results) {
      const color = trafficLevelToColor(result.route.trafficLevel);

      this.lines.add({
        positions: [origin, Cesium.Cartesian3.fromDegrees(result.lng, result.lat, 12)],
        width: 2.2,
        material: Cesium.Material.fromType('Color', { color: color.withAlpha(0.45) }),
      });

      this.overlayPoints.add({
        position: Cesium.Cartesian3.fromDegrees(result.lng, result.lat, 12),
        pixelSize: 6,
        color,
        outlineColor: Cesium.Color.BLACK.withAlpha(0.45),
        outlineWidth: 1,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      count++;
    }

    console.log(`[TRAFFIC] Google Routes probes: ${count}`);
    return count;
  }

  private async fetchTomTomSegments(lat: number, lng: number): Promise<TomTomSegment[]> {
    if (!this.viewer) return [];

    const bounds = getViewBounds(this.viewer);
    const radiusKm = bounds ? Math.max(4, Math.min(18, getViewRadiusKm(bounds))) : 8;

    const response = await fetch(
      `${LOCAL_API_BASE}/traffic/tomtom?lat=${lat}&lng=${lng}&radiusKm=${radiusKm}&samples=9`,
    );
    if (!response.ok) {
      console.warn(`[TRAFFIC] TomTom fetch failed: ${response.status}`);
      return [];
    }

    const data = await response.json() as { segments?: TomTomSegment[] };
    return data.segments ?? [];
  }

  private renderTomTomSegments(lat: number, lng: number, segments: TomTomSegment[]): number {
    if (!this.overlayPoints || !this.lines) return 0;

    for (const segment of segments) {
      const positions = (segment.coordinates.length >= 2 ? segment.coordinates : [{ lat, lng }, { lat: segment.lat, lng: segment.lng }])
        .map((point) => Cesium.Cartesian3.fromDegrees(point.lng, point.lat, 10));

      this.lines.add({
        positions,
        width: segment.roadClosure ? 4 : 2.5,
        material: Cesium.Material.fromType('Color', { color: tomTomSegmentColor(segment).withAlpha(0.58) }),
      });

      this.overlayPoints.add({
        position: Cesium.Cartesian3.fromDegrees(segment.lng, segment.lat, 10),
        pixelSize: segment.roadClosure ? 7 : 5,
        color: tomTomSegmentColor(segment),
        outlineColor: Cesium.Color.BLACK.withAlpha(0.4),
        outlineWidth: 1,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    console.log(`[TRAFFIC] TomTom segments: ${segments.length}`);
    return segments.length;
  }

  private async loadRoadsSequentially(): Promise<void> {
    if (this.loadingPhase !== 'idle') return;
    console.log('[TRAFFIC] Loading OSM primary roads...');
    this.loadingPhase = 'primary';

    const primaryRoads = await this.fetchRoads(PRIMARY_ROAD_TYPES, 0.05);
    if (!this.enabled) return;

    this.roads.push(...primaryRoads);
    this.spawnParticles(primaryRoads, MAX_PRIMARY_PARTICLES, 'primary');

    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (!this.enabled) return;

    console.log('[TRAFFIC] Loading OSM secondary roads...');
    this.loadingPhase = 'secondary';

    const secondaryRoads = await this.fetchRoads(SECONDARY_ROAD_TYPES, 0.02);
    if (!this.enabled) return;

    this.roads.push(...secondaryRoads);
    this.spawnParticles(secondaryRoads, MAX_SECONDARY_PARTICLES, 'secondary');
    persistLocalSnapshot(
      'traffic',
      'osm',
      this.roads.map((road) => ({
        type: road.type,
        coords: road.coords,
      })),
      60_000,
    );
    this.loadingPhase = 'done';
  }

  private async fetchRoads(types: string[], bboxPad: number): Promise<RoadSegment[]> {
    const bbox = `${this.cityLat - bboxPad * 5},${this.cityLng - bboxPad * 5},${this.cityLat + bboxPad * 5},${this.cityLng + bboxPad * 5}`;
    const highways = types.map((type) => `["highway"="${type}"]`).join('');
    const query = `[out:json][timeout:15];(way${highways}(${bbox}););out geom;`;

    try {
      const response = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });

      if (!response.ok) {
        console.warn(`[TRAFFIC] OSM fetch failed: ${response.status}`);
        return [];
      }

      const data = await response.json() as {
        elements?: Array<{
          type: string;
          tags?: { highway?: string };
          geometry?: Array<{ lon: number; lat: number }>;
        }>;
      };

      const segments: RoadSegment[] = [];
      for (const element of data.elements ?? []) {
        if (element.type !== 'way' || !element.geometry || element.geometry.length < 2) continue;
        const isPrimary = PRIMARY_ROAD_TYPES.includes(element.tags?.highway || '');
        segments.push({
          coords: element.geometry.map((point) => [point.lon, point.lat] as [number, number]),
          type: isPrimary ? 'primary' : 'secondary',
        });
      }

      return segments;
    } catch (err) {
      console.warn('[TRAFFIC] Failed to fetch OSM roads:', err);
      return [];
    }
  }

  private spawnParticles(roads: RoadSegment[], maxCount: number, type: 'primary' | 'secondary'): void {
    if (!this.points) return;

    const color = type === 'primary' ? PARTICLE_COLOR_PRIMARY : PARTICLE_COLOR_SECONDARY;
    const pixelSize = type === 'primary' ? 3 : 2;
    let spawned = 0;

    for (const road of roads) {
      if (spawned >= maxCount) break;
      const numParticles = Math.min(Math.ceil(road.coords.length / 3), Math.floor(maxCount / roads.length) + 1);

      for (let i = 0; i < numParticles && spawned < maxCount; i++) {
        const progress = Math.random();
        const segmentIndex = this.roads.indexOf(road);
        const position = this.interpolatePosition(road.coords, progress);

        this.points.add({
          position: Cesium.Cartesian3.fromDegrees(position[0], position[1], 5),
          pixelSize,
          color,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });

        this.particles.push({
          segmentIndex: segmentIndex >= 0 ? segmentIndex : this.roads.length - roads.length + roads.indexOf(road),
          progress,
          speed: 0.0005 + Math.random() * 0.001,
          pointIndex: this.points.length - 1,
        });

        spawned++;
      }
    }
  }

  private interpolatePosition(coords: [number, number][], t: number): [number, number] {
    const totalSegments = coords.length - 1;
    const segFloat = t * totalSegments;
    const segment = Math.min(Math.floor(segFloat), totalSegments - 1);
    const frac = segFloat - segment;
    const a = coords[segment];
    const b = coords[Math.min(segment + 1, coords.length - 1)];
    return [
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
    ];
  }

  private startAnimation(): void {
    if (this.animFrameId !== null) return;

    const animate = () => {
      if (!this.enabled || !this.points) return;

      for (const particle of this.particles) {
        particle.progress += particle.speed;
        if (particle.progress >= 1) particle.progress = 0;

        const road = this.roads[particle.segmentIndex];
        if (!road) continue;

        const position = this.interpolatePosition(road.coords, particle.progress);
        const point = this.points.get(particle.pointIndex);
        if (point) {
          point.position = Cesium.Cartesian3.fromDegrees(position[0], position[1], 5);
        }
      }

      this.animFrameId = requestAnimationFrame(animate);
    };

    this.animFrameId = requestAnimationFrame(animate);
  }

  private stopAnimation(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }
}

function buildGoogleDestinations(centerLat: number, centerLng: number): Array<{ lat: number; lng: number }> {
  const offsets: Array<[number, number]> = [
    [2.6, 0],
    [1.8, 1.8],
    [0, 2.6],
    [-1.8, 1.8],
    [-2.6, 0],
    [-1.8, -1.8],
    [0, -2.6],
    [1.8, -1.8],
  ];

  return offsets.map(([northKm, eastKm]) => ({
    lat: centerLat + northKm / 111,
    lng: centerLng + eastKm / (111 * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180))),
  }));
}

function trafficLevelToColor(level: 'free' | 'moderate' | 'heavy' | 'severe'): Cesium.Color {
  if (level === 'moderate') return Cesium.Color.fromCssColorString('#ffd166');
  if (level === 'heavy') return Cesium.Color.fromCssColorString('#ff8c42');
  if (level === 'severe') return Cesium.Color.fromCssColorString('#ff0044');
  return Cesium.Color.fromCssColorString('#00ffaa');
}

function tomTomSegmentColor(segment: TomTomSegment): Cesium.Color {
  if (segment.roadClosure) return Cesium.Color.fromCssColorString('#ff0044');
  if (segment.freeFlowSpeed <= 0) return Cesium.Color.fromCssColorString('#00ffaa');

  const ratio = segment.currentSpeed / segment.freeFlowSpeed;
  if (ratio >= 0.85) return Cesium.Color.fromCssColorString('#00ffaa');
  if (ratio >= 0.6) return Cesium.Color.fromCssColorString('#ffd166');
  if (ratio >= 0.35) return Cesium.Color.fromCssColorString('#ff8c42');
  return Cesium.Color.fromCssColorString('#ff0044');
}
