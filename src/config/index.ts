export interface AppConfig {
  googleMapsApiKey: string;
  cesiumIonToken: string;
  openSkyClientId: string;
  openSkyClientSecret: string;
  adsbApiKey: string;
}

export function loadConfig(): AppConfig {
  return {
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '',
    cesiumIonToken: import.meta.env.VITE_CESIUM_ION_TOKEN || '',
    openSkyClientId: import.meta.env.VITE_OPENSKY_CLIENT_ID || '',
    openSkyClientSecret: import.meta.env.VITE_OPENSKY_CLIENT_SECRET || '',
    adsbApiKey: import.meta.env.VITE_ADSB_API_KEY || '',
  };
}
