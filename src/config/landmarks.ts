import type { Landmark } from '../types';

export const LANDMARKS: Landmark[] = [
  {
    id: 'pentagon',
    name: 'THE PENTAGON',
    lat: 38.8719,
    lng: -77.0563,
    height: 800,
    osmQuery: '[out:json];way["name"="The Pentagon"](38.86,-77.07,38.88,-77.04);out body;',
  },
  {
    id: 'kremlin',
    name: 'THE KREMLIN',
    lat: 55.7520,
    lng: 37.6175,
    height: 1200,
    osmQuery: '[out:json];relation["name:en"="Moscow Kremlin"](55.74,37.60,55.76,37.63);out body;',
  },
  {
    id: 'forbidden-city',
    name: 'FORBIDDEN CITY',
    lat: 39.9163,
    lng: 116.3972,
    height: 1500,
    osmQuery: '[out:json];way["name:en"="Forbidden City"](39.91,116.39,39.93,116.41);out body;',
  },
  {
    id: 'gchq',
    name: 'GCHQ CHELTENHAM',
    lat: 51.8986,
    lng: -2.1244,
    height: 1000,
    osmQuery: '[out:json];way["name"="GCHQ"](51.89,-2.13,51.91,-2.11);out body;',
  },
  {
    id: 'taj-mahal',
    name: 'TAJ MAHAL',
    lat: 27.1751,
    lng: 78.0421,
    height: 800,
    osmQuery: '[out:json];way["name:en"="Taj Mahal"](27.17,78.04,27.18,78.05);out body;',
  },
];

export const HOTKEY_MAP: Record<string, string> = {
  q: 'pentagon',
  w: 'kremlin',
  e: 'forbidden-city',
  r: 'gchq',
};
