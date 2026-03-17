import type { Viewer } from 'cesium';

// ── Core Types ──

export interface Landmark {
  id: string;
  name: string;
  lat: number;
  lng: number;
  height: number;
  osmQuery?: string;
}

export type ShaderMode = 'none' | 'crt' | 'nvg' | 'flir' | 'cel';

export interface ShaderParameters {
  scanlineIntensity: number;
  pixelation: number;
  curvature: number;
  bloom: number;
  sharpening: number;
  noiseIntensity: number;
  greenTint: number;
  contrast: number;
}

export interface DataLayerConfig {
  id: string;
  name: string;
  enabled: boolean;
  color: string;
  refreshInterval: number; // ms
}

// ── Layer Types ──

export interface SatelliteData {
  noradId: number;
  name: string;
  lat: number;
  lng: number;
  alt: number; // km
  velocity: number;
  orbitType: 'LEO' | 'MEO' | 'GEO' | 'HEO';
}

export interface AircraftData {
  icao24: string;
  callsign: string;
  lat: number;
  lng: number;
  altitude: number; // meters
  velocity: number;
  heading: number;
  onGround: boolean;
  isMilitary: boolean;
}

export interface SeismicEvent {
  id: string;
  lat: number;
  lng: number;
  depth: number;
  magnitude: number;
  place: string;
  time: number;
}

// ── Module Interfaces ──

export interface GlobeModule {
  init(container: string, config: { googleApiKey: string; cesiumToken: string }): Promise<Viewer>;
  getViewer(): Viewer;
  destroy(): void;
}

export interface CameraModule {
  init(viewer: Viewer, landmarks: Landmark[]): void;
  flyToLandmark(id: string): Promise<void>;
  flyToCoordinates(lat: number, lng: number, height: number): Promise<void>;
  isFlying(): boolean;
  getCurrentPosition(): { lat: number; lng: number; height: number; heading: number; pitch: number };
}

export interface DataLayer {
  id: string;
  name: string;
  init(viewer: Viewer): Promise<void>;
  enable(): void;
  disable(): void;
  update(): Promise<void>;
  destroy(): void;
  isEnabled(): boolean;
  getEntityCount(): number;
  /** Return current data for historical storage (satellite, aircraft, military only) */
  getSnapshotData?(): unknown[];
  /** Render a historical snapshot instead of live data */
  renderHistorical?(data: unknown[]): void;
  /** Resume live rendering after historical playback */
  resumeLive?(): void;
  /** Return supported source ids for layers with provider switching */
  getAvailableSources?(): string[];
  /** Return the currently active source id */
  getActiveSource?(): string;
  /** Return all active source ids for merged-provider layers */
  getActiveSources?(): string[];
  /** Switch the live provider for the layer */
  setActiveSource?(sourceId: string): Promise<void> | void;
}
