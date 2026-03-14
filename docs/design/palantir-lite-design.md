# Palantir-Lite Design Document

## Overview

Palantir-Lite is a browser-based, real-time 3D intelligence dashboard with a classified military/spy-thriller aesthetic. Built as a solo AI-assisted development project, it combines CesiumJS with Google Photorealistic 3D Tiles, custom WebGL post-processing shaders, and multiple real-time data fusion layers to create an immersive geospatial intelligence experience entirely within the browser.

## Design Summary (Meta)

```yaml
design_type: "new_feature"
risk_level: "high"
complexity_level: "high"
complexity_rationale: >
  (1) Requirements span 4 phases with 10+ distinct functional areas including real-time 3D rendering,
  custom shader pipelines, 6+ external API integrations, WebGL particle systems, and CCTV projection.
  ACs require managing satellite orbit states, aircraft position updates, shader parameter states,
  and layer toggle states concurrently.
  (2) Constraints include browser-only execution, handling 7000+ entities without lag, graceful
  degradation across unreliable external APIs, and sequential loading to prevent browser crashes.
main_constraints:
  - "Browser-only execution - no server backend for core features"
  - "Must handle 7,000+ aircraft positions without perceptible lag"
  - "Graceful degradation when data sources are unavailable"
  - "Iterative phased build - each phase confirmed before next"
  - "Solo developer with AI-assisted development"
biggest_risks:
  - "Google 3D Tiles API rate limits or cost escalation at scale"
  - "Browser memory exhaustion from concurrent data layers + 3D tiles"
  - "OpenSky Network deprecating basic auth on 2026-03-18 (imminent)"
  - "CCTV feed availability and projection calibration complexity"
unknowns:
  - "Exact performance ceiling for concurrent shader effects + data layers"
  - "CCTV camera calibration accuracy achievable without server-side processing"
  - "ADS-B Exchange API access terms and reliability"
  - "CelesTrak TLE format transition (6-digit catalog numbers expected ~2026-07)"
```

## Background and Context

### Prerequisite ADRs

Since this is a greenfield project, the following ADRs are embedded as decision records within this design document:

| ADR | Title | Section |
|-----|-------|---------|
| ADR-0001 | CesiumJS vs Three.js for 3D Rendering | Embedded ADR 1 |
| ADR-0002 | Google 3D Tiles Integration Approach | Embedded ADR 2 |
| ADR-0003 | Shader Pipeline Architecture | Embedded ADR 3 |
| ADR-0004 | Data Layer Toggle Architecture | Embedded ADR 4 |
| ADR-0005 | Particle System Performance Strategy | Embedded ADR 5 |
| ADR-0006 | CCTV Projection Approach | Embedded ADR 6 |
| ADR-0007 | Sequential Loading Strategy | Embedded ADR 7 |

No common ADRs exist yet. As the first project artifact, this document establishes baseline decisions.

### Agreement Checklist

#### Scope
- [x] Phase 1: 3D globe with Google Photorealistic Tiles, POI camera system, hotkey navigation
- [x] Phase 2: Custom post-processing shader pipeline (CRT, NVG, FLIR, Cel-shading)
- [x] Phase 3: Real-time data fusion layers (satellites, aircraft, seismic)
- [x] Phase 4: Street-level data (traffic particles, CCTV projection)

#### Non-Scope (Explicitly not changing)
- [x] No server-side backend (all client-side)
- [x] No user authentication or multi-user features
- [x] No persistent data storage or database
- [x] No mobile-specific responsive design (desktop-first)
- [x] No automated data analysis or AI/ML inference

#### Constraints
- [x] Parallel operation: No (sequential phase delivery)
- [x] Backward compatibility: Not applicable (greenfield)
- [x] Performance measurement: Required (7,000+ entities, 60fps target)
- [x] API key management: Client-side environment variables or config
- [x] Budget: Free-tier APIs where possible, Google Maps API key required

#### Applicable Standards
- [x] ES Modules / TypeScript strict mode `[explicit]` - Source: Tech stack specification
- [x] Tailwind CSS utility-first styling `[explicit]` - Source: Tech stack specification
- [x] Dark cyberpunk/military-tech visual aesthetic `[explicit]` - Source: Requirements
- [x] CesiumJS API conventions (PostProcessStage, Entity API) `[explicit]` - Source: CesiumJS docs
- [x] GLSL fragment shader conventions for CesiumJS `[explicit]` - Source: CesiumJS PostProcessStage docs

### Problem to Solve

Create an impressive, visually striking 3D intelligence dashboard that fuses multiple real-time data sources onto a photorealistic 3D globe, providing a "classified ops center" experience entirely within a web browser.

### Current Challenges

- No existing codebase (greenfield project)
- Browser performance limits for concurrent 3D rendering + data visualization
- External API reliability and rate limiting
- Shader development complexity within CesiumJS constraints
- Calibrating 2D CCTV imagery onto 3D geometry

### Requirements

#### Functional Requirements

1. **FR-1**: Render interactive 3D globe with Google Photorealistic 3D Tiles
2. **FR-2**: POI camera system with OSM bounding box queries for landmark centering
3. **FR-3**: Hotkey-driven camera flyTo between global landmarks (Q/W/E/R)
4. **FR-4**: Dark military-tech UI overlay
5. **FR-5**: Toggleable post-processing shader modes (CRT, NVG, FLIR, Cel-shading)
6. **FR-6**: Real-time shader parameter controls (bloom, pixelation, sharpening)
7. **FR-7**: Live satellite visualization from CelesTrak TLE data with orbital paths
8. **FR-8**: Live commercial aircraft positions from OpenSky Network
9. **FR-9**: Military aircraft filtering from ADS-B Exchange with distinct styling
10. **FR-10**: Live seismic activity markers from USGS API
11. **FR-11**: City traffic particle system on OSM road networks
12. **FR-12**: CCTV feed projection onto 3D geometry

#### Non-Functional Requirements

- **Performance**: Maintain 30+ fps with all Phase 1-3 layers active; 60 fps target for Phase 1 alone
- **Scalability**: Handle 7,000+ aircraft entities, 180+ satellite entities concurrently
- **Reliability**: Graceful degradation - each data layer independent; failure of one does not affect others
- **Maintainability**: Modular architecture allowing independent development of each phase
- **Browser Compatibility**: Chrome 120+, Firefox 120+, Edge 120+ (modern WebGL2 support)
- **Memory**: Stay under 2GB browser memory usage with all layers active

## Acceptance Criteria (AC) - EARS Format

### Phase 1: World and Camera System

