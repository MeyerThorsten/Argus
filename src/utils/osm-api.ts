interface OSMBoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
  centerLat: number;
  centerLng: number;
}

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const TIMEOUT_MS = 3000;

export async function queryOSMBoundingBox(query: string): Promise<OSMBoundingBox | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) return null;

    const data = await response.json();
    const elements = data.elements;

    if (!elements || elements.length === 0) return null;

    // Extract all coordinate points from elements
    let allLats: number[] = [];
    let allLngs: number[] = [];

    for (const el of elements) {
      if (el.bounds) {
        allLats.push(el.bounds.minlat, el.bounds.maxlat);
        allLngs.push(el.bounds.minlon, el.bounds.maxlon);
      } else if (el.lat !== undefined && el.lon !== undefined) {
        allLats.push(el.lat);
        allLngs.push(el.lon);
      } else if (el.geometry) {
        for (const pt of el.geometry) {
          allLats.push(pt.lat);
          allLngs.push(pt.lon);
        }
      }
    }

    if (allLats.length === 0) return null;

    const south = Math.min(...allLats);
    const north = Math.max(...allLats);
    const west = Math.min(...allLngs);
    const east = Math.max(...allLngs);

    return {
      south,
      west,
      north,
      east,
      centerLat: (south + north) / 2,
      centerLng: (west + east) / 2,
    };
  } catch {
    return null;
  }
}
