import './styles/main.css';
import { loadConfig } from './config';
import { initGlobe } from './core/globe';
import { initCamera, setFlightCallback } from './core/camera';
import { initHotkeys } from './core/hotkeys';
import { initHUD, updateLayerCount } from './ui/hud';
import { LANDMARKS } from './config/landmarks';

// Phase 2: Shaders
import { initShaderPipeline } from './shaders/pipeline';
import { initShaderControls } from './ui/shader-controls';
import { initLocationsBar } from './ui/locations-bar';

// Phase 3: Data Layers
import { initLayerManager, registerLayer, startUpdateLoop, getAllLayers, getLayer } from './layers/layer-manager';
import { initLayerControls } from './ui/layer-controls';
import SatelliteLayer from './layers/satellite-layer';
import AircraftLayer from './layers/aircraft-layer';
import MilitaryLayer from './layers/military-layer';
import SeismicLayer from './layers/seismic-layer';

// Phase 4: Street-Level
import TrafficLayer from './layers/traffic-layer';
import CCTVLayer from './layers/cctv-layer';

// Google Maps API Enhancements
import AirQualityLayer from './layers/air-quality-layer';
import PlacesLayer from './layers/places-layer';
import { initGoogleHUD } from './ui/google-hud';

// Weather
import WeatherLayer from './layers/weather-layer';
import { initWeatherPanel } from './ui/weather-panel';
import NWSAlertsLayer from './layers/nws-alerts-layer';
import EONETLayer from './layers/eonet-layer';
import USGSWaterCamerasLayer from './layers/usgs-water-cameras-layer';
import MaritimeLayer from './layers/maritime-layer';

// Historical Data & Timeline
import { initHistoricalDB } from './utils/historical-db';
import { initTimelinePanel, toggleTimeline } from './ui/timeline-panel';
import type { HistoricalStore, HistoricalSnapshot } from './utils/historical-db';

async function boot(): Promise<void> {
  console.log('%c[ARGUS] Initializing...', 'color: #c8aa64; font-weight: bold; font-size: 14px;');

  const config = loadConfig();
  const overlay = document.getElementById('ui-overlay')!;

  // ── Phase 1: World & Camera ──
  const viewer = await initGlobe('cesium-container', {
    googleApiKey: config.googleMapsApiKey,
    cesiumToken: config.cesiumIonToken,
  });

  initCamera(viewer, LANDMARKS);
  initHUD(overlay);
  initHotkeys();

  setFlightCallback((name) => {
    if (name) {
      console.log(`%c[NAV] Flying to: ${name}`, 'color: #ff6600;');
    }
  });

  // ── Phase 2: Shader Pipeline + Locations ──
  initShaderPipeline(viewer);
  initShaderControls(overlay);
  initLocationsBar(overlay);

  // ── Phase 3: Data Fusion Layers ──
  await initLayerManager(viewer);

  registerLayer(new SatelliteLayer(), 60_000);
  registerLayer(new AircraftLayer(), 60_000); // OpenSky free tier: heavily rate-limited
  registerLayer(new MilitaryLayer(), 15_000);
  registerLayer(new SeismicLayer(), 60_000);

  // ── Phase 4: Street-Level Data ──
  registerLayer(new TrafficLayer(), 0);
  registerLayer(new CCTVLayer(), 60_000);

  // ── Google Maps API Enhanced Layers ──
  registerLayer(new AirQualityLayer(), 300_000); // 5 min
  registerLayer(new PlacesLayer(), 0); // Self-managed via camera events
  registerLayer(new WeatherLayer(), 600_000); // 10 min

  // ── First-pass public intel layers ──
  registerLayer(new NWSAlertsLayer(), 120_000);
  registerLayer(new EONETLayer(), 300_000);
  registerLayer(new USGSWaterCamerasLayer(), 300_000);
  registerLayer(new MaritimeLayer(), 30_000);

  initLayerControls(overlay);
  startUpdateLoop();

  // ── Google Maps API HUD (passive reverse geocoding + elevation) ──
  initGoogleHUD(viewer, overlay);

  // ── Weather Panel ──
  initWeatherPanel(viewer, overlay);

  // ── Historical Data & Timeline ──
  await initHistoricalDB();
  initTimelinePanel(overlay, {
    onTimeChange: (store: HistoricalStore, snapshot: HistoricalSnapshot) => {
      console.log(
        `%c[TIMELINE] Viewing ${store} at ${new Date(snapshot.timestamp).toLocaleString()} (${(snapshot.data as unknown[]).length} entities)`,
        'color: #c8aa64;',
      );
      const layer = getLayer(store === 'satellites' ? 'satellites' : store);
      if (layer?.renderHistorical) {
        layer.renderHistorical(snapshot.data);
      }
    },
    onLiveMode: () => {
      console.log('%c[TIMELINE] Back to LIVE mode', 'color: #00ff88;');
      for (const layer of getAllLayers()) {
        if (layer.resumeLive) layer.resumeLive();
      }
    },
  });

  // T key toggles timeline
  document.addEventListener('keydown', (e) => {
    if (e.key === 't' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
      toggleTimeline();
    }
  });

  // Update HUD layer count periodically
  setInterval(() => {
    const enabled = getAllLayers().filter((l) => l.isEnabled());
    updateLayerCount(enabled.length);
  }, 2000);

  console.log('%c[ARGUS] All systems online. The all-seeing eye is watching.', 'color: #c8aa64; font-weight: bold; font-size: 14px;');
}

boot().catch((err) => {
  console.error('[ARGUS] Boot failed:', err);
  document.body.innerHTML = `
    <div style="color: #ff0044; font-family: monospace; padding: 40px; background: #0a0a0f; height: 100vh;">
      <h1 style="letter-spacing: 0.3em;">SYSTEM FAILURE</h1>
      <pre>${err.message || err}</pre>
      <p style="color: #c8aa64; margin-top: 20px;">Check console for details. Verify API keys in .env file.</p>
    </div>
  `;
});