- [ ] **AC-1.1**: The system shall render Google Photorealistic 3D Tiles on a CesiumJS globe within 5 seconds of page load
- [ ] **AC-1.2**: **When** a POI is selected, the system shall query OpenStreetMap for the landmark bounding box and fly the camera to center on the 3D geometry
- [ ] **AC-1.3**: **When** user presses Q, W, E, or R, the system shall smoothly fly the camera to the corresponding preset landmark within 3 seconds
- [ ] **AC-1.4**: The system shall display a dark military-tech styled UI overlay using Tailwind CSS
- [ ] **AC-1.5**: **While** the camera is flying between landmarks, the system shall disable additional flyTo requests until the current animation completes

### Phase 2: Post-Processing Shaders

- [ ] **AC-2.1**: **When** user selects CRT mode, the system shall apply scanlines, slight curvature distortion, and adjustable pixelation
- [ ] **AC-2.2**: **When** user selects NVG mode, the system shall apply green tint, high contrast, and noise grain
- [ ] **AC-2.3**: **When** user selects FLIR mode, the system shall apply heatmap-style coloring to 3D structures
- [ ] **AC-2.4**: **When** user selects Cel-shading mode, the system shall apply anime/Ghibli-style edge detection and flat shading
- [ ] **AC-2.5**: **When** user adjusts bloom/pixelation/sharpening sliders, the system shall update the visual effect in real-time (within 16ms)
- [ ] **AC-2.6**: **If** multiple shader modes are active, **then** the system shall apply them in a defined pipeline order without visual artifacts
- [ ] **AC-2.7**: The system shall provide a UI control panel to toggle visual modes and adjust parameters

### Phase 3: Data Fusion Layers

- [ ] **AC-3.1**: **When** satellite layer is enabled, the system shall fetch TLE data from CelesTrak and render 180+ satellite positions with orbital paths
- [ ] **AC-3.2**: **When** user clicks a satellite entity, the system shall display NORAD ID and draw the orbital path (geostationary/geosynchronous distinction)
- [ ] **AC-3.3**: **When** commercial flights layer is enabled, the system shall display 7,000+ aircraft positions from OpenSky Network without dropping below 30fps
- [ ] **AC-3.4**: **When** military flights layer is enabled, the system shall display filtered military aircraft in distinct orange color
- [ ] **AC-3.5**: **When** seismic layer is enabled, the system shall display live earthquake data from USGS with glowing markers indicating magnitude
- [ ] **AC-3.6**: **If** an external API is unavailable, **then** the system shall display a status indicator for that layer and continue operating other layers normally
- [ ] **AC-3.7**: **While** data layers are active, the system shall periodically refresh data (satellites: 30s, aircraft: 10s, seismic: 60s)

### Phase 4: Street-Level Data

- [ ] **AC-4.1**: **When** traffic particles are enabled for a city, the system shall first load main/arterial roads, spawn particles, then progressively load secondary roads
- [ ] **AC-4.2**: **If** secondary road loading causes frame rate to drop below 20fps, **then** the system shall pause loading and resume when performance recovers
- [ ] **AC-4.3**: **When** CCTV projection is enabled, the system shall fetch public camera feeds and project the image onto the corresponding 3D geometry
- [ ] **AC-4.4**: The CCTV projection shall update at approximately 1 frame per minute

## Existing Codebase Analysis

### Implementation Path Mapping

| Type | Path | Description |
|------|------|-------------|
| New | `src/index.html` | Main HTML entry point |
| New | `src/main.ts` | Application bootstrap and CesiumJS initialization |
| New | `src/config/` | API keys, landmark presets, layer configuration |
| New | `src/core/globe.ts` | CesiumJS viewer setup and Google 3D Tiles loader |
| New | `src/core/camera.ts` | POI camera system with OSM bounding box queries |
| New | `src/shaders/` | GLSL fragment shaders for post-processing |
| New | `src/shaders/pipeline.ts` | Shader pipeline manager (PostProcessStageComposite) |
| New | `src/layers/` | Data layer modules (satellites, aircraft, seismic, traffic) |
| New | `src/layers/layer-manager.ts` | Toggle and lifecycle management for all data layers |
| New | `src/ui/` | Tailwind CSS UI components (control panel, HUD, status) |
| New | `src/utils/` | Shared utilities (API fetchers, math helpers, throttle) |
| New | `src/types/` | TypeScript type definitions |

### Integration Points (New Project)

- **CesiumJS Viewer**: Central integration hub - all components attach to the Cesium.Viewer instance
- **Google Maps Tile API**: Integrated via `Cesium.createGooglePhotorealistic3DTileset()`
- **External APIs**: Each data layer independently fetches and renders via CesiumJS Entity/Primitive APIs

### Code Inspection Evidence

| File/Function | Relevance |
|---------------|-----------|
| CesiumJS `PostProcessStage` API docs | Pattern reference for shader pipeline |
| CesiumJS `createGooglePhotorealistic3DTileset()` | Integration point for 3D tiles |
| satellite.js library (npm) | Pattern reference for TLE propagation |
| CesiumJS `Entity` and `PointPrimitiveCollection` APIs | Pattern reference for data layer rendering |
| OSM Nominatim/Overpass API docs | Integration point for POI bounding boxes |

### Similar Functionality Search

No existing codebase - greenfield project. No similar functionality to evaluate.

**Decision**: New implementation for all components.

## Design

### Change Impact Map

```yaml
Change Target: Entire application (greenfield)
Direct Impact:
  - All new files in src/ directory
  - Package configuration (package.json, tsconfig.json, tailwind.config.js)
  - Build tooling (Vite or similar bundler)
Indirect Impact:
  - Browser memory and GPU utilization
  - Google Maps API usage/billing
  - External API rate limit consumption
No Ripple Effect:
  - No existing systems affected (greenfield)
```

### Architecture Overview

```mermaid
graph TB
    subgraph Browser
        HTML[index.html] --> Main[main.ts]
        Main --> Globe[Globe Module]
        Main --> Camera[Camera Module]
        Main --> ShaderPipeline[Shader Pipeline]
        Main --> LayerManager[Layer Manager]
        Main --> UI[UI Module]

        Globe --> CesiumViewer[Cesium.Viewer]
        Globe --> Google3DTiles[Google 3D Tileset]

        Camera --> OSMQuery[OSM Nominatim/Overpass]
        Camera --> CesiumViewer

        ShaderPipeline --> CRTShader[CRT PostProcessStage]
        ShaderPipeline --> NVGShader[NVG PostProcessStage]
        ShaderPipeline --> FLIRShader[FLIR PostProcessStage]
        ShaderPipeline --> CelShader[Cel PostProcessStage]
        ShaderPipeline --> CesiumViewer

        LayerManager --> SatelliteLayer[Satellite Layer]
        LayerManager --> AircraftLayer[Aircraft Layer]
        LayerManager --> MilitaryLayer[Military Layer]
        LayerManager --> SeismicLayer[Seismic Layer]
        LayerManager --> TrafficLayer[Traffic Particle Layer]
        LayerManager --> CCTVLayer[CCTV Projection Layer]

        SatelliteLayer --> CelesTrak[CelesTrak API]
        AircraftLayer --> OpenSky[OpenSky API]
        MilitaryLayer --> ADSB[ADS-B Exchange API]
        SeismicLayer --> USGS[USGS API]
        TrafficLayer --> OSMRoads[OSM Overpass API]
        CCTVLayer --> CCTVFeeds[Public CCTV Feeds]

        UI --> ControlPanel[Shader Controls]
        UI --> LayerToggles[Layer Toggles]
        UI --> HUD[HUD Overlay]
        UI --> StatusBar[Data Status Bar]
    end
```

