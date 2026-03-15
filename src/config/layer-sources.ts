export type LayerSourceStatus = 'live' | 'fallback' | 'option' | 'server';

export interface LayerSourceOption {
  id: string;
  name: string;
  status: LayerSourceStatus;
  note?: string;
}

export const LAYER_SOURCE_OPTIONS: Record<string, LayerSourceOption[]> = {
  satellites: [
    { id: 'celestrak', name: 'CelesTrak', status: 'live', note: 'Current satellite TLE feed.' },
  ],
  aircraft: [
    { id: 'opensky', name: 'OpenSky', status: 'live', note: 'Primary live state-vector feed.' },
    { id: 'adsbexchange', name: 'ADS-B Exchange', status: 'server', note: 'Server-backed commercial ADS-B feed.' },
    { id: 'aviationedge', name: 'Aviation Edge', status: 'server', note: 'Server-backed commercial flight-tracking API.' },
  ],
  military: [
    { id: 'adsblol', name: 'adsb.lol', status: 'live', note: 'Open community ADS-B source.' },
    { id: 'adsbexchange', name: 'ADS-B Exchange', status: 'server', note: 'Server-backed commercial military ADS-B feed.' },
    { id: 'opensky', name: 'OpenSky', status: 'option', note: 'Heuristic military filter on OpenSky state vectors.' },
  ],
  seismic: [
    { id: 'usgs', name: 'USGS', status: 'live', note: 'Realtime earthquake feed.' },
  ],
  traffic: [
    { id: 'osm', name: 'OSM Roads', status: 'live', note: 'Geometry-driven animated road traffic.' },
    { id: 'google-routes', name: 'Google Routes', status: 'option', note: 'Live congestion probes from Google Routes.' },
    { id: 'tomtom', name: 'TomTom Traffic', status: 'server', note: 'Server-backed live flow-segment traffic feed.' },
  ],
  cctv: [
    { id: 'nyc-dot', name: 'NYC DOT', status: 'live', note: 'Public NYC DOT traffic cameras with snapshots.' },
    { id: 'usgs-nims', name: 'USGS NIMS', status: 'option', note: 'National camera network at water monitoring sites.' },
    { id: '511ny', name: '511 NY', status: 'server', note: 'Server-backed statewide DOT camera feed.' },
  ],
  airquality: [
    { id: 'google-aq', name: 'Google AQ', status: 'live', note: 'Current sampled air-quality layer.' },
    { id: 'airnow', name: 'AirNow', status: 'option', note: 'North America monitor and forecast network.' },
  ],
  places: [
    { id: 'google-places', name: 'Google Places', status: 'live', note: 'Nearby place search around camera target.' },
    { id: 'osm-overpass', name: 'OSM Overpass', status: 'option', note: 'Open POI fallback for public-interest locations.' },
  ],
  weather: [
    { id: 'open-meteo', name: 'Open-Meteo', status: 'live', note: 'Current free weather feed.' },
    { id: 'nws', name: 'NWS', status: 'option', note: 'Better U.S. public-weather source for alerts/forecasts.' },
  ],
  alerts: [
    { id: 'nws-alerts', name: 'NWS API', status: 'live', note: 'Active U.S. watches, warnings, and advisories.' },
    { id: 'fema-ipaws', name: 'FEMA IPAWS', status: 'option', note: 'Additional CAP/all-hazards backup source.' },
  ],
  eonet: [
    { id: 'nasa-eonet', name: 'NASA EONET', status: 'live', note: 'Curated natural-event metadata feed.' },
  ],
  watercams: [
    { id: 'usgs-nims', name: 'USGS NIMS', status: 'live', note: 'National water-camera metadata and imagery.' },
    { id: 'usgs-water-data', name: 'USGS Water Data', status: 'option', note: 'Broader streamgage and flood-impact ecosystem.' },
  ],
  ships: [
    { id: 'aisstream', name: 'AISStream', status: 'server', note: 'Backend-relayed maritime AIS stream.' },
    { id: 'aishub', name: 'AISHub', status: 'option', note: 'Alternative community vessel feed.' },
  ],
};

export function getLayerSourceOptions(layerId: string): LayerSourceOption[] {
  return LAYER_SOURCE_OPTIONS[layerId] ?? [];
}

export function getLayerSourceOption(layerId: string, sourceId: string | null | undefined): LayerSourceOption | null {
  if (!sourceId) return null;
  return getLayerSourceOptions(layerId).find((option) => option.id === sourceId) ?? null;
}

export function getPrimarySourceLabel(layerId: string): string {
  const options = getLayerSourceOptions(layerId);
  return options[0]?.name ?? 'unknown';
}
