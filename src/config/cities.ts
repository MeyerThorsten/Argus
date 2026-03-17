export interface City {
  id: string;
  name: string;
  lat: number;
  lng: number;
  height: number;
}

export const CITIES: City[] = [
  { id: 'austin', name: 'Austin', lat: 30.2672, lng: -97.7431, height: 3000 },
  { id: 'sf', name: 'San Francisco', lat: 37.7749, lng: -122.4194, height: 4000 },
  { id: 'nyc', name: 'New York', lat: 40.7128, lng: -74.0060, height: 5000 },
  { id: 'tokyo', name: 'Tokyo', lat: 35.6762, lng: 139.6503, height: 5000 },
  { id: 'london', name: 'London', lat: 51.5074, lng: -0.1278, height: 4000 },
  { id: 'paris', name: 'Paris', lat: 48.8566, lng: 2.3522, height: 4000 },
  { id: 'dubai', name: 'Dubai', lat: 25.2048, lng: 55.2708, height: 4000 },
  { id: 'dc', name: 'Washington DC', lat: 38.9072, lng: -77.0369, height: 3000 },
  { id: 'munich', name: 'Munich', lat: 48.1351, lng: 11.5820, height: 4000 },
];
