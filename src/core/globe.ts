import * as Cesium from 'cesium';

let viewer: Cesium.Viewer | null = null;

export async function initGlobe(
  container: string,
  config: { googleApiKey: string; cesiumToken: string }
): Promise<Cesium.Viewer> {
  performance.mark('globe-init-start');

  // Set tokens
  Cesium.Ion.defaultAccessToken = config.cesiumToken;
  if (config.googleApiKey) {
    (Cesium as any).GoogleMaps.defaultApiKey = config.googleApiKey;
  }

  viewer = new Cesium.Viewer(container, {
    timeline: false,
    animation: false,
    sceneModePicker: false,
    baseLayerPicker: false,
    navigationHelpButton: false,
    homeButton: false,
    geocoder: false,
    fullscreenButton: false,
    vrButton: false,
    infoBox: false,
    selectionIndicator: false,
    globe: false, // Required for Google 3D Tiles
    skyAtmosphere: new Cesium.SkyAtmosphere(),
    orderIndependentTranslucency: false,
    contextOptions: {
      webgl: {
        alpha: true,
        depth: true,
        stencil: true,
        antialias: true,
        powerPreference: 'high-performance',
      },
    },
  });

  // Dark sky
  viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#0a0a0f');
  viewer.scene.skyBox = undefined as any;
  viewer.scene.sun = undefined as any;
  viewer.scene.moon = undefined as any;

  // Try Google Photorealistic 3D Tiles
  let tilesLoaded = false;

  // First try via Cesium Ion (not region-restricted)
  if (config.cesiumToken) {
    try {
      const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(2275207);
      viewer.scene.primitives.add(tileset);
      console.log('[GLOBE] Google Photorealistic 3D Tiles loaded (via Cesium Ion)');
      tilesLoaded = true;
    } catch {
      console.warn('[GLOBE] Cesium Ion 3D tiles unavailable, trying direct Google API...');
    }
  }

  // Fallback: try direct Google API
  if (!tilesLoaded && config.googleApiKey) {
    try {
      const tileset = await (Cesium as any).createGooglePhotorealistic3DTileset({
        onlyUsingWithGoogleGeocoder: true,
      });
      viewer.scene.primitives.add(tileset);
      console.log('[GLOBE] Google Photorealistic 3D Tiles loaded (direct)');
      tilesLoaded = true;
    } catch (error) {
      console.warn('[GLOBE] Direct Google 3D Tiles also failed:', error);
    }
  }

  // Final fallback: globe with terrain
  if (!tilesLoaded) {
    viewer.scene.globe = new Cesium.Globe(Cesium.Ellipsoid.WGS84);
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0a0a0f');
    try {
      const terrain = await Cesium.CesiumTerrainProvider.fromIonAssetId(1);
      viewer.terrainProvider = terrain;
      console.log('[GLOBE] Cesium World Terrain loaded as fallback');
    } catch {
      console.warn('[GLOBE] Terrain fallback also failed, using ellipsoid');
    }
  }

  // Initial camera: overview of Earth
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(-30, 20, 20000000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
  });

  // Enable FXAA
  viewer.scene.postProcessStages.fxaa.enabled = true;

  performance.mark('globe-init-complete');
  performance.measure('globe-init', 'globe-init-start', 'globe-init-complete');

  const measure = performance.getEntriesByName('globe-init')[0];
  console.log(`[GLOBE] Initialized in ${measure.duration.toFixed(0)}ms`);

  return viewer;
}

export function getViewer(): Cesium.Viewer {
  if (!viewer) throw new Error('Globe not initialized');
  return viewer;
}

export function destroyGlobe(): void {
  if (viewer && !viewer.isDestroyed()) {
    viewer.destroy();
    viewer = null;
  }
}
