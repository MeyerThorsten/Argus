import { Cartographic, Cartesian2, Math as CesiumMath, Rectangle, Viewer } from 'cesium';

export interface ViewBounds {
  west: number;
  south: number;
  east: number;
  north: number;
  centerLat: number;
  centerLng: number;
  latSpan: number;
  lngSpan: number;
}

export function getViewBounds(viewer: Viewer): ViewBounds | null {
  const rectangle = viewer.camera.computeViewRectangle();
  return rectangle ? rectangleToBounds(rectangle) : null;
}

export function rectangleToBounds(rectangle: Rectangle): ViewBounds | null {
  const west = CesiumMath.toDegrees(rectangle.west);
  const south = CesiumMath.toDegrees(rectangle.south);
  const east = CesiumMath.toDegrees(rectangle.east);
  const north = CesiumMath.toDegrees(rectangle.north);

  if (!Number.isFinite(west) || !Number.isFinite(south) || !Number.isFinite(east) || !Number.isFinite(north)) {
    return null;
  }

  if (east < west) {
    return null;
  }

  return {
    west,
    south,
    east,
    north,
    centerLat: (south + north) / 2,
    centerLng: (west + east) / 2,
    latSpan: north - south,
    lngSpan: east - west,
  };
}

export function boundsToBbox(bounds: ViewBounds): [number, number, number, number] {
  return [bounds.west, bounds.south, bounds.east, bounds.north];
}

export function getViewRadiusKm(bounds: ViewBounds): number {
  const latKm = (bounds.latSpan * 111) / 2;
  const lngKm = (bounds.lngSpan * Math.max(0.2, Math.cos((bounds.centerLat * Math.PI) / 180)) * 111) / 2;
  return Math.max(5, Math.sqrt(latKm * latKm + lngKm * lngKm));
}

export function getViewerCenterLatLng(viewer: Viewer): { lat: number; lng: number } | null {
  const center = new Cartesian2(
    viewer.canvas.clientWidth / 2,
    viewer.canvas.clientHeight / 2,
  );
  const picked = viewer.scene.pickPosition(center);
  if (!picked) {
    const bounds = getViewBounds(viewer);
    return bounds ? { lat: bounds.centerLat, lng: bounds.centerLng } : null;
  }

  const cartographic = Cartographic.fromCartesian(picked);
  return {
    lat: CesiumMath.toDegrees(cartographic.latitude),
    lng: CesiumMath.toDegrees(cartographic.longitude),
  };
}
