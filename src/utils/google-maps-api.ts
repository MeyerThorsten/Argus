// ── Google Maps Platform API Utilities ──
// All functions use the API key from import.meta.env.VITE_GOOGLE_MAPS_API_KEY

const API_KEY = (): string => import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

// ── Cache System ──

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string, ttlMs: number): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > ttlMs) {
    cache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCache<T>(key: string, data: T): void {
  cache.set(key, { data, timestamp: Date.now() });
}

// ── Reverse Geocoding ──

export interface ReverseGeocodeResult {
  formattedAddress: string;
  locality: string;
  country: string;
  neighborhood: string;
  landmark: string;
}

export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const cacheKey = `geocode:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = getCached<ReverseGeocodeResult>(cacheKey, 30_000);
  if (cached) return cached;

  try {
    const key = API_KEY();
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${key}`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json() as {
      status: string;
      results: Array<{
        formatted_address: string;
        address_components: Array<{
          long_name: string;
          types: string[];
        }>;
        types: string[];
      }>;
    };

    if (data.status !== 'OK' || !data.results.length) return null;

    let locality = '';
    let country = '';
    let neighborhood = '';
    let landmark = '';
    const formattedAddress = data.results[0].formatted_address;

    for (const result of data.results) {
      for (const component of result.address_components) {
        if (component.types.includes('locality') && !locality) {
          locality = component.long_name;
        }
        if (component.types.includes('country') && !country) {
          country = component.long_name;
        }
        if (component.types.includes('neighborhood') && !neighborhood) {
          neighborhood = component.long_name;
        }
      }
      if (result.types.includes('point_of_interest') || result.types.includes('establishment')) {
        if (!landmark) {
          landmark = result.formatted_address.split(',')[0];
        }
      }
    }

    const result: ReverseGeocodeResult = { formattedAddress, locality, country, neighborhood, landmark };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[GOOGLE-API] Reverse geocode error:', err);
    return null;
  }
}

// ── Nearby Places (Places API New) ──

export interface NearbyPlace {
  name: string;
  lat: number;
  lng: number;
  types: string[];
  vicinity: string;
}

export async function searchNearbyPlaces(lat: number, lng: number, radius: number): Promise<NearbyPlace[]> {
  const roundedLat = lat.toFixed(3);
  const roundedLng = lng.toFixed(3);
  const cacheKey = `places:${roundedLat},${roundedLng},${radius}`;
  const cached = getCached<NearbyPlace[]>(cacheKey, 60_000);
  if (cached) return cached;

  try {
    const key = API_KEY();
    const url = 'https://places.googleapis.com/v1/places:searchNearby';
    const body = {
      includedTypes: [
        'airport', 'embassy', 'government_office', 'military_base',
        'museum', 'stadium', 'university', 'landmark', 'tourist_attraction',
      ],
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius,
        },
      },
      maxResultCount: 15,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.displayName,places.location,places.types,places.formattedAddress',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) return [];

    const data = await response.json() as {
      places?: Array<{
        displayName?: { text: string };
        location?: { latitude: number; longitude: number };
        types?: string[];
        formattedAddress?: string;
      }>;
    };

    const places: NearbyPlace[] = (data.places ?? []).map((p) => ({
      name: p.displayName?.text ?? 'Unknown',
      lat: p.location?.latitude ?? 0,
      lng: p.location?.longitude ?? 0,
      types: p.types ?? [],
      vicinity: p.formattedAddress ?? '',
    }));

    setCache(cacheKey, places);
    return places;
  } catch (err) {
    console.warn('[GOOGLE-API] Nearby places error:', err);
    return [];
  }
}

// ── Elevation (Open-Meteo — free, CORS-friendly) ──