### Data Flow

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Main
    participant Globe
    participant Camera
    participant Shaders
    participant LayerMgr
    participant ExternalAPIs

    User->>Main: Page Load
    Main->>Globe: Initialize Cesium Viewer
    Globe->>ExternalAPIs: Load Google 3D Tiles
    Globe-->>Main: Viewer Ready
    Main->>Camera: Initialize POI System
    Main->>Shaders: Initialize Pipeline (disabled)
    Main->>LayerMgr: Initialize Layers (disabled)
    Main->>UI: Render Controls

    User->>UI: Press Hotkey (Q/W/E/R)
    UI->>Camera: flyToLandmark(id)
    Camera->>ExternalAPIs: Query OSM Bounding Box
    ExternalAPIs-->>Camera: BBox Response
    Camera->>Globe: camera.flyTo(destination)

    User->>UI: Toggle Shader Mode
    UI->>Shaders: enableMode('nvg')
    Shaders->>Globe: Add PostProcessStage

    User->>UI: Enable Data Layer
    UI->>LayerMgr: toggleLayer('satellites')
    LayerMgr->>ExternalAPIs: Fetch TLE Data
    ExternalAPIs-->>LayerMgr: TLE Response
    LayerMgr->>Globe: Add Entities/Primitives

    loop Refresh Interval
        LayerMgr->>ExternalAPIs: Fetch Updated Data
        ExternalAPIs-->>LayerMgr: Updated Data
        LayerMgr->>Globe: Update Entities
    end
```

### Integration Point Map

```yaml
Integration Point 1:
  Existing Component: CesiumJS Viewer (Cesium.Viewer)
  Integration Method: Constructor initialization with container element
  Impact Level: High (Core rendering foundation)
  Required Test Coverage: Viewer initializes, renders globe, responds to camera commands

Integration Point 2:
  Existing Component: Google Maps Tile API
  Integration Method: Cesium.createGooglePhotorealistic3DTileset() with API key
  Impact Level: High (Visual foundation)
  Required Test Coverage: Tiles load, attribution displayed, fallback to basic imagery

Integration Point 3:
  Existing Component: CesiumJS PostProcessStageCollection
  Integration Method: viewer.scene.postProcessStages.add()
  Impact Level: Medium (Visual enhancement)
  Required Test Coverage: Shaders compile, toggle on/off, uniform updates work

Integration Point 4:
  Existing Component: CesiumJS Entity/Primitive collections
  Integration Method: viewer.entities.add() and viewer.scene.primitives.add()
  Impact Level: Medium (Data visualization)
  Required Test Coverage: Entities render at correct positions, update on data refresh

Integration Point 5:
  Existing Component: External REST APIs (OpenSky, USGS, CelesTrak)
  Integration Method: fetch() with error handling and retry logic
  Impact Level: Medium (Data sourcing)
  Required Test Coverage: Fetch succeeds, rate limit handling, graceful degradation
