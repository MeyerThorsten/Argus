import * as Cesium from 'cesium';
import type { DataLayer } from '../types';

interface RoadSegment {
  coords: [number, number][];
  type: 'primary' | 'secondary';
}

interface Particle {
  segmentIndex: number;
  progress: number; // 0-1 along segment
  speed: number;
  pointIndex: number;
}

const PRIMARY_ROAD_TYPES = ['motorway', 'trunk', 'primary', 'secondary'];
const SECONDARY_ROAD_TYPES = ['tertiary', 'residential', 'unclassified'];

const MAX_PRIMARY_PARTICLES = 5000;
const MAX_SECONDARY_PARTICLES = 3000;
const PARTICLE_COLOR_PRIMARY = Cesium.Color.fromCssColorString('#00ffaa').withAlpha(0.8);
const PARTICLE_COLOR_SECONDARY = Cesium.Color.fromCssColorString('#00ff66').withAlpha(0.5);

const MAX_ALT_KM = 80; // Only show traffic below 80km altitude
const DEBOUNCE_MS = 3000; // Wait 3s after camera stops before reloading
const MIN_MOVE_DEG = 0.02; // ~2km movement threshold to reload

export default class TrafficLayer implements DataLayer {
  id = 'traffic';
  name = 'CITY TRAFFIC';

  private viewer: Cesium.Viewer | null = null;
  private enabled = false;
  private points: Cesium.PointPrimitiveCollection | null = null;
  private roads: RoadSegment[] = [];
  private particles: Particle[] = [];
  private animFrameId: number | null = null;
  private cityLat = 0;
  private cityLng = 0;
  private loadingPhase: 'idle' | 'primary' | 'secondary' | 'done' = 'idle';
  private cameraChangeRemover: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  async init(viewer: Cesium.Viewer): Promise<void> {
    this.viewer = viewer;
    this.points = new Cesium.PointPrimitiveCollection();
    viewer.scene.primitives.add(this.points);
    this.points.show = false;
  }

  enable(): void {
    this.enabled = true;
    if (this.points) this.points.show = true;
    this.startListening();
    this.startAnimation();
    // Trigger initial load based on current camera position
    this.onCameraChanged();
  }

  disable(): void {
    this.enabled = false;
    if (this.points) this.points.show = false;
    this.stopAnimation();
    this.stopListening();
  }

  async update(): Promise<void> {
    // Traffic layer updates via animation loop + camera listener, not polling
  }