export async function getElevation(lat: number, lng: number): Promise<number | null> {
  const cacheKey = `elevation:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = getCached<number>(cacheKey, 60_000);
  if (cached !== null) return cached;

  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json() as { elevation?: number[] };
    if (!data.elevation?.length) return null;

    const elevation = data.elevation[0];
    setCache(cacheKey, elevation);
    return elevation;
  } catch (err) {
    console.warn('[ELEVATION] Error:', err);
    return null;
  }
}

// ── Air Quality ──

export interface AirQualityResult {
  aqi: number;
  category: string;
  dominantPollutant: string;
  color: string;
}

function aqiToColor(aqi: number): string {
  if (aqi <= 50) return '#44ff44';   // green
  if (aqi <= 100) return '#ffff00';  // yellow
  if (aqi <= 150) return '#ff8800';  // orange
  if (aqi <= 200) return '#ff0044';  // red
  return '#9900cc';                   // purple
}

function aqiToCategory(aqi: number): string {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for Sensitive Groups';
  if (aqi <= 200) return 'Unhealthy';
  return 'Very Unhealthy';
}

export async function getAirQuality(lat: number, lng: number): Promise<AirQualityResult | null> {
  const cacheKey = `airquality:${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = getCached<AirQualityResult>(cacheKey, 300_000);
  if (cached) return cached;

  try {
    const key = API_KEY();
    const url = `https://airquality.googleapis.com/v1/currentConditions:lookup?key=${key}`;
    const body = {
      location: { latitude: lat, longitude: lng },
      extraComputations: ['DOMINANT_POLLUTANT_CONCENTRATION'],
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) return null;

    const data = await response.json() as {
      indexes?: Array<{
        code: string;
        aqi: number;
        category: string;
        dominantPollutant: string;
        displayName: string;
      }>;
    };

    // Find the Universal AQI index
    const uaqi = data.indexes?.find((idx) => idx.code === 'uaqi');
    if (!uaqi) return null;

    const result: AirQualityResult = {
      aqi: uaqi.aqi,
      category: aqiToCategory(uaqi.aqi),
      dominantPollutant: uaqi.dominantPollutant ?? 'unknown',
      color: aqiToColor(uaqi.aqi),
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[GOOGLE-API] Air quality error:', err);
    return null;
  }
}

// ── Routes / Traffic ──

export interface TrafficResult {
  duration: string;
  durationInTraffic: string;
  trafficLevel: 'free' | 'moderate' | 'heavy' | 'severe';
}

export async function getTrafficConditions(
  originLat: number, originLng: number,
  destLat: number, destLng: number,
): Promise<TrafficResult | null> {
  const cacheKey = `traffic:${originLat.toFixed(3)},${originLng.toFixed(3)}-${destLat.toFixed(3)},${destLng.toFixed(3)}`;
  const cached = getCached<TrafficResult>(cacheKey, 120_000);
  if (cached) return cached;

  try {
    const key = API_KEY();
    const url = 'https://routes.googleapis.com/directions/v2:computeRoutes';
    const body = {
      origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
      destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.duration,routes.staticDuration',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) return null;

    const data = await response.json() as {
      routes?: Array<{
        duration: string;
        staticDuration: string;
      }>;
    };

    if (!data.routes?.length) return null;

    const route = data.routes[0];
    const durationSec = parseInt(route.duration.replace('s', ''), 10);
    const staticSec = parseInt(route.staticDuration.replace('s', ''), 10);

    let trafficLevel: TrafficResult['trafficLevel'] = 'free';
    if (staticSec > 0) {
      const ratio = durationSec / staticSec;
      if (ratio > 1.8) trafficLevel = 'severe';
      else if (ratio > 1.4) trafficLevel = 'heavy';
      else if (ratio > 1.1) trafficLevel = 'moderate';
    }

    const result: TrafficResult = {
      duration: route.duration,
      durationInTraffic: route.duration,
      trafficLevel,
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[GOOGLE-API] Traffic error:', err);
    return null;
  }
}

// ── Solar / Building Insights ──

export interface BuildingInsightsResult {
  roofArea: number;
  maxSunshine: number;
  carbonOffset: number;
}

export async function getBuildingInsights(lat: number, lng: number): Promise<BuildingInsightsResult | null> {
  const cacheKey = `solar:${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = getCached<BuildingInsightsResult>(cacheKey, 600_000);
  if (cached) return cached;

  try {
    const key = API_KEY();
    const url = `https://solar.googleapis.com/v1/buildingInsights:findClosest?location.latitude=${lat}&location.longitude=${lng}&requiredQuality=HIGH&key=${key}`;
    const response = await fetch(url);
    // 404 = no building data at this location (ocean, rural area, etc.) — expected
    if (!response.ok) return null;

    const data = await response.json() as {
      solarPotential?: {
        wholeRoofStats?: { areaMeters2: number };
        maxSunshineHoursPerYear?: number;
        carbonOffsetFactorKgPerMwh?: number;
      };
    };

    const sp = data.solarPotential;
    if (!sp) return null;

    const result: BuildingInsightsResult = {
      roofArea: sp.wholeRoofStats?.areaMeters2 ?? 0,
      maxSunshine: sp.maxSunshineHoursPerYear ?? 0,
      carbonOffset: sp.carbonOffsetFactorKgPerMwh ?? 0,
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[GOOGLE-API] Building insights error:', err);
    return null;
  }
}

// ── Weather (Open-Meteo) ──
// Using Open-Meteo as primary source (free, reliable, no API key needed).
// Can be swapped to Google Weather API when its endpoint format is confirmed.

// WMO Weather Code to condition string mapping
function wmoToCondition(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code <= 3) return 'Partly cloudy';
  if (code <= 48) return 'Fog';
  if (code <= 55) return 'Drizzle';
  if (code <= 57) return 'Freezing drizzle';
  if (code <= 65) return 'Rain';
  if (code <= 67) return 'Freezing rain';
  if (code <= 75) return 'Snow';
  if (code === 77) return 'Snow grains';
  if (code <= 82) return 'Rain showers';
  if (code <= 86) return 'Snow showers';
  if (code === 95) return 'Thunderstorm';
  if (code <= 99) return 'Thunderstorm with hail';
  return 'Unknown';
}

function wmoToIcon(code: number): string {
  if (code === 0) return 'clear';
  if (code <= 3) return 'partly_cloudy';
  if (code <= 48) return 'fog';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'rain_showers';
  if (code <= 86) return 'snow_showers';
  if (code <= 99) return 'thunderstorm';
  return 'unknown';
}

export interface CurrentWeatherResult {
  temperature: number;
  feelsLike: number;
  humidity: number;
  windSpeed: number;
  windDirection: number;
  condition: string;
  icon: string;
  uvIndex: number;
  visibility: number;
  cloudCover: number;
  pressure: number;
}

export async function getCurrentWeather(lat: number, lng: number): Promise<CurrentWeatherResult | null> {
  const cacheKey = `weather:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = getCached<CurrentWeatherResult>(cacheKey, 600_000); // 10 min
  if (cached) return cached;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover,surface_pressure,uv_index,visibility&timezone=auto`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json() as {
      current: {
        temperature_2m: number;
        apparent_temperature: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
        wind_direction_10m: number;
        weather_code: number;
        uv_index: number;
        visibility: number;
        cloud_cover: number;
        surface_pressure: number;
      };
    };

    const c = data.current;
    const result: CurrentWeatherResult = {
      temperature: c.temperature_2m,
      feelsLike: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
      windSpeed: c.wind_speed_10m,
      windDirection: c.wind_direction_10m,
      condition: wmoToCondition(c.weather_code),
      icon: wmoToIcon(c.weather_code),
      uvIndex: c.uv_index,
      visibility: c.visibility,
      cloudCover: c.cloud_cover,
      pressure: c.surface_pressure,
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[WEATHER] Current weather error:', err);
    return null;
  }
}

export interface WeatherForecastDay {
  date: string;
  high: number;
  low: number;
  condition: string;
  precipChance: number;
}

export async function getWeatherForecast(lat: number, lng: number): Promise<WeatherForecastDay[] | null> {
  const cacheKey = `forecast:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = getCached<WeatherForecastDay[]>(cacheKey, 1_800_000); // 30 min
  if (cached) return cached;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&timezone=auto&forecast_days=5`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json() as {
      daily: {
        time: string[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        weather_code: number[];
        precipitation_probability_max: number[];
      };
    };

    const d = data.daily;
    const result: WeatherForecastDay[] = d.time.map((date, i) => ({
      date,
      high: d.temperature_2m_max[i],
      low: d.temperature_2m_min[i],
      condition: wmoToCondition(d.weather_code[i]),
      precipChance: d.precipitation_probability_max[i],
    }));

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    console.warn('[WEATHER] Forecast error:', err);
    return null;
  }
}

// ── Street View ──

export function getStreetViewUrl(
  lat: number, lng: number, heading: number, pitch: number, fov: number,
): string {
  const key = API_KEY();
  return `https://maps.googleapis.com/maps/api/streetview?size=640x480&location=${lat},${lng}&heading=${heading}&pitch=${pitch}&fov=${fov}&key=${key}`;
}