```

### Main Components

#### Component 1: Globe Module (`src/core/globe.ts`)

- **Responsibility**: Initialize and manage the CesiumJS Viewer instance with Google Photorealistic 3D Tiles
- **Interface**:
  ```typescript
  interface GlobeModule {
    init(container: HTMLElement, apiKey: string): Promise<Cesium.Viewer>;
    getViewer(): Cesium.Viewer;
    destroy(): void;
  }
  ```
- **Dependencies**: CesiumJS, Google Maps Tile API key

#### Component 2: Camera Module (`src/core/camera.ts`)

- **Responsibility**: POI-based camera navigation with OSM bounding box lookups and smooth flyTo animations
- **Interface**:
  ```typescript
  interface CameraModule {
    init(viewer: Cesium.Viewer, landmarks: LandmarkConfig[]): void;
    flyToLandmark(id: string): Promise<void>;
    flyToCoordinates(lat: number, lng: number, height?: number): Promise<void>;
    isFlying(): boolean;
    registerHotkeys(mapping: Record<string, string>): void;
  }

  interface LandmarkConfig {
    id: string;
    name: string;
    lat: number;
    lng: number;
    osmQuery?: string;  // Overpass query for 3D bounding box
    defaultHeight: number;
    heading?: number;
    pitch?: number;
  }
  ```
- **Dependencies**: CesiumJS Viewer, OSM Nominatim/Overpass API

#### Component 3: Shader Pipeline (`src/shaders/pipeline.ts`)

- **Responsibility**: Manage post-processing shader chain, handle mode toggling and parameter updates
- **Interface**:
  ```typescript
  type ShaderMode = 'crt' | 'nvg' | 'flir' | 'cel' | 'none';

  interface ShaderPipeline {
    init(viewer: Cesium.Viewer): void;
    setMode(mode: ShaderMode): void;
    getActiveMode(): ShaderMode;
    setParameter(name: string, value: number): void;
    getParameters(): Record<string, number>;
    getAvailableModes(): ShaderMode[];
  }

  interface ShaderParameters {
    bloom: number;       // 0.0 - 2.0
    pixelation: number;  // 1.0 - 16.0
    sharpening: number;  // 0.0 - 2.0
    scanlineIntensity?: number;
    noiseIntensity?: number;
    curvature?: number;
  }
  ```
- **Dependencies**: CesiumJS PostProcessStage API

#### Component 4: Layer Manager (`src/layers/layer-manager.ts`)

- **Responsibility**: Lifecycle management for all data layers - toggle, refresh, error handling
- **Interface**:
  ```typescript
  type LayerId = 'satellites' | 'commercial-flights' | 'military-flights' | 'seismic' | 'traffic' | 'cctv';

  interface LayerManager {
    init(viewer: Cesium.Viewer): void;
    toggleLayer(id: LayerId, enabled: boolean): Promise<void>;
    getLayerStatus(id: LayerId): LayerStatus;
    getAllStatuses(): Record<LayerId, LayerStatus>;
    refreshLayer(id: LayerId): Promise<void>;
    destroy(): void;
  }

  interface LayerStatus {
    enabled: boolean;
    loading: boolean;
    error: string | null;
    entityCount: number;
    lastUpdated: Date | null;
  }

  interface DataLayer {
    id: LayerId;
    init(viewer: Cesium.Viewer): void;
    enable(): Promise<void>;
    disable(): void;
    refresh(): Promise<void>;
    getStatus(): LayerStatus;
    destroy(): void;
  }
  ```
- **Dependencies**: CesiumJS Viewer, individual layer implementations

#### Component 5: Individual Data Layers

Each layer implements the `DataLayer` interface:

**Satellite Layer** (`src/layers/satellite-layer.ts`)
- Fetches TLE data from CelesTrak
- Uses satellite.js for orbital propagation
- Renders satellites as point primitives with click handlers for orbital path display
- Refresh interval: 30 seconds

**Aircraft Layer** (`src/layers/aircraft-layer.ts`)
- Fetches state vectors from OpenSky Network API (OAuth2 flow required as of 2026-03-18)
- Renders 7,000+ aircraft as billboards using PointPrimitiveCollection for performance
- Refresh interval: 10 seconds

**Military Aircraft Layer** (`src/layers/military-layer.ts`)
- Fetches from ADS-B Exchange API
- Filters by military ICAO type codes
- Renders in distinct orange color
- Refresh interval: 10 seconds

**Seismic Layer** (`src/layers/seismic-layer.ts`)
- Fetches from USGS Earthquake API (GeoJSON feed)
- Renders as glowing markers with size proportional to magnitude
- Refresh interval: 60 seconds

**Traffic Particle Layer** (`src/layers/traffic-layer.ts`)
- Queries OSM Overpass for road network geometry
- Implements sequential loading (arterials first, then secondary)
- WebGL particle system for moving traffic dots
- Frame rate monitoring with adaptive loading

**CCTV Projection Layer** (`src/layers/cctv-layer.ts`)
- Fetches public CCTV feed frames
- Projects onto 3D geometry via calibration shader
- Update interval: ~60 seconds per frame

#### Component 6: UI Module (`src/ui/`)

- **Responsibility**: Dark military-tech themed control panels, HUD overlay, status indicators
- **Sub-components**:
  - `control-panel.ts`: Shader mode toggles and parameter sliders
  - `layer-toggles.ts`: Data layer enable/disable with status indicators
  - `hud.ts`: Heads-up display overlay (compass, coordinates, altitude)
  - `status-bar.ts`: API status, entity counts, FPS counter
- **Dependencies**: Tailwind CSS, LayerManager, ShaderPipeline

### Data Representation Decision

| Criterion | Assessment | Reason |
|-----------|-----------|--------|
| Semantic Fit | N/A | Greenfield - no existing structures |
| Responsibility Fit | N/A | All new bounded contexts |
| Lifecycle Fit | N/A | No existing lifecycles |
| Boundary/Interop Cost | Low | Each layer manages its own data independently |

**Decision**: New structures for all components - justified by greenfield project with no existing structures to evaluate for reuse.

### Contract Definitions

```typescript
// src/types/index.ts

// === API Response Types ===

interface OpenSkyStateVector {
  icao24: string;
  callsign: string | null;
  origin_country: string;
  time_position: number | null;
  last_contact: number;
  longitude: number | null;
  latitude: number | null;
  baro_altitude: number | null;
  on_ground: boolean;
  velocity: number | null;
  true_track: number | null;
  vertical_rate: number | null;
  geo_altitude: number | null;
  squawk: string | null;
  spi: boolean;
  position_source: number;
}

interface USGSFeature {
  type: 'Feature';
  properties: {
    mag: number;
    place: string;
    time: number;
    url: string;
    type: string;
    title: string;
  };
  geometry: {
    type: 'Point';
    coordinates: [number, number, number]; // [lng, lat, depth]
  };
}

interface TLEData {
  name: string;
  line1: string;
  line2: string;
  noradId: number;
}

// === Internal Types ===

interface AppConfig {
  googleMapsApiKey: string;
  openSkyClientId?: string;
  openSkyClientSecret?: string;
  adsbApiKey?: string;
  landmarks: LandmarkConfig[];
  refreshIntervals: {
    satellites: number;   // ms
    aircraft: number;     // ms
    seismic: number;      // ms
    cctv: number;         // ms
  };
}
```

### Data Contract

#### Globe Module

```yaml
Input:
  Type: HTMLElement (container), string (API key)
  Preconditions: Container must be in DOM, API key must be valid
  Validation: Check container exists, API key non-empty

Output:
  Type: Cesium.Viewer instance
  Guarantees: Viewer is initialized with 3D Tiles loaded
  On Error: Throws with descriptive message if tiles fail to load

Invariants:
  - Single Viewer instance per application lifecycle
  - Google attribution always visible
```

#### Layer Manager

```yaml
Input:
  Type: LayerId, boolean (toggle state)
  Preconditions: LayerManager.init() called with valid Viewer
  Validation: LayerId must be a known layer type

Output:
  Type: Promise<void> (toggle), LayerStatus (status query)
  Guarantees: Layer state is consistent - enabled layers are fetching data
  On Error: Sets layer error status, does not throw - other layers unaffected

Invariants:
  - Each layer operates independently
  - Failed layers do not cascade to other layers
  - Entity counts reflect actual rendered entities
```

#### Shader Pipeline

```yaml
Input:
  Type: ShaderMode (mode selection), string+number (parameter update)
  Preconditions: Pipeline.init() called with valid Viewer
  Validation: Mode must be known, parameter values clamped to valid ranges

Output:
  Type: void (mode set), ShaderParameters (query)
  Guarantees: Active shader reflects current mode, parameters update within one frame
  On Error: Falls back to 'none' mode if shader compilation fails

Invariants:
  - Exactly one mode active at a time (or 'none')
  - Parameter values always within defined ranges
  - Shader compilation errors logged but do not crash application
```

### State Transitions and Invariants

```yaml
State Definition:
  - Camera States: idle | flying | locked
  - Layer States: disabled | loading | active | error | refreshing
  - Shader States: none | crt | nvg | flir | cel

State Transitions:
  Camera:
    idle → [flyToLandmark] → flying
    flying → [animation complete] → idle
    flying → [user interrupt] → idle

  Layer:
    disabled → [toggle on] → loading
    loading → [data received] → active
    loading → [fetch failed] → error
    active → [refresh interval] → refreshing
    refreshing → [data received] → active
    refreshing → [fetch failed] → active (keep stale data)
    active → [toggle off] → disabled
    error → [retry / toggle off] → loading / disabled

  Shader:
    none → [setMode('crt')] → crt
    crt → [setMode('nvg')] → nvg
    any → [setMode('none')] → none

