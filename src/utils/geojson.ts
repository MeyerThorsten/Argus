export interface LatLng {
  lat: number;
  lng: number;
}

type CoordinatePair = [number, number];

interface GeoJSONLikeGeometry {
  type: string;
  coordinates: unknown;
}

function isCoordinatePair(value: unknown): value is CoordinatePair {
  return Array.isArray(value)
    && value.length >= 2
    && typeof value[0] === 'number'
    && typeof value[1] === 'number';
}

function flattenPairs(value: unknown, pairs: CoordinatePair[] = []): CoordinatePair[] {
  if (isCoordinatePair(value)) {
    pairs.push([value[0], value[1]]);
    return pairs;
  }

  if (!Array.isArray(value)) return pairs;
  for (const entry of value) {
    flattenPairs(entry, pairs);
  }
  return pairs;
}

function castLine(value: unknown): CoordinatePair[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isCoordinatePair).map((pair) => [pair[0], pair[1]]);
}

export function geometryCentroid(geometry: GeoJSONLikeGeometry | null | undefined): LatLng | null {
  if (!geometry) return null;
  const pairs = flattenPairs(geometry.coordinates);
  if (pairs.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of pairs) {
    sumLng += lng;
    sumLat += lat;
  }

  return {
    lat: sumLat / pairs.length,
    lng: sumLng / pairs.length,
  };
}

export function geometryToLineRings(geometry: GeoJSONLikeGeometry | null | undefined): CoordinatePair[][] {
  if (!geometry) return [];

  switch (geometry.type) {
    case 'LineString':
      return [castLine(geometry.coordinates)];
    case 'MultiLineString':
      return Array.isArray(geometry.coordinates) ? geometry.coordinates.map((line) => castLine(line)).filter((line) => line.length >= 2) : [];
    case 'Polygon':
      return Array.isArray(geometry.coordinates) ? geometry.coordinates.map((ring) => castLine(ring)).filter((ring) => ring.length >= 2) : [];
    case 'MultiPolygon':
      if (!Array.isArray(geometry.coordinates)) return [];
      return geometry.coordinates
        .flatMap((polygon) => Array.isArray(polygon) ? polygon.map((ring) => castLine(ring)) : [])
        .filter((ring) => ring.length >= 2);
    default:
      return [];
  }
}

export function ringToDegreesArray(ring: CoordinatePair[], closeLoop = false): number[] {
  const points = closeLoop && ring.length > 2 ? [...ring, ring[0]] : ring;
  return points.flatMap(([lng, lat]) => [lng, lat]);
}
