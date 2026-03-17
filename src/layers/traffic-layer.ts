import * as Cesium from 'cesium';
import type { DataLayer } from '../types';
import { LOCAL_API_BASE } from '../config/api';
import { getViewBounds, getViewRadiusKm, getViewerCenterLatLng, type ViewBounds } from '../utils/view-bounds';
import { persistLocalSnapshot } from '../utils/local-snapshots';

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

interface TrafficIncident {
  id: string;
  iconCategory: number;
  magnitudeOfDelay: number;
  description: string;
  from: string;
  to: string;
  roadNumbers: string[];
  length: number;
  delay: number | null;
  startTime?: string;
  endTime?: string;
  timeValidity?: string;
  probabilityOfOccurrence?: string;
  numberOfReports?: number | null;
  lastReportTime?: string;
  geometryType: 'Point' | 'LineString';
  coordinates: Array<{ lat: number; lng: number }>;
  isClosure: boolean;
}

interface PulsingBillboard {
  billboard: Cesium.Billboard;
  baseScale: number;
  phase: number;
}

const PRIMARY_ROAD_TYPES = ['motorway', 'trunk', 'primary', 'secondary'];
const SECONDARY_ROAD_TYPES = ['tertiary', 'residential', 'unclassified'];
const TRAFFIC_SOURCES = ['osm', 'tomtom'];
const MAX_PRIMARY_PARTICLES = 5000;
const MAX_SECONDARY_PARTICLES = 3000;
const MAX_ALT_KM = 80;
const DEBOUNCE_MS = 3000;
const MIN_MOVE_DEG = 0.02;
const REFRESH_MS = 60_000;
const MAX_INCIDENT_LABELS = 18;

const PARTICLE_COLOR_PRIMARY = Cesium.Color.fromCssColorString('#00ffaa').withAlpha(0.82);
const PARTICLE_COLOR_SECONDARY = Cesium.Color.fromCssColorString('#00ff66').withAlpha(0.5);
const FLOW_UNDERLAY = Cesium.Color.fromCssColorString('#05080b').withAlpha(0.82);

export default class TrafficLayer implements DataLayer {
  id = 'traffic';
  name = 'CITY TRAFFIC';

  private viewer: Cesium.Viewer | null = null;
  private enabled = false;
  private particlesLayer: Cesium.PointPrimitiveCollection | null = null;
  private flowLines: Cesium.PolylineCollection | null = null;
  private incidentLines: Cesium.PolylineCollection | null = null;
  private incidentBillboards: Cesium.BillboardCollection | null = null;
  private incidentLabels: Cesium.LabelCollection | null = null;
  private roads: RoadSegment[] = [];
  private particles: Particle[] = [];
  private flowSegments: TomTomSegment[] = [];
  private incidents: TrafficIncident[] = [];
  private pulsingBillboards: PulsingBillboard[] = [];
  private animFrameId: number | null = null;
  private cameraChangeRemover: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private cityLat = 0;
  private cityLng = 0;
  private lastRefreshAt = 0;
  private entityCount = 0;
  private reloadToken = 0;
  private flowTileLayer: Cesium.ImageryLayer | null = null;
  private incidentTileLayer: Cesium.ImageryLayer | null = null;
  private warnedNoGlobeTiles = false;
  private iconCache = new Map<string, HTMLCanvasElement>();

  async init(viewer: Cesium.Viewer): Promise<void> {
    this.viewer = viewer;
    this.particlesLayer = new Cesium.PointPrimitiveCollection();
    this.flowLines = new Cesium.PolylineCollection();
    this.incidentLines = new Cesium.PolylineCollection();
    this.incidentBillboards = new Cesium.BillboardCollection({ scene: viewer.scene });
    this.incidentLabels = new Cesium.LabelCollection({ scene: viewer.scene });

    viewer.scene.primitives.add(this.particlesLayer);
    viewer.scene.primitives.add(this.flowLines);
    viewer.scene.primitives.add(this.incidentLines);
    viewer.scene.primitives.add(this.incidentBillboards);
    viewer.scene.primitives.add(this.incidentLabels);

    this.setCollectionsVisible(false);
  }

  enable(): void {
    this.enabled = true;
    this.setCollectionsVisible(true);
    this.ensureImageryLayers();
    this.setImageryVisible(true);
    this.startListening();
    this.startAnimation();
    this.onCameraChanged();
  }

  disable(): void {
    this.enabled = false;
    this.setCollectionsVisible(false);
    this.setImageryVisible(false);
    this.stopAnimation();
    this.stopListening();
  }