System Invariants:
  - Only one camera flyTo animation at a time
  - Layer failures are isolated - never cascade
  - Shader mode transitions are atomic (no intermediate visual states)
  - Total entity count across all layers monitored for memory budget
```

### Integration Boundary Contracts

```yaml
Boundary: Main → Globe
  Input: HTMLElement container, API key string
  Output: Cesium.Viewer instance (async)
  On Error: Throw initialization error with context

Boundary: Globe → Google 3D Tiles API
  Input: API key via createGooglePhotorealistic3DTileset()
  Output: Cesium3DTileset added to scene (async)
  On Error: Log error, fall back to basic CesiumJS imagery

Boundary: Camera → OSM Overpass API
  Input: HTTP GET with Overpass QL query for landmark bounding box
  Output: JSON with way/relation geometry (sync HTTP response)
  On Error: Fall back to lat/lng + default height (no bounding box)

Boundary: LayerManager → Each DataLayer
  Input: enable()/disable()/refresh() method calls
  Output: Updated entities on Cesium Viewer (async)
  On Error: Set error status on layer, continue other layers

Boundary: DataLayer → External APIs
  Input: HTTP fetch with appropriate auth/params
  Output: JSON response with position/state data (async)
  On Error: Return cached data if available, set error status

Boundary: UI → ShaderPipeline
  Input: Mode selection string, parameter name+value
  Output: Visual update on next frame (sync)
  On Error: Revert to 'none' mode, show error indicator
