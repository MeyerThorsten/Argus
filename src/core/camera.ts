import * as Cesium from 'cesium';
import type { Landmark } from '../types';
import { queryOSMBoundingBox } from '../utils/osm-api';

let viewer: Cesium.Viewer | null = null;
let landmarks: Landmark[] = [];
let flying = false;
let currentTarget: string | null = null;

// Callbacks for UI updates
type FlightCallback = (landmarkName: string | null) => void;
let onFlightChange: FlightCallback | null = null;

export function initCamera(v: Cesium.Viewer, lm: Landmark[]): void {
  viewer = v;
  landmarks = lm;
}

export function setFlightCallback(cb: FlightCallback): void {
  onFlightChange = cb;
}

export function isFlying(): boolean {
  return flying;
}

export function getCurrentTarget(): string | null {
  return currentTarget;
}

export function getCurrentPosition(): {
  lat: number;
  lng: number;
  height: number;
  heading: number;
  pitch: number;
} {
  if (!viewer) return { lat: 0, lng: 0, height: 0, heading: 0, pitch: 0 };

  const cartographic = viewer.camera.positionCartographic;
  return {
    lat: Cesium.Math.toDegrees(cartographic.latitude),
    lng: Cesium.Math.toDegrees(cartographic.longitude),
    height: cartographic.height,
    heading: Cesium.Math.toDegrees(viewer.camera.heading),
    pitch: Cesium.Math.toDegrees(viewer.camera.pitch),
  };
}

export async function flyToLandmark(id: string): Promise<void> {
  if (flying || !viewer) return;

  const landmark = landmarks.find((l) => l.id === id);
  if (!landmark) return;

  flying = true;
  currentTarget = landmark.name;
  onFlightChange?.(landmark.name);

  let targetLat = landmark.lat;
  let targetLng = landmark.lng;
  let targetHeight = landmark.height;

  // Try OSM bounding box for precise centering
  if (landmark.osmQuery) {
    const bbox = await queryOSMBoundingBox(landmark.osmQuery);
    if (bbox) {
      targetLat = bbox.centerLat;
      targetLng = bbox.centerLng;
      // Calculate height from bounding box size
      const latSpan = bbox.north - bbox.south;
      const lngSpan = bbox.east - bbox.west;
      const maxSpan = Math.max(latSpan, lngSpan);
      // Rough heuristic: height = span in degrees * 111km * 2 for good framing
      targetHeight = Math.max(maxSpan * 111000 * 2, landmark.height);
    }
  }

  return new Promise<void>((resolve) => {
    viewer!.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(targetLng, targetLat, targetHeight),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-45),
        roll: 0,
      },
      duration: 2.5,
      complete: () => {
        flying = false;
        currentTarget = null;
        onFlightChange?.(null);
        resolve();
      },
      cancel: () => {
        flying = false;
        currentTarget = null;
        onFlightChange?.(null);
        resolve();
      },
    });
  });
}

export async function flyToHome(): Promise<void> {
  if (flying || !viewer) return;

  flying = true;
  onFlightChange?.('HOME');

  return new Promise<void>((resolve) => {
    viewer!.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(10, 30, 20_000_000),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-90),
        roll: 0,
      },
      duration: 2.0,
      complete: () => { flying = false; currentTarget = null; onFlightChange?.(null); resolve(); },
      cancel: () => { flying = false; currentTarget = null; onFlightChange?.(null); resolve(); },
    });
  });
}

export async function flyToCoordinates(
  lat: number,
  lng: number,
  height: number
): Promise<void> {
  if (flying || !viewer) return;

  flying = true;
  onFlightChange?.('COORDINATES');

  return new Promise<void>((resolve) => {
    viewer!.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(lng, lat, height),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-45),
        roll: 0,
      },
      duration: 2.5,
      complete: () => {
        flying = false;
        currentTarget = null;
        onFlightChange?.(null);
        resolve();
      },
      cancel: () => {
        flying = false;
        currentTarget = null;
        onFlightChange?.(null);
        resolve();
      },
    });
  });
}