  async update(): Promise<void> {
    if (!this.enabled || Date.now() - this.lastRefreshAt < REFRESH_MS) return;
    const center = this.viewer ? getViewerCenterLatLng(this.viewer) : null;
    if (!center) return;
    this.reloadForCity(center.lat, center.lng);
  }

  destroy(): void {
    this.stopAnimation();
    this.stopListening();

    if (this.viewer && this.particlesLayer) this.viewer.scene.primitives.remove(this.particlesLayer);
    if (this.viewer && this.flowLines) this.viewer.scene.primitives.remove(this.flowLines);
    if (this.viewer && this.incidentLines) this.viewer.scene.primitives.remove(this.incidentLines);
    if (this.viewer && this.incidentBillboards) this.viewer.scene.primitives.remove(this.incidentBillboards);
    if (this.viewer && this.incidentLabels) this.viewer.scene.primitives.remove(this.incidentLabels);
    if (this.viewer && this.flowTileLayer) this.viewer.imageryLayers.remove(this.flowTileLayer, true);
    if (this.viewer && this.incidentTileLayer) this.viewer.imageryLayers.remove(this.incidentTileLayer, true);

    this.particlesLayer = null;
    this.flowLines = null;
    this.incidentLines = null;
    this.incidentBillboards = null;
    this.incidentLabels = null;
    this.flowTileLayer = null;
    this.incidentTileLayer = null;
    this.viewer = null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.entityCount;
  }

  getAvailableSources(): string[] {
    return ['osm', 'google-routes', 'tomtom'];
  }

  getActiveSources(): string[] {
    return TRAFFIC_SOURCES;
  }

  private setCollectionsVisible(visible: boolean): void {
    if (this.particlesLayer) this.particlesLayer.show = visible;
    if (this.flowLines) this.flowLines.show = visible;
    if (this.incidentLines) this.incidentLines.show = visible;
    if (this.incidentBillboards) this.incidentBillboards.show = visible;
    if (this.incidentLabels) this.incidentLabels.show = visible;
  }

  private setImageryVisible(visible: boolean): void {
    if (this.flowTileLayer) this.flowTileLayer.show = visible;
    if (this.incidentTileLayer) this.incidentTileLayer.show = visible;
  }

  private ensureImageryLayers(): void {
    if (!this.viewer || !this.viewer.scene.globe) {
      if (!this.warnedNoGlobeTiles) {
        console.info('[TRAFFIC] Globe imagery unavailable in photorealistic 3D mode; using vector overlays only.');
        this.warnedNoGlobeTiles = true;
      }
      return;
    }

    if (!this.flowTileLayer) {
      const provider = new Cesium.UrlTemplateImageryProvider({
        url: `${LOCAL_API_BASE}/traffic/flow-tile/{z}/{x}/{y}.png`,
        credit: 'TomTom Traffic Flow',
        maximumLevel: 22,
      });
      this.flowTileLayer = this.viewer.imageryLayers.addImageryProvider(provider);
      this.flowTileLayer.alpha = 0.58;
      this.flowTileLayer.brightness = 1.18;
      this.flowTileLayer.show = this.enabled;
    }

    if (!this.incidentTileLayer) {
      const provider = new Cesium.UrlTemplateImageryProvider({
        url: `${LOCAL_API_BASE}/traffic/incidents-tile/{z}/{x}/{y}.png`,
        credit: 'TomTom Traffic Incidents',
        maximumLevel: 22,
      });
      this.incidentTileLayer = this.viewer.imageryLayers.addImageryProvider(provider);
      this.incidentTileLayer.alpha = 0.42;
      this.incidentTileLayer.brightness = 1.15;
      this.incidentTileLayer.show = this.enabled;
    }
  }

  private reloadForCity(lat: number, lng: number): void {
    this.cityLat = lat;
    this.cityLng = lng;
    this.lastRefreshAt = Date.now();
    this.reloadToken += 1;
    const reloadToken = this.reloadToken;
    this.clearRenderedData();
    if (!this.enabled) return;

    void Promise.all([
      this.loadRoadsSequentially(reloadToken),
      this.loadTomTomOverlay(lat, lng, reloadToken),
    ]);
  }