```

### Error Handling

| Error Category | Handling Strategy | User Feedback |
|---------------|-------------------|---------------|
| Google 3D Tiles load failure | Fall back to CesiumJS default imagery | Warning banner: "3D Tiles unavailable" |
| External API fetch failure | Retry 3 times with exponential backoff, then set error state | Layer status indicator turns red |
| API rate limit exceeded | Increase refresh interval, show cooldown timer | "Rate limited - slower updates" |
| Shader compilation failure | Fall back to 'none' mode, log GLSL error | "Shader unavailable" toast |
| WebGL context lost | Attempt context restoration, reload viewer if needed | "Recovering 3D view..." overlay |
| Browser memory pressure | Disable lowest-priority layers progressively | "Reducing layers for performance" |
| OSM query timeout | Use fallback lat/lng coordinates | Camera still flies, just less precise centering |

### Logging and Monitoring

- **FPS Counter**: Continuous display in status bar using `requestAnimationFrame` timing
- **Entity Count**: Per-layer entity counts in status bar
- **API Status**: Green/yellow/red indicators per external API
- **Memory Usage**: `performance.memory` (Chrome) monitoring with threshold alerts
- **Console Logging**: Structured logs with `[MODULE]` prefixes for debugging
- **Performance Marks**: `performance.mark()` / `performance.measure()` for critical operations

## Embedded Architecture Decision Records

### ADR-0001: CesiumJS vs Three.js for 3D Rendering

**Status**: Proposed

**Context**: Need a WebGL-based 3D rendering engine for a geospatial intelligence dashboard with photorealistic 3D tiles, globe rendering, and geospatial entity placement.

**Options Considered**:

1. **Three.js**
   - Pros: Larger community, more tutorials, flexible general-purpose 3D, lighter weight
   - Cons: No native globe/geospatial support, manual 3D Tiles loading required, no built-in coordinate system for lat/lng, would need significant custom code for geospatial features
   - Effort: 15+ days for geospatial foundation alone

2. **deck.gl**
   - Pros: Strong data visualization focus, good performance for large datasets, React integration
   - Cons: Less mature 3D Tiles support, limited post-processing shader pipeline, opinionated architecture
   - Effort: 10 days

3. **CesiumJS (Selected)**
   - Pros: Native 3D Tiles support via `createGooglePhotorealistic3DTileset()`, built-in globe with WGS84 coordinates, PostProcessStage API for custom shaders, Entity API for geospatial objects, active development (v1.130+ with imagery draping), satellite.js ecosystem compatibility
   - Cons: Larger bundle size (~5MB), steeper initial learning curve, shader system more constrained than raw WebGL
   - Effort: 5 days for globe foundation

**Decision**: CesiumJS selected. The native support for Google Photorealistic 3D Tiles, built-in geospatial coordinate system, and PostProcessStage API for custom shaders provides the best foundation for this project. The trade-off of larger bundle size is acceptable given the data-heavy nature of the application.

| Evaluation Axis | Three.js | deck.gl | CesiumJS |
|-----------------|----------|---------|----------|
| 3D Tiles Support | Manual | Partial | Native |
| Globe/Geospatial | None | Good | Excellent |
| Shader Pipeline | Full WebGL | Limited | PostProcessStage |
| Entity Management | Manual | Built-in | Built-in |
| Community Size | Very Large | Medium | Medium |
| Bundle Size | ~600KB | ~1MB | ~5MB |
| Time to Globe | 15+ days | 5 days | 2 days |

### ADR-0002: Google 3D Tiles Integration Approach

**Status**: Proposed

**Context**: Need photorealistic 3D globe rendering. Google Photorealistic 3D Tiles provides the highest quality available.

**Options Considered**:

1. **Cesium Ion hosted tiles**
   - Pros: Cesium-native, potentially better performance, single vendor
   - Cons: Cesium Ion account required, monthly cost, less coverage than Google
   - Effort: 1 day

2. **MapTiler 3D tiles**
   - Pros: Open-source friendly, good pricing
   - Cons: Lower quality photorealistic coverage, less mature
   - Effort: 2 days

3. **Google Maps Tile API via CesiumJS (Selected)**
   - Pros: Best photorealistic quality and global coverage, native CesiumJS integration via `createGooglePhotorealistic3DTileset()`, well-documented, Google-scale infrastructure
   - Cons: Requires Google Cloud API key, usage-based pricing, Google attribution requirement
   - Effort: 0.5 days

**Decision**: Google Maps Tile API via CesiumJS helper function. Provides the highest visual quality with minimal integration effort. The `createGooglePhotorealistic3DTileset()` function handles all complexity including attribution.

### ADR-0003: Shader Pipeline Architecture

**Status**: Proposed

**Context**: Need toggleable post-processing visual effects (CRT, NVG, FLIR, Cel-shading) with real-time parameter controls.

**Options Considered**:

1. **Raw WebGL overlay canvas**
   - Pros: Full WebGL control, any shader possible
   - Cons: Must composite with CesiumJS output manually, sync issues, complex blending
   - Effort: 10 days

2. **CesiumJS CustomShader on tileset**
   - Pros: Per-model shading, material-level control
   - Cons: Only affects 3D Tiles, not the whole scene; limited to model rendering pipeline
   - Effort: 5 days

3. **CesiumJS PostProcessStage pipeline (Selected)**
   - Pros: Native CesiumJS integration, applies to entire rendered scene, supports custom GLSL fragment shaders, composable via PostProcessStageComposite, uniform updates per frame, built-in bloom/FXAA available
   - Cons: Fragment-shader-only (no vertex shader), limited to screen-space effects, GLSL must use CesiumJS conventions (colorTexture, depthTexture, v_textureCoordinates)
   - Effort: 3 days per shader

**Decision**: CesiumJS PostProcessStage pipeline. Each visual mode is a separate PostProcessStage with its own GLSL fragment shader. A pipeline manager wraps PostProcessStageComposite to handle mode switching and parameter updates. This integrates natively with the CesiumJS rendering loop.

**Implementation Guidance**:
- Each shader mode is a self-contained GLSL fragment shader file
- Pipeline manager uses PostProcessStageComposite for ordered composition
- Uniforms exposed as parameters map to UI slider values
- Built-in effects (bloom, FXAA) from PostProcessStageLibrary are composed alongside custom stages

### ADR-0004: Data Layer Toggle Architecture

**Status**: Proposed

**Context**: Need to independently toggle 6+ real-time data layers, each with different APIs, refresh rates, and rendering strategies.

**Options Considered**:

1. **Monolithic data manager**
   - Pros: Single point of control, simpler initial implementation
   - Cons: Layer coupling, single failure point, hard to add new layers
   - Effort: 3 days

2. **Event-bus driven layers**
   - Pros: Fully decoupled, extensible
   - Cons: Over-engineering for solo project, debugging complexity, event ordering issues
   - Effort: 5 days

3. **Interface-based layer plugins with central manager (Selected)**
   - Pros: Each layer implements DataLayer interface, LayerManager handles lifecycle, layers are independent, easy to add new layers, failure isolation built-in
   - Cons: Slightly more boilerplate than monolithic approach
   - Effort: 2 days for manager + 2 days per layer

**Decision**: Interface-based plugin architecture. Each data layer implements a common `DataLayer` interface. The `LayerManager` handles lifecycle (init, enable, disable, refresh, destroy) and status tracking. Layers manage their own CesiumJS entities and API communication.

**Implementation Guidance**:
- Use dependency injection - layers receive Viewer instance
- Each layer owns its entity collection (add on enable, remove on disable)
- Refresh timers managed by LayerManager, not individual layers
- Error states per-layer with no cross-layer contamination

### ADR-0005: Particle System Performance Strategy

**Status**: Proposed

**Context**: Need to render thousands of moving traffic particles on city road networks without crashing the browser.

**Options Considered**:

1. **CesiumJS Entity-per-particle**
   - Pros: Simple API, built-in picking
   - Cons: Extremely slow at scale (Entity overhead per particle), unsuitable for thousands
   - Effort: 1 day (but unusable)

2. **CesiumJS PointPrimitiveCollection**
   - Pros: Much better performance than Entities, native CesiumJS, GPU-batched
   - Cons: Limited per-point animation control, still has overhead per update
   - Effort: 3 days

3. **Custom WebGL particle system with transform feedback (Selected)**
   - Pros: GPU-driven animation (no CPU per-particle updates), handles 100K+ particles, road path data as texture, minimal CPU overhead per frame
   - Cons: Complex implementation, requires WebGL2, must integrate with CesiumJS rendering
   - Effort: 7 days

**Decision**: Custom WebGL particle system using transform feedback for GPU-driven particle animation. Road network geometry is uploaded as buffer data, particle positions are updated entirely on the GPU. This is the only approach that can handle city-scale traffic simulation without frame drops.

**Implementation Guidance**:
- Use WebGL2 transform feedback for GPU-side particle position updates
- Road segments encoded as line strip buffers
- Particle spawn positions randomized along road segments
- Integrate with CesiumJS via custom Primitive that hooks into the render loop

### ADR-0006: CCTV Projection Approach

**Status**: Proposed

**Context**: Need to project 2D CCTV camera frames onto 3D building/street geometry.

**Options Considered**:

1. **Billboard overlay at camera location**
   - Pros: Simple, reliable, no calibration needed
   - Cons: Flat image in 3D space, no geometric projection, looks unrealistic
   - Effort: 1 day

2. **Pre-calibrated projective texture mapping (Selected)**
   - Pros: Projects image onto 3D geometry using camera intrinsics/extrinsics, visually convincing, uses CustomShader on local geometry
   - Cons: Requires manual calibration per camera, limited to cameras with known positions/orientations
   - Effort: 5 days

3. **Neural radiance field reconstruction**
   - Pros: Most realistic, automatic calibration possible
   - Cons: Requires GPU compute (not browser-feasible), extremely complex, research-grade
   - Effort: 30+ days

**Decision**: Pre-calibrated projective texture mapping. For each CCTV camera, store position, orientation, and approximate field-of-view. Use a CesiumJS CustomShader to project the fetched image as a texture onto the corresponding 3D geometry. Manual calibration is acceptable given the limited number of cameras.

**Implementation Guidance**:
- Store camera calibration data (position, orientation, FOV) in configuration
- Fetch CCTV frames as textures at ~1/minute intervals
- Use projective texturing in CustomShader applied to local 3D Tiles
- Start with 2-3 well-known public cameras for proof of concept

### ADR-0007: Sequential Loading Strategy

**Status**: Proposed

**Context**: Loading full city road networks and spawning particles simultaneously crashes browsers due to memory and compute spikes.

**Options Considered**:

1. **Load everything at once with web workers**
   - Pros: Potentially faster total time, parallel processing
   - Cons: Memory spike still occurs, web workers cannot access WebGL context, still causes jank
   - Effort: 3 days

2. **Viewport-based lazy loading**
   - Pros: Only loads visible area, good memory management
   - Cons: Visible pop-in when panning, complex LOD management, still loads all road types at once
   - Effort: 5 days

3. **Priority-based sequential loading with frame budget (Selected)**
   - Pros: Predictable memory growth, user sees main roads first (most impactful), automatic throttling based on frame rate, progressive enhancement
   - Cons: Slower total load time, more complex loading state machine
   - Effort: 4 days

**Decision**: Priority-based sequential loading with frame budget monitoring. Load arterial/main roads first, render and spawn particles, then progressively load secondary roads only when frame rate is above threshold (20fps). This prevents browser crashes while delivering visual results quickly.

**Implementation Guidance**:
- Classify OSM roads by highway tag (motorway/trunk/primary first, then secondary/tertiary)
- Use requestIdleCallback or frame budget checks between loading batches
- Monitor performance.now() delta per frame; pause loading if > 50ms
- Provide visual loading progress indicator per road tier

## Implementation Plan

### Implementation Approach

**Selected Approach**: Vertical Slice (Feature-driven) across 4 sequential phases

**Selection Reason**: Each phase delivers a complete, demonstrable feature set. Phase dependencies are linear (Phase 2 requires Phase 1's viewer, Phase 3 requires Phase 1's viewer, Phase 4 requires Phase 1's viewer + Phase 3 patterns). Solo developer benefits from seeing complete features early, validating each before investing in the next. This aligns with the stated requirement of "Phase 1 confirmed working before Phase 2."

### Technical Dependencies and Implementation Order

#### Phase 1: The World and Camera System (Foundation)

1. **Project Scaffolding**
   - Technical Reason: Build tooling, TypeScript config, Tailwind setup required before any code
   - Dependent Elements: All subsequent work
   - Verification: L3 - Project builds and serves

2. **Globe Module**
   - Technical Reason: CesiumJS Viewer is the dependency for all visual components
   - Dependent Elements: Camera, Shaders, Layers, UI
   - Verification: L1 - 3D globe renders with photorealistic tiles

3. **Camera Module**
   - Technical Reason: Requires Viewer; enables landmark navigation for demo/testing
   - Dependent Elements: UI hotkey bindings
   - Verification: L1 - Q/W/E/R keys fly to landmarks with OSM bounding box centering

4. **UI Foundation (HUD + Dark Theme)**
   - Technical Reason: Requires Viewer for overlay; establishes visual identity
   - Dependent Elements: Phase 2 control panels, Phase 3 layer toggles
   - Verification: L1 - Dark military-tech overlay visible on globe

#### Phase 2: Post-Processing Shaders

5. **Shader Pipeline Manager**
   - Technical Reason: Requires Viewer; establishes framework for all shaders
   - Dependent Elements: Individual shader modes
   - Verification: L2 - Pipeline initializes, mode switching works

6. **Individual Shader Modes (CRT, NVG, FLIR, Cel)**
   - Technical Reason: Requires pipeline manager
   - Dependent Elements: None (independent of each other)
   - Verification: L1 - Each shader visually transforms the scene

7. **Shader Control Panel UI**
   - Technical Reason: Requires pipeline manager + UI foundation
   - Dependent Elements: None
   - Verification: L1 - Sliders update shader parameters in real-time

#### Phase 3: Data Fusion Layers

8. **Layer Manager**
   - Technical Reason: Requires Viewer; establishes pattern for all data layers
   - Dependent Elements: All individual layers
   - Verification: L2 - Manager lifecycle works (init, toggle, refresh, destroy)

9. **Satellite Layer**
   - Technical Reason: Requires Layer Manager; simplest external API (static TLE files)
   - Dependent Elements: None
   - Verification: L1 - Satellites visible on globe with orbital paths on click

10. **Commercial Aircraft Layer**
    - Technical Reason: Requires Layer Manager; highest entity count (performance validation)
    - Dependent Elements: None
    - Verification: L1 - 7,000+ aircraft rendered at 30+ fps

11. **Military Aircraft Layer**
    - Technical Reason: Requires Layer Manager; similar pattern to commercial aircraft
    - Dependent Elements: None
    - Verification: L1 - Filtered military aircraft in orange

12. **Seismic Layer**
    - Technical Reason: Requires Layer Manager; simplest data format (GeoJSON)
    - Dependent Elements: None
    - Verification: L1 - Earthquake markers with magnitude-based sizing

13. **Layer Toggle UI**
    - Technical Reason: Requires Layer Manager + UI foundation
    - Dependent Elements: None
    - Verification: L1 - Toggle switches with status indicators

#### Phase 4: Street-Level Data

14. **Traffic Particle System**
    - Technical Reason: Requires Viewer + OSM API patterns from Camera module
    - Dependent Elements: None
    - Verification: L1 - Moving particles on city roads with sequential loading

15. **CCTV Projection**
    - Technical Reason: Requires Viewer + 3D Tiles; most experimental feature
    - Dependent Elements: None
    - Verification: L1 - CCTV frame visible projected onto 3D geometry

### Integration Points with E2E Verification

**Integration Point 1: Globe + Google 3D Tiles**
- Components: Globe Module → Google Maps Tile API
- Verification: Page loads, 3D globe renders with photorealistic tiles, Google attribution visible

**Integration Point 2: Camera + OSM + Globe**
- Components: Camera Module → OSM API → CesiumJS flyTo
- Verification: Press hotkey, camera smoothly flies to landmark centered on 3D geometry

**Integration Point 3: Shader Pipeline + Globe**
- Components: Shader Pipeline → PostProcessStageCollection → Viewer
- Verification: Toggle CRT mode, entire scene shows scanlines/curvature; toggle off, scene normal

**Integration Point 4: Layer Manager + External APIs + Globe**
- Components: Layer Manager → DataLayer → fetch() → CesiumJS Entities
- Verification: Enable satellite layer, satellites appear on globe; disable, they disappear; API failure shows error status

**Integration Point 5: Traffic Particles + OSM Roads + Globe**
- Components: Traffic Layer → OSM Overpass → WebGL Particle System → Viewer
- Verification: Enable traffic for a city, particles appear on main roads first, secondary roads load progressively

### Migration Strategy

Not applicable - greenfield project.

## Test Strategy

### Basic Test Design Policy

Given this is a browser-based visual application, testing focuses on:
- Unit tests for data transformation and state logic
- Integration tests for API communication patterns
- Manual visual verification for shader and rendering correctness
- Performance benchmarks for entity-heavy scenarios

### Unit Tests

- **Camera Module**: Hotkey mapping, flyTo state management, bounding box parsing
- **Layer Manager**: Toggle state transitions, status tracking, refresh scheduling
- **Data Transformers**: TLE parsing, OpenSky response mapping, USGS GeoJSON parsing
- **Shader Pipeline**: Mode switching logic, parameter clamping
- **Coverage Goal**: 80% for non-rendering logic

### Integration Tests

- **API Mocking**: Mock external APIs with recorded responses
- **Layer Lifecycle**: Layer enable/disable/refresh cycle with mocked data
- **Camera + OSM**: Camera navigation with mocked OSM responses

### E2E Tests

- **Phase 1**: Globe loads, hotkeys navigate between landmarks
- **Phase 2**: Each shader mode toggleable, parameters adjust visually
- **Phase 3**: Each data layer toggleable, entities render at correct positions
- **Phase 4**: Traffic particles animate, CCTV frames display

### Performance Tests

- **Baseline**: Globe alone at 60fps
- **Phase 3 Load**: All data layers active, measure fps (target: 30+ fps)
- **Entity Scaling**: Progressively add aircraft entities, find performance cliff
- **Memory**: Monitor heap usage across 30-minute session with all layers

## Interface Change Impact Analysis

Not applicable - greenfield project with no existing interfaces to change.

## Security Considerations

| Concern | Mitigation |
|---------|-----------|
| API keys in client-side code | Use environment variables at build time; keys not committed to repo |
| Google Maps API key exposure | Restrict key to specific HTTP referrers in Google Cloud Console |
| CORS restrictions on external APIs | Use APIs that support CORS; document any that require proxy |
| OpenSky OAuth2 tokens | Store in memory only, not localStorage; refresh on expiry |
| CCTV feed access | Only use publicly available feeds; no authentication bypass |
| XSS via API responses | Sanitize all external data before rendering as text/HTML |

## Future Extensibility

- **WebGPU Migration**: When WebGPU reaches full browser support, migrate particle system for 10-100x performance improvement
- **Additional Data Layers**: Ship tracking (AIS data), weather radar, wildfire detection
- **Collaborative Mode**: WebSocket-based multi-viewer with shared annotations
- **Recording/Playback**: Record camera paths and layer states for demo presentations
- **Custom POI System**: User-defined landmarks with saved camera positions
- **Mobile Adaptation**: Touch-friendly controls and reduced layer limits for mobile browsers

## Alternative Solutions

### Alternative 1: Electron Desktop App

- **Overview**: Package as Electron app instead of pure browser
- **Advantages**: Access to file system, no CORS issues, can run local proxy for APIs
- **Disadvantages**: Requires installation, larger distribution, loses "runs in any browser" advantage
- **Reason for Rejection**: Browser-only requirement is a core constraint; Electron negates the "zero install" experience

### Alternative 2: MapLibre GL JS + Custom 3D Layer

- **Overview**: Use MapLibre GL JS for 2D map with custom 3D layer overlay
- **Advantages**: Lighter weight, open-source, good 2D performance
- **Disadvantages**: No native 3D Tiles support, limited 3D capabilities, would need Three.js integration for 3D effects
- **Reason for Rejection**: Project requires full 3D globe experience with photorealistic tiles; MapLibre is primarily 2D

### Alternative 3: Unity WebGL Build

- **Overview**: Build in Unity with WebGL export
- **Advantages**: Powerful 3D engine, Cesium for Unity plugin available, visual editor
- **Disadvantages**: Huge bundle size (50MB+), long load times, limited web API access, complex build pipeline
- **Reason for Rejection**: Bundle size and load time unacceptable for a browser-based experience; JavaScript ecosystem integration is much simpler

## Risks and Mitigation

| Risk | Impact | Probability | Mitigation |
|------|--------|-------------|------------|
| Google 3D Tiles API cost exceeds budget | High | Medium | Set API usage caps; implement tile caching; fall back to Cesium Ion free tier |
| OpenSky OAuth2 migration breaks integration | High | High (March 18, 2026) | Implement OAuth2 client credentials flow from day one; test before deadline |
| Browser memory crash with all layers | High | Medium | Sequential loading, entity budgets, progressive degradation |
| CelesTrak TLE format change (6-digit catalogs) | Medium | Medium (July 2026) | Monitor CelesTrak announcements; satellite.js may handle automatically |
| ADS-B Exchange API access denied/limited | Medium | Medium | Implement as optional layer; fall back to OpenSky military filter |
| Custom WebGL particle system compatibility | Medium | Low | Feature-detect WebGL2; fall back to PointPrimitiveCollection |
| CCTV feeds become unavailable | Low | Medium | Graceful degradation; clearly mark as experimental feature |
| Shader compilation failure on some GPUs | Medium | Low | Test on multiple GPU vendors; provide fallback 'none' mode |
| CesiumJS major version breaking changes | Medium | Low | Pin CesiumJS version; upgrade deliberately |

## References

- [CesiumJS: Photorealistic 3D Tiles from Google Maps Platform](https://cesium.com/learn/cesiumjs-learn/cesiumjs-photorealistic-3d-tiles/) - Official integration guide for Google 3D Tiles in CesiumJS
- [Google Maps Tile API - 3D Tiles](https://developers.google.com/maps/documentation/tile/3d-tiles) - Google's official 3D Tiles documentation
- [CesiumJS PostProcessStage Documentation](https://cesium.com/learn/cesiumjs/ref-doc/PostProcessStage.html) - API reference for custom shader post-processing
- [CesiumJS CustomShader Documentation](https://cesium.com/learn/ion-sdk/ref-doc/CustomShader.html) - Custom GLSL shader API for models and tiles
- [Draping Imagery over 3D Tiles in CesiumJS](https://cesium.com/blog/2025/06/30/draping-imagery-over-3d-tiles-in-cesiumjs/) - CesiumJS 1.130 imagery draping feature
- [CesiumJS vs Three.js Comparison](https://aircada.com/blog/three-js-vs-cesium) - Detailed comparison of the two frameworks
- [CesiumJS Platform](https://cesium.com/platform/cesiumjs/) - Official CesiumJS platform page
- [OpenSky Network REST API](https://openskynetwork.github.io/opensky-api/rest.html) - Aircraft state vector API documentation
- [CelesTrak Orbit Visualization](https://celestrak.com/cesium/orbit-viz.php) - Reference implementation of TLE visualization with CesiumJS
- [satellite.js Satellite Tracker with CesiumJS](https://github.com/PetrValik/cesium-satellite-tracker) - Reference implementation for TLE propagation
- [Satellite Orbit Visualization (satvis)](https://github.com/Flowm/satvis) - Open-source satellite visualization with CesiumJS
- [GPU-Accelerated Particles with WebGL 2](https://gpfault.net/posts/webgl2-particles.txt.html) - Transform feedback particle system techniques
- [Efficient WebGL Particle System Best Practices](https://copyprogramming.com/howto/efficient-particle-system-in-javascript-webgl) - WebGL particle performance optimization
- [Building a Custom GPU-Accelerated Particle System](https://dev.to/hexshift/building-a-custom-gpu-accelerated-particle-system-with-webgl-and-glsl-shaders-25d2) - GLSL particle system implementation guide
- [USGS Earthquake API](https://earthquake.usgs.gov/fdsnws/event/1/) - Seismic data GeoJSON feed
- [Cesium Releases October 2025](https://cesium.com/blog/2025/10/01/cesium-releases-in-october-2025/) - Latest CesiumJS features including Gaussian splats

## Update History

| Date | Version | Changes | Author |
|------|---------|---------|--------|
| 2026-03-13 | 1.0 | Initial design document | AI-assisted |