  destroy(): void {
    this.stopAnimation();
    this.stopListening();
    if (this.points && this.viewer) {
      this.viewer.scene.primitives.remove(this.points);
      this.points = null;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEntityCount(): number {
    return this.particles.length;
  }

  private reloadForCity(lat: number, lng: number): void {
    this.cityLat = lat;
    this.cityLng = lng;
    this.roads = [];
    this.particles = [];
    this.loadingPhase = 'idle';
    if (this.points) {
      this.points.removeAll();
    }
    if (this.enabled) {
      this.loadRoadsSequentially();
    }
  }

  // ── Camera tracking ──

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

    // Hide traffic when too high
    if (altMeters > MAX_ALT_KM * 1000) {
      if (this.points) this.points.show = false;
      return;
    }

    if (this.points) this.points.show = true;

    // Get camera center on globe
    const center = new Cesium.Cartesian2(
      this.viewer.canvas.clientWidth / 2,
      this.viewer.canvas.clientHeight / 2,
    );
    const cartesian = this.viewer.scene.pickPosition(center);
    if (!cartesian) return;

    const carto = Cesium.Cartographic.fromCartesian(cartesian);
    const lat = Cesium.Math.toDegrees(carto.latitude);
    const lng = Cesium.Math.toDegrees(carto.longitude);

    // Only reload if camera moved significantly from last load point
    const dist = Math.abs(lat - this.cityLat) + Math.abs(lng - this.cityLng);
    if (dist < MIN_MOVE_DEG && this.loadingPhase !== 'idle') return;

    console.log(`%c[TRAFFIC] Camera at ${lat.toFixed(3)}, ${lng.toFixed(3)} — loading roads`, 'color: #00ffaa;');
    this.reloadForCity(lat, lng);
  }

  // ── Sequential Loading (Critical Performance Rule) ──

  private async loadRoadsSequentially(): Promise<void> {
    if (this.loadingPhase !== 'idle') return;

    console.log('[TRAFFIC] Loading primary roads...');
    this.loadingPhase = 'primary';

    // Step 1: Load primary/arterial roads first
    const primaryRoads = await this.fetchRoads(PRIMARY_ROAD_TYPES, 0.05);
    if (!this.enabled) return;

    this.roads.push(...primaryRoads);
    this.spawnParticles(primaryRoads, MAX_PRIMARY_PARTICLES, 'primary');
    console.log(`[TRAFFIC] Primary roads loaded: ${primaryRoads.length} segments, ${this.particles.length} particles`);

    // Step 2: Wait a frame budget before loading secondary
    await new Promise((r) => setTimeout(r, 2000));
    if (!this.enabled) return;

    console.log('[TRAFFIC] Loading secondary roads...');
    this.loadingPhase = 'secondary';

    const secondaryRoads = await this.fetchRoads(SECONDARY_ROAD_TYPES, 0.02);
    if (!this.enabled) return;

    this.roads.push(...secondaryRoads);
    this.spawnParticles(secondaryRoads, MAX_SECONDARY_PARTICLES, 'secondary');
    console.log(`[TRAFFIC] Secondary roads loaded: ${secondaryRoads.length} segments, ${this.particles.length} particles`);

    this.loadingPhase = 'done';
  }

  private async fetchRoads(types: string[], bbox_pad: number): Promise<RoadSegment[]> {
    const bbox = `${this.cityLat - bbox_pad * 5},${this.cityLng - bbox_pad * 5},${this.cityLat + bbox_pad * 5},${this.cityLng + bbox_pad * 5}`;
    const highways = types.map((t) => `["highway"="${t}"]`).join('');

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

      const data = await response.json();
      const segments: RoadSegment[] = [];

      for (const el of data.elements) {
        if (el.type === 'way' && el.geometry && el.geometry.length >= 2) {
          const isPrimary = PRIMARY_ROAD_TYPES.includes(el.tags?.highway || '');
          segments.push({
            coords: el.geometry.map((g: any) => [g.lon, g.lat] as [number, number]),
            type: isPrimary ? 'primary' : 'secondary',
          });
        }
      }

      return segments;
    } catch (err) {
      console.warn('[TRAFFIC] Failed to fetch roads:', err);
      return [];
    }
  }

  private spawnParticles(roads: RoadSegment[], maxCount: number, type: string): void {
    if (!this.points) return;

    const color = type === 'primary' ? PARTICLE_COLOR_PRIMARY : PARTICLE_COLOR_SECONDARY;
    const pixelSize = type === 'primary' ? 3 : 2;
    let spawned = 0;

    for (const road of roads) {
      if (spawned >= maxCount) break;

      // Spawn 1-3 particles per road segment based on length
      const numParticles = Math.min(
        Math.ceil(road.coords.length / 3),
        Math.floor(maxCount / roads.length) + 1
      );

      for (let i = 0; i < numParticles && spawned < maxCount; i++) {
        const progress = Math.random();
        const segIdx = this.roads.indexOf(road);

        const pos = this.interpolatePosition(road.coords, progress);
        const point = this.points.add({
          position: Cesium.Cartesian3.fromDegrees(pos[0], pos[1], 5),
          pixelSize,
          color,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });

        this.particles.push({
          segmentIndex: segIdx >= 0 ? segIdx : this.roads.length - roads.length + roads.indexOf(road),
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
    const seg = Math.min(Math.floor(segFloat), totalSegments - 1);
    const frac = segFloat - seg;

    const a = coords[seg];
    const b = coords[Math.min(seg + 1, coords.length - 1)];

    return [
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
    ];
  }

  // ── Animation Loop ──

  private startAnimation(): void {
    if (this.animFrameId !== null) return;

    const animate = () => {
      if (!this.enabled || !this.points) return;

      for (const particle of this.particles) {
        particle.progress += particle.speed;

        // Loop back to start when reaching end
        if (particle.progress >= 1) {
          particle.progress = 0;
        }

        const road = this.roads[particle.segmentIndex];
        if (!road) continue;

        const pos = this.interpolatePosition(road.coords, particle.progress);
        const point = this.points.get(particle.pointIndex);
        if (point) {
          point.position = Cesium.Cartesian3.fromDegrees(pos[0], pos[1], 5);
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