  private clearRenderedData(): void {
    this.roads = [];
    this.particles = [];
    this.flowSegments = [];
    this.incidents = [];
    this.entityCount = 0;
    this.pulsingBillboards = [];
    if (this.particlesLayer) this.particlesLayer.removeAll();
    if (this.flowLines) this.flowLines.removeAll();
    if (this.incidentLines) this.incidentLines.removeAll();
    if (this.incidentBillboards) this.incidentBillboards.removeAll();
    if (this.incidentLabels) this.incidentLabels.removeAll();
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

    const altitude = this.viewer.camera.positionCartographic.height;
    if (altitude > MAX_ALT_KM * 1000) {
      this.setCollectionsVisible(false);
      this.setImageryVisible(false);
      return;
    }

    this.setCollectionsVisible(true);
    this.setImageryVisible(true);

    const center = getViewerCenterLatLng(this.viewer);
    if (!center) return;

    const dist = Math.abs(center.lat - this.cityLat) + Math.abs(center.lng - this.cityLng);
    if (dist < MIN_MOVE_DEG && this.lastRefreshAt > 0) return;

    console.log(`[TRAFFIC] Camera at ${center.lat.toFixed(3)}, ${center.lng.toFixed(3)} — dramatic city traffic`);
    this.reloadForCity(center.lat, center.lng);
  }

  private async loadTomTomOverlay(lat: number, lng: number, reloadToken: number): Promise<void> {
    if (!this.viewer) return;

    const bounds = getViewBounds(this.viewer);
    const radiusKm = bounds ? Math.max(4, Math.min(18, getViewRadiusKm(bounds))) : 8;
    const sampleCount = getFlowSampleCount(radiusKm);
    const bbox = bounds ? boundsToBboxString(bounds) : '';

    const [flowSegments, incidents] = await Promise.all([
      this.fetchFlowSegments(lat, lng, radiusKm, sampleCount),
      bbox ? this.fetchIncidents(bbox) : Promise.resolve([]),
    ]);

    if (!this.enabled || reloadToken !== this.reloadToken) return;

    this.flowSegments = flowSegments;
    this.incidents = incidents;

    this.renderFlowSegments(flowSegments);
    this.renderIncidents(incidents);
    this.entityCount = this.particles.length + this.flowSegments.length + this.incidents.length;

    persistLocalSnapshot('traffic', 'tomtom-flow', flowSegments, 60_000);
    if (incidents.length > 0) {
      persistLocalSnapshot('traffic', 'tomtom-incidents', incidents, 60_000);
    }
  }

  private async fetchFlowSegments(
    lat: number,
    lng: number,
    radiusKm: number,
    sampleCount: number,
  ): Promise<TomTomSegment[]> {
    const response = await fetch(
      `${LOCAL_API_BASE}/traffic/tomtom?lat=${lat}&lng=${lng}&radiusKm=${radiusKm}&samples=${sampleCount}`,
    );
    if (!response.ok) {
      console.warn(`[TRAFFIC] TomTom flow fetch failed: ${response.status}`);
      return [];
    }
    const payload = await response.json() as { segments?: TomTomSegment[] };
    return payload.segments ?? [];
  }

  private async fetchIncidents(bbox: string): Promise<TrafficIncident[]> {
    const response = await fetch(`${LOCAL_API_BASE}/traffic/incidents?bbox=${bbox}&limit=140`);
    if (!response.ok) {
      console.warn(`[TRAFFIC] TomTom incidents fetch failed: ${response.status}`);
      return [];
    }
    const payload = await response.json() as { incidents?: TrafficIncident[] };
    return payload.incidents ?? [];
  }

  private renderFlowSegments(segments: TomTomSegment[]): void {
    if (!this.flowLines) return;
    this.flowLines.removeAll();

    for (const segment of segments) {
      const coordinates = segment.coordinates.length >= 2
        ? segment.coordinates
        : [
            { lat: segment.lat, lng: segment.lng },
            { lat: segment.lat + 0.0001, lng: segment.lng + 0.0001 },
          ];
      const positions = coordinates.map((coordinate) => Cesium.Cartesian3.fromDegrees(coordinate.lng, coordinate.lat, 18));
      const color = tomTomSegmentColor(segment);
      const width = segment.roadClosure ? 8 : segment.freeFlowSpeed >= 70 ? 6 : 4.5;

      this.flowLines.add({
        positions,
        width: width + 2.2,
        material: Cesium.Material.fromType('Color', { color: FLOW_UNDERLAY }),
      });

      this.flowLines.add({
        positions,
        width,
        material: Cesium.Material.fromType('Color', { color: color.withAlpha(0.9) }),
      });
    }
  }

  private renderIncidents(incidents: TrafficIncident[]): void {
    if (!this.incidentLines || !this.incidentBillboards || !this.incidentLabels) return;

    this.incidentLines.removeAll();
    this.incidentBillboards.removeAll();
    this.incidentLabels.removeAll();
    this.pulsingBillboards = [];

    let labeled = 0;

    for (const incident of incidents) {
      if (incident.geometryType === 'LineString' && incident.coordinates.length >= 2) {
        const positions = incident.coordinates.map((coordinate) => Cesium.Cartesian3.fromDegrees(coordinate.lng, coordinate.lat, 26));
        const color = incident.isClosure ? Cesium.Color.fromCssColorString('#ff2255') : incidentSeverityColor(incident);

        this.incidentLines.add({
          positions,
          width: incident.isClosure ? 7 : 5.5,
          material: Cesium.Material.fromType('Color', { color: FLOW_UNDERLAY.withAlpha(0.88) }),
        });
        this.incidentLines.add({
          positions,
          width: incident.isClosure ? 4 : 2.6,
          material: Cesium.Material.fromType('Color', { color: color.withAlpha(0.92) }),
        });
      }

      const anchor = incident.coordinates[Math.floor(incident.coordinates.length / 2)] ?? incident.coordinates[0];
      if (!anchor) continue;

      const billboard = this.incidentBillboards.add({
        position: Cesium.Cartesian3.fromDegrees(anchor.lng, anchor.lat, 42),
        image: this.getIncidentIcon(incident),
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        scale: incident.isClosure ? 1.08 : 0.96,
        scaleByDistance: new Cesium.NearFarScalar(2e4, 1.2, 6e6, 0.42),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
      this.pulsingBillboards.push({
        billboard,
        baseScale: incident.isClosure ? 1.08 : 0.96,
        phase: Math.random() * Math.PI * 2,
      });

      if (labeled < MAX_INCIDENT_LABELS && (incident.isClosure || incident.magnitudeOfDelay >= 3)) {
        this.incidentLabels.add({
          position: Cesium.Cartesian3.fromDegrees(anchor.lng, anchor.lat, 42),
          text: buildIncidentLabel(incident),
          font: '10px monospace',
          fillColor: incident.isClosure ? Cesium.Color.fromCssColorString('#ff9ab0') : incidentSeverityColor(incident),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          pixelOffset: new Cesium.Cartesian2(0, 18),
          scaleByDistance: new Cesium.NearFarScalar(2e4, 1.0, 8e5, 0.0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
        labeled++;
      }
    }
  }

  private async loadRoadsSequentially(reloadToken: number): Promise<void> {
    const primaryRoads = await this.fetchRoads(PRIMARY_ROAD_TYPES, 0.05);
    if (!this.enabled || reloadToken !== this.reloadToken) return;
    this.roads.push(...primaryRoads);
    this.spawnParticles(primaryRoads, MAX_PRIMARY_PARTICLES, 'primary');

    await new Promise((resolve) => setTimeout(resolve, 900));
    if (!this.enabled || reloadToken !== this.reloadToken) return;

    const secondaryRoads = await this.fetchRoads(SECONDARY_ROAD_TYPES, 0.02);
    if (!this.enabled || reloadToken !== this.reloadToken) return;
    this.roads.push(...secondaryRoads);
    this.spawnParticles(secondaryRoads, MAX_SECONDARY_PARTICLES, 'secondary');

    persistLocalSnapshot(
      'traffic',
      'osm',
      this.roads.map((road) => ({ type: road.type, coords: road.coords })),
      60_000,
    );
  }

  private async fetchRoads(types: string[], bboxPad: number): Promise<RoadSegment[]> {
    const pad = bboxPad * 8; // wider area for better coverage
    const bbox = `${this.cityLat - pad},${this.cityLng - pad},${this.cityLat + pad},${this.cityLng + pad}`;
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
    } catch (error) {
      console.warn('[TRAFFIC] Failed to fetch OSM roads:', error);
      return [];
    }
  }

  private spawnParticles(roads: RoadSegment[], maxCount: number, type: 'primary' | 'secondary'): void {
    if (!this.particlesLayer || roads.length === 0) return;

    const color = type === 'primary' ? PARTICLE_COLOR_PRIMARY : PARTICLE_COLOR_SECONDARY;
    const pixelSize = type === 'primary' ? 3.2 : 2;
    let spawned = 0;

    for (const road of roads) {
      if (spawned >= maxCount) break;
      const numParticles = Math.min(Math.ceil(road.coords.length / 3), Math.floor(maxCount / roads.length) + 1);

      for (let i = 0; i < numParticles && spawned < maxCount; i++) {
        const progress = Math.random();
        const segmentIndex = this.roads.indexOf(road);
        const position = this.interpolatePosition(road.coords, progress);

        this.particlesLayer.add({
          position: Cesium.Cartesian3.fromDegrees(position[0], position[1], 12),
          pixelSize,
          color,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });

        this.particles.push({
          segmentIndex: segmentIndex >= 0 ? segmentIndex : this.roads.length - roads.length + roads.indexOf(road),
          progress,
          speed: 0.00045 + Math.random() * 0.00105,
          pointIndex: this.particlesLayer.length - 1,
        });
        spawned++;
      }
    }

    this.entityCount = this.particles.length + this.flowSegments.length + this.incidents.length;
  }

  private interpolatePosition(coords: [number, number][], t: number): [number, number] {
    const totalSegments = coords.length - 1;
    const segmentFloat = t * totalSegments;
    const segmentIndex = Math.min(Math.floor(segmentFloat), totalSegments - 1);
    const fraction = segmentFloat - segmentIndex;
    const a = coords[segmentIndex];
    const b = coords[Math.min(segmentIndex + 1, coords.length - 1)];
    return [
      a[0] + (b[0] - a[0]) * fraction,
      a[1] + (b[1] - a[1]) * fraction,
    ];
  }

  private startAnimation(): void {
    if (this.animFrameId !== null) return;

    const animate = () => {
      if (!this.enabled || !this.particlesLayer) return;

      for (const particle of this.particles) {
        particle.progress += particle.speed;
        if (particle.progress >= 1) particle.progress = 0;

        const road = this.roads[particle.segmentIndex];
        if (!road) continue;

        const position = this.interpolatePosition(road.coords, particle.progress);
        const point = this.particlesLayer.get(particle.pointIndex);
        if (point) {
          point.position = Cesium.Cartesian3.fromDegrees(position[0], position[1], 12);
        }
      }

      const time = performance.now() / 1000;
      for (const pulse of this.pulsingBillboards) {
        pulse.billboard.scale = pulse.baseScale + Math.sin(time * 2.1 + pulse.phase) * 0.18;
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

  private getIncidentIcon(incident: TrafficIncident): HTMLCanvasElement {
    const key = `${incident.isClosure ? 'closure' : 'incident'}:${incident.iconCategory}:${incident.magnitudeOfDelay}`;
    const cached = this.iconCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 40;
    const ctx = canvas.getContext('2d')!;
    const color = incident.isClosure ? '#ff2255' : incidentSeverityHex(incident);

    ctx.translate(20, 20);
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5, 8, 11, 0.84)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.shadowBlur = 10;
    ctx.shadowColor = color;
    ctx.fillStyle = color;

    if (incident.isClosure) {
      ctx.fillRect(-9, -2, 18, 4);
      ctx.fillRect(-2, -9, 4, 18);
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(10, 8);
      ctx.lineTo(-10, 8);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#05080b';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('!', 0, 6);
    }

    this.iconCache.set(key, canvas);
    return canvas;
  }
}

function getFlowSampleCount(radiusKm: number): number {
  if (radiusKm <= 5) return 36;
  if (radiusKm <= 8) return 25;
  if (radiusKm <= 12) return 16;
  return 9;
}

function tomTomSegmentColor(segment: TomTomSegment): Cesium.Color {
  if (segment.roadClosure) return Cesium.Color.fromCssColorString('#ff2255');
  if (segment.freeFlowSpeed <= 0) return Cesium.Color.fromCssColorString('#00ffaa');

  const ratio = segment.currentSpeed / segment.freeFlowSpeed;
  if (ratio >= 0.85) return Cesium.Color.fromCssColorString('#00ffaa');
  if (ratio >= 0.65) return Cesium.Color.fromCssColorString('#f7d354');
  if (ratio >= 0.4) return Cesium.Color.fromCssColorString('#ff8c42');
  return Cesium.Color.fromCssColorString('#ff2255');
}

function incidentSeverityColor(incident: TrafficIncident): Cesium.Color {
  return Cesium.Color.fromCssColorString(incidentSeverityHex(incident));
}

function incidentSeverityHex(incident: TrafficIncident): string {
  if (incident.isClosure) return '#ff2255';
  if (incident.magnitudeOfDelay >= 4) return '#ff2255';
  if (incident.magnitudeOfDelay >= 3) return '#ff8c42';
  if (incident.magnitudeOfDelay >= 2) return '#ffd166';
  return '#f7d354';
}

function buildIncidentLabel(incident: TrafficIncident): string {
  const road = incident.roadNumbers[0] || incident.from || incident.to || 'TRAFFIC';
  if (incident.isClosure) {
    return `${truncate(road.toUpperCase(), 16)} CLOSED`;
  }
  return truncate(`${road.toUpperCase()} ${incident.description.toUpperCase()}`, 28);
}

function boundsToBboxString(bounds: ViewBounds): string {
  return `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}
