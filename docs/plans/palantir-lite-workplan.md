# Work Plan: Palantir-Lite Implementation

Created Date: 2026-03-13
Type: feature
Estimated Duration: 28-35 days (solo developer, AI-assisted)
Estimated Impact: 30+ new files
Related Issue/PR: N/A (greenfield project)

## Related Documents
- Design Doc: [docs/design/palantir-lite-design.md]
- ADRs: Embedded in Design Doc (ADR-0001 through ADR-0007)
- PRD: N/A (requirements embedded in Design Doc)

## Objective

Implement Palantir-Lite: a browser-based, real-time 3D intelligence dashboard with a classified military/spy-thriller aesthetic. The project combines CesiumJS with Google Photorealistic 3D Tiles, custom WebGL post-processing shaders, and multiple real-time data fusion layers.

## Background

This is a greenfield project with no existing codebase. The project is built iteratively across 4 phases, where each phase must be confirmed working before the next begins. Development is solo with AI-assisted coding (vibe coding approach).

## Phase Structure Diagram

```mermaid
graph LR
    subgraph Phase1["Phase 1: World & Camera"]
        P1T1[1.1 Scaffolding] --> P1T2[1.2 Globe Module]
        P1T2 --> P1T3[1.3 Camera Module]
        P1T2 --> P1T4[1.4 UI Foundation]
        P1T3 --> P1T5[1.5 Hotkey Navigation]
        P1T4 --> P1T5
        P1T5 --> P1T6[1.6 Phase 1 QA]
    end

    subgraph Phase2["Phase 2: Shaders"]
        P2T1[2.1 Pipeline Manager] --> P2T2[2.2 CRT Shader]
        P2T1 --> P2T3[2.3 NVG Shader]
        P2T1 --> P2T4[2.4 FLIR Shader]
        P2T1 --> P2T5[2.5 Cel Shader]
        P2T2 --> P2T6[2.6 Control Panel UI]
        P2T3 --> P2T6
        P2T4 --> P2T6
        P2T5 --> P2T6
        P2T6 --> P2T7[2.7 Phase 2 QA]
    end

    subgraph Phase3["Phase 3: Data Layers"]
        P3T1[3.1 Layer Manager] --> P3T2[3.2 Satellite Layer]
        P3T1 --> P3T3[3.3 Aircraft Layer]
        P3T1 --> P3T4[3.4 Military Layer]
        P3T1 --> P3T5[3.5 Seismic Layer]
        P3T2 --> P3T6[3.6 Layer Toggle UI]
        P3T3 --> P3T6
        P3T4 --> P3T6
        P3T5 --> P3T6
        P3T6 --> P3T7[3.7 Phase 3 QA]
    end

    subgraph Phase4["Phase 4: Street-Level"]
        P4T1[4.1 Traffic Particles] --> P4T3[4.3 Phase 4 QA]
        P4T2[4.2 CCTV Projection] --> P4T3
    end

    Phase1 --> Phase2
    Phase2 --> Phase3
    Phase3 --> Phase4
```

## Task Dependency Diagram

```mermaid
graph TD
    SCAFFOLD[1.1 Project Scaffolding] --> GLOBE[1.2 Globe Module]
    GLOBE --> CAMERA[1.3 Camera Module]
    GLOBE --> UIFOUND[1.4 UI Foundation]
    CAMERA --> HOTKEY[1.5 Hotkey Navigation]
    UIFOUND --> HOTKEY
    HOTKEY --> P1QA[1.6 Phase 1 QA]

    P1QA --> PIPELINE[2.1 Shader Pipeline]
    PIPELINE --> CRT[2.2 CRT Shader]
    PIPELINE --> NVG[2.3 NVG Shader]
    PIPELINE --> FLIR[2.4 FLIR Shader]
    PIPELINE --> CEL[2.5 Cel Shader]
    CRT --> CTRLPANEL[2.6 Shader Control Panel]
    NVG --> CTRLPANEL
    FLIR --> CTRLPANEL
    CEL --> CTRLPANEL
    CTRLPANEL --> P2QA[2.7 Phase 2 QA]

    P2QA --> LAYERMGR[3.1 Layer Manager]
    LAYERMGR --> SAT[3.2 Satellite Layer]
    LAYERMGR --> AIRCRAFT[3.3 Aircraft Layer]
    LAYERMGR --> MILITARY[3.4 Military Layer]
    LAYERMGR --> SEISMIC[3.5 Seismic Layer]
    SAT --> LAYERUI[3.6 Layer Toggle UI]
    AIRCRAFT --> LAYERUI
    MILITARY --> LAYERUI
    SEISMIC --> LAYERUI
    LAYERUI --> P3QA[3.7 Phase 3 QA]

    P3QA --> TRAFFIC[4.1 Traffic Particles]
    P3QA --> CCTV[4.2 CCTV Projection]
    TRAFFIC --> P4QA[4.3 Phase 4 QA]
    CCTV --> P4QA

    style CRT fill:#f9f,stroke:#333
    style NVG fill:#f9f,stroke:#333
    style FLIR fill:#f9f,stroke:#333
    style CEL fill:#f9f,stroke:#333
    style SAT fill:#9cf,stroke:#333
    style AIRCRAFT fill:#9cf,stroke:#333
    style MILITARY fill:#9cf,stroke:#333
    style SEISMIC fill:#9cf,stroke:#333
```

**Legend**: Pink = parallelizable shader tasks, Blue = parallelizable layer tasks

## Risks and Countermeasures

### Technical Risks

- **Risk**: OpenSky Network migrating to OAuth2 on 2026-03-18 (5 days away)
  - **Impact**: HIGH - Aircraft layer (Task 3.3) will not work with basic auth after March 18
  - **Countermeasure**: Implement OAuth2 client credentials flow from the start. Register for OAuth2 credentials immediately (before starting Phase 3). If credentials not available in time, implement with mock data and swap to live API when ready.
  - **Detection**: Test API connectivity as first step of Task 3.3

- **Risk**: Google 3D Tiles API cost or rate limiting at scale
  - **Impact**: HIGH - Core visual foundation degrades
  - **Countermeasure**: Implement fallback to CesiumJS default imagery (Task 1.2). Set API usage monitoring early. Consider tile caching strategy.
  - **Detection**: Monitor Google Cloud Console API dashboard

- **Risk**: Browser memory exhaustion with concurrent data layers + 3D Tiles
  - **Impact**: HIGH - Browser tab crashes
  - **Countermeasure**: Entity budgets per layer, progressive degradation, sequential loading (ADR-0007). Memory monitoring in status bar.
  - **Detection**: `performance.memory` monitoring (Chrome), entity count tracking

- **Risk**: Custom WebGL particle system compatibility across GPUs
  - **Impact**: MEDIUM - Traffic particles fail on some hardware
  - **Countermeasure**: Feature-detect WebGL2 and transform feedback support. Fall back to CesiumJS PointPrimitiveCollection if unavailable.
  - **Detection**: WebGL2 feature detection at startup

- **Risk**: Shader compilation failure on certain GPU vendors
  - **Impact**: MEDIUM - Shader modes unavailable
  - **Countermeasure**: Test on Intel/AMD/NVIDIA. Graceful fallback to 'none' mode. Log GLSL compilation errors.
  - **Detection**: Error handler on PostProcessStage creation

- **Risk**: CCTV feed availability and projection calibration
  - **Impact**: LOW - Experimental feature
  - **Countermeasure**: Start with 2-3 well-known public cameras. Mark as experimental. Accept billboard fallback if projection fails.
  - **Detection**: Feed availability check on enable

### Schedule Risks

- **Risk**: Phase 3 depends on multiple external APIs that may be unreliable
  - **Impact**: Development delays waiting for API issues
  - **Countermeasure**: Record sample API responses early. Build with mock data first, integrate live APIs second. Each layer is independent - blocked layers do not block others.

- **Risk**: WebGL shader development is difficult to debug
  - **Impact**: Phase 2 takes longer than estimated
  - **Countermeasure**: Start with simple shaders, iterate. Use CesiumJS Sandcastle for rapid prototyping. Reference existing CesiumJS PostProcessStage examples.

---

## Implementation Phases

---

### Phase 1: The World and Camera System (Estimated commits: 8-12)

**Purpose**: Establish the core 3D globe rendering, camera navigation, and visual identity. This is the foundation upon which everything else is built.

**Acceptance Criteria Coverage**: AC-1.1, AC-1.2, AC-1.3, AC-1.4, AC-1.5

---

#### Task 1.1: Project Scaffolding and Build Setup (Estimated: 1 commit)

**Description**: Create the project structure, install dependencies, configure build tools, and verify the development environment works end-to-end.

**Deliverables**:
- [ ] Initialize `package.json` with project metadata
- [ ] Install core dependencies: `cesium`, `vite`, `typescript`, `tailwindcss`, `postcss`, `autoprefixer`
- [ ] Install dev dependencies: `vitest`, `@types/cesium`, `eslint`, `prettier`
- [ ] Create `tsconfig.json` with strict mode enabled
- [ ] Create `vite.config.ts` with CesiumJS integration (static asset copying for Workers/Assets/Widgets)
- [ ] Create `tailwind.config.js` with dark theme configuration
- [ ] Create `src/index.html` with base structure (dark background, cesium container div)
- [ ] Create `src/main.ts` with minimal entry point (console.log confirmation)
- [ ] Create `src/styles/main.css` with Tailwind directives and base dark theme
- [ ] Create `src/config/index.ts` with AppConfig type and environment variable loading
- [ ] Create `src/types/index.ts` with all TypeScript interfaces from Design Doc
- [ ] Create `.env.example` with required API key placeholders
- [ ] Create `.gitignore` (node_modules, dist, .env, docs/plans/)
- [ ] Create directory structure: `src/core/`, `src/shaders/`, `src/layers/`, `src/ui/`, `src/utils/`, `src/types/`, `src/config/`
- [ ] Quality check: `npm run build` succeeds, `npm run dev` serves page

**Completion Criteria**:
1. Implementation: Running `npm run dev` opens a browser with a dark-themed page
2. Quality: TypeScript compiles with zero errors, ESLint passes
3. Integration: Vite serves the page with hot reload working

**Verification**:
1. Run `npm run dev` - page loads in browser
2. Run `npm run build` - dist folder created without errors
3. Run `npx tsc --noEmit` - TypeScript compilation succeeds
4. Verify CesiumJS Workers/Assets are copied to public directory

**Files Created**:
```
package.json
tsconfig.json
vite.config.ts
tailwind.config.js
postcss.config.js
.env.example
.gitignore
src/index.html
src/main.ts
src/styles/main.css
src/config/index.ts
src/types/index.ts
```

---

#### Task 1.2: Globe Module - CesiumJS Viewer with Google 3D Tiles (Estimated: 2 commits)

**Description**: Initialize CesiumJS Viewer with Google Photorealistic 3D Tiles. Implement the GlobeModule interface from the Design Doc. Include fallback to default CesiumJS imagery if 3D Tiles fail to load.

**Dependencies**: Task 1.1

**Deliverables**:
- [ ] Create `src/core/globe.ts` implementing GlobeModule interface
- [ ] Initialize `Cesium.Viewer` with optimized settings (no default UI elements except attribution)
- [ ] Load Google Photorealistic 3D Tiles via `Cesium.createGooglePhotorealistic3DTileset()`
- [ ] Implement error handling: fall back to `Cesium.createWorldTerrainAsync()` if 3D Tiles fail
- [ ] Ensure Google attribution is always visible
- [ ] Implement `destroy()` method for clean cleanup
- [ ] Set initial camera position (overview of Earth)
- [ ] Add `performance.mark('globe-init-start')` and `performance.mark('globe-init-complete')` for timing
- [ ] Create unit test `src/core/__tests__/globe.test.ts` for initialization logic (mock Cesium)
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: 3D globe renders with photorealistic tiles (AC-1.1: within 5 seconds of page load)
2. Quality: Unit tests pass, TypeScript strict mode clean
3. Integration: Viewer instance accessible for other modules

**Verification** (Integration Point 1: Globe + Google 3D Tiles):
1. Open browser - 3D globe renders with photorealistic buildings visible when zoomed in
2. Check Google attribution is visible in the corner
3. Measure load time using Performance marks (target: under 5 seconds)
4. Test fallback: temporarily use invalid API key, verify basic imagery loads instead
5. Open DevTools Memory tab - note baseline memory usage

---

#### Task 1.3: Camera Module - POI Navigation with OSM Bounding Box (Estimated: 2 commits)

**Description**: Implement the camera navigation system with OSM Nominatim/Overpass bounding box queries for precise landmark centering. Implement flyTo with animation locking (AC-1.5).

**Dependencies**: Task 1.2

**Deliverables**:
- [ ] Create `src/core/camera.ts` implementing CameraModule interface
- [ ] Implement `flyToLandmark(id)` with OSM Overpass bounding box query for precise 3D centering
- [ ] Implement `flyToCoordinates(lat, lng, height)` for direct coordinate navigation
- [ ] Implement `isFlying()` state tracking to prevent concurrent flyTo animations (AC-1.5)
- [ ] Implement animation completion callback using `viewer.camera.flyTo` complete event
- [ ] Add fallback: if OSM query fails/times out (3s), use configured lat/lng + default height
- [ ] Create `src/config/landmarks.ts` with 4 preset landmarks (mapped to Q/W/E/R):
  - Q: Pentagon, Washington DC
  - W: Kremlin, Moscow
  - E: Forbidden City, Beijing
  - R: GCHQ, Cheltenham UK
- [ ] Create `src/utils/osm-api.ts` with Overpass query builder and response parser
- [ ] Create unit tests for camera state management and OSM response parsing
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Camera flies to landmarks with OSM-based centering (AC-1.2)
2. Quality: Unit tests pass for state management and data parsing
3. Integration: Camera module connected to Viewer, ready for hotkey binding

**Verification** (Integration Point 2: Camera + OSM + Globe):
1. Call `camera.flyToLandmark('pentagon')` from console - camera flies smoothly to Pentagon
2. Verify bounding box centering (camera looks at the center of the 3D building geometry)
3. Call `flyToLandmark` while already flying - verify it is ignored (AC-1.5)
4. Disconnect network, try flyTo - verify fallback to default coordinates works
5. Measure flyTo animation duration (target: completes within 3 seconds per AC-1.3)

---

#### Task 1.4: UI Foundation - Dark Military-Tech HUD Overlay (Estimated: 1-2 commits)

**Description**: Create the base UI layer with dark cyberpunk/military-tech aesthetic using Tailwind CSS. This establishes the visual identity and provides the framework for Phase 2 and Phase 3 UI additions.

**Dependencies**: Task 1.2 (needs Viewer container for overlay positioning)

**Deliverables**:
- [ ] Create `src/ui/hud.ts` - heads-up display overlay (compass bearing, camera coordinates, altitude)
- [ ] Create `src/ui/status-bar.ts` - bottom status bar (FPS counter, memory usage placeholder, connection status)
- [ ] Create `src/ui/styles.ts` - shared UI style constants and Tailwind class compositions
- [ ] Implement FPS counter using `requestAnimationFrame` timing delta
- [ ] Apply dark military-tech theme: dark backgrounds (#0a0a0f), green/cyan accent colors, monospace font, border glow effects
- [ ] Ensure UI elements do not block CesiumJS mouse/touch interaction (pointer-events: none where appropriate)
- [ ] Create `src/ui/index.ts` barrel export
- [ ] Quality check: Tailwind classes purge correctly in production build

**Completion Criteria**:
1. Implementation: Dark themed HUD overlay visible on globe (AC-1.4)
2. Quality: No UI elements block globe interaction
3. Integration: HUD updates camera position in real-time

**Verification**:
1. Visual inspection - dark military-tech overlay visible with green/cyan accents
2. FPS counter displays and updates in status bar
3. Camera coordinates update as globe is rotated
4. Click/drag on globe still works through UI overlay areas
5. Run `npm run build` - verify Tailwind CSS is correctly purged and included

---

#### Task 1.5: Hotkey Navigation System (Estimated: 1 commit)

**Description**: Wire keyboard shortcuts Q/W/E/R to camera landmarks. Integrate Camera module with UI for visual feedback during flight.

**Dependencies**: Task 1.3, Task 1.4

**Deliverables**:
- [ ] Implement `registerHotkeys()` in camera module with keyboard event listeners
- [ ] Map Q/W/E/R to the 4 configured landmarks
- [ ] Add visual indicator in HUD showing target landmark name during flyTo
- [ ] Add "FLYING TO: [landmark]" overlay text during animation
- [ ] Disable hotkeys while camera is flying (AC-1.5)
- [ ] Ensure hotkeys do not fire when user is typing in input fields (future-proofing)
- [ ] Create unit test for hotkey mapping logic
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Q/W/E/R keys trigger landmark flights (AC-1.3)
2. Quality: Unit test passes, keyboard events properly cleaned up
3. Integration: HUD shows flight status, camera module and UI coordinate

**Verification**:
1. Press Q - camera flies to Pentagon, HUD shows "FLYING TO: PENTAGON"
2. Press W during flight - nothing happens (flight lock active, AC-1.5)
3. Wait for flight to complete - press W - camera flies to Kremlin
4. Press E then R rapidly - only first key fires, second is ignored
5. All 4 landmarks reachable and the 3D geometry is properly centered

---

#### Task 1.6: Phase 1 Quality Assurance (Estimated: 1 commit)

**Purpose**: Verify all Phase 1 acceptance criteria are met before proceeding.

**Dependencies**: Tasks 1.1-1.5

**Deliverables**:
- [ ] Run all unit tests - all pass
- [ ] Run TypeScript type-check - zero errors
- [ ] Run ESLint - zero errors
- [ ] Run production build - succeeds
- [ ] Verify AC-1.1: 3D Tiles render within 5 seconds
- [ ] Verify AC-1.2: POI selection queries OSM and centers on 3D geometry
- [ ] Verify AC-1.3: Q/W/E/R fly to landmarks within 3 seconds
- [ ] Verify AC-1.4: Dark military-tech UI overlay present
- [ ] Verify AC-1.5: Concurrent flyTo requests blocked during animation
- [ ] Performance baseline: Measure FPS with globe alone (target: 60fps)
- [ ] Memory baseline: Record heap usage with Phase 1 only
- [ ] Document any known issues or deviations

#### Phase 1 Completion Criteria
- [ ] All 5 acceptance criteria (AC-1.1 through AC-1.5) verified
- [ ] Unit test coverage at 80%+ for non-rendering logic
- [ ] Production build succeeds under 10MB bundle
- [ ] 60fps with globe + UI only (no data layers)

#### Phase 1 Operational Verification Procedures
1. Fresh page load: Globe renders with 3D Tiles within 5 seconds
2. Press Q/W/E/R in sequence: Camera flies to each landmark correctly
3. Rapid hotkey presses: Only one flight at a time
4. Open DevTools Network tab: Verify OSM bounding box queries succeed
5. Check FPS counter: Stable 60fps during idle, 30+ during flyTo
6. Check memory: Below 500MB for Phase 1 alone

---

### Phase 2: Post-Processing Shaders (Estimated commits: 8-10)

**Purpose**: Implement the custom post-processing shader pipeline with 4 visual modes and real-time parameter controls.

**Acceptance Criteria Coverage**: AC-2.1, AC-2.2, AC-2.3, AC-2.4, AC-2.5, AC-2.6, AC-2.7

**Prerequisite**: Phase 1 QA passed and confirmed by user

---

#### Task 2.1: Shader Pipeline Manager (Estimated: 2 commits)

**Description**: Create the shader pipeline manager that wraps CesiumJS PostProcessStageComposite. Handles mode switching, parameter updates, and shader lifecycle.

**Dependencies**: Phase 1 complete

**Deliverables**:
- [ ] Create `src/shaders/pipeline.ts` implementing ShaderPipeline interface
- [ ] Implement `init(viewer)` - creates PostProcessStageComposite on viewer
- [ ] Implement `setMode(mode)` - atomic mode switching (disable current, enable next)
- [ ] Implement `setParameter(name, value)` - uniform updates with value clamping
- [ ] Implement `getParameters()` and `getAvailableModes()`
- [ ] Add error handling: if shader compilation fails, fall back to 'none' mode and log error
- [ ] Create `src/shaders/shader-mode.ts` - base interface for individual shader modes
- [ ] Create placeholder 'passthrough' shader to verify pipeline works
- [ ] Create unit tests for mode switching logic and parameter clamping
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Pipeline initializes, mode switching works with passthrough shader
2. Quality: Unit tests pass for mode switching and parameter validation
3. Integration: Pipeline attached to Viewer's postProcessStages

**Verification**:
1. Pipeline initializes without errors
2. `setMode('none')` works (passthrough)
3. Parameter updates propagate to uniforms within one frame
4. Invalid mode throws appropriate error
5. Console shows no GLSL compilation errors

---

#### Task 2.2: CRT Shader Mode (Estimated: 1-2 commits)

**Description**: Implement the CRT (Cathode Ray Tube) post-processing shader with scanlines, slight curvature distortion, and adjustable pixelation.

**Dependencies**: Task 2.1

**Deliverables**:
- [ ] Create `src/shaders/glsl/crt.glsl` - GLSL fragment shader with:
  - Horizontal scanline effect (adjustable intensity)
  - Barrel distortion / slight curvature
  - Pixelation effect (adjustable pixel size)
  - Vignette darkening at edges
  - Slight RGB chromatic aberration
- [ ] Create `src/shaders/crt-mode.ts` - CRT shader mode implementation wrapping the GLSL
- [ ] Register CRT mode with pipeline manager
- [ ] Expose uniforms: `scanlineIntensity`, `pixelation`, `curvature`
- [ ] Quality check: shader compiles on test, visual result matches CRT aesthetic

**Completion Criteria**:
1. Implementation: CRT mode applies scanlines, curvature, pixelation (AC-2.1)
2. Quality: Shader compiles without errors
3. Integration: Toggling CRT mode on/off works through pipeline

**Verification**:
1. `pipeline.setMode('crt')` - scene shows scanlines and curvature
2. Adjust pixelation parameter - pixel size changes in real-time
3. `pipeline.setMode('none')` - scene returns to normal
4. No visual artifacts at screen edges

---

#### Task 2.3: NVG (Night Vision) Shader Mode (Estimated: 1-2 commits)

**Description**: Implement Night Vision Goggle effect with green tint, high contrast, and noise grain.

**Dependencies**: Task 2.1

**Note**: Tasks 2.2, 2.3, 2.4, 2.5 can be developed in parallel.

**Deliverables**:
- [ ] Create `src/shaders/glsl/nvg.glsl` - GLSL fragment shader with:
  - Green channel boost / monochrome green tint
  - High contrast with bright spot blooming
  - Animated noise grain (time-based)
  - Vignette effect (circular darkening)
- [ ] Create `src/shaders/nvg-mode.ts` - NVG shader mode implementation
- [ ] Register NVG mode with pipeline manager
- [ ] Expose uniforms: `noiseIntensity`, `brightness`, `contrast`

**Completion Criteria**:
1. Implementation: NVG mode applies green tint, contrast, noise (AC-2.2)
2. Quality: Shader compiles without errors
3. Integration: Mode switching CRT -> NVG is artifact-free

**Verification**:
1. `pipeline.setMode('nvg')` - scene turns green with noise grain
2. Noise grain animates (not static)
3. Bright areas bloom appropriately
4. Toggle between CRT and NVG - clean transition

---

#### Task 2.4: FLIR (Thermal) Shader Mode (Estimated: 1-2 commits)

**Description**: Implement thermal/infrared imagery effect with heatmap-style coloring.

**Dependencies**: Task 2.1

**Deliverables**:
- [ ] Create `src/shaders/glsl/flir.glsl` - GLSL fragment shader with:
  - Luminance-to-heatmap color mapping (black -> blue -> red -> yellow -> white)
  - Edge enhancement for structure visibility
  - Adjustable temperature range mapping
- [ ] Create `src/shaders/flir-mode.ts` - FLIR shader mode implementation
- [ ] Register FLIR mode with pipeline manager
- [ ] Expose uniforms: `heatRange`, `edgeStrength`

**Completion Criteria**:
1. Implementation: FLIR mode applies heatmap coloring to 3D structures (AC-2.3)
2. Quality: Shader compiles without errors
3. Integration: Mode switching works cleanly

**Verification**:
1. `pipeline.setMode('flir')` - scene shows thermal-style coloring
2. 3D buildings show distinct thermal signatures (bright = light areas)
3. Edge enhancement makes structures visible
4. Adjusting heatRange changes the color mapping

---

#### Task 2.5: Cel-Shading (Anime/Ghibli) Shader Mode (Estimated: 1-2 commits)

**Description**: Implement cel-shading/toon effect with edge detection and flat shading bands.

**Dependencies**: Task 2.1

**Deliverables**:
- [ ] Create `src/shaders/glsl/cel.glsl` - GLSL fragment shader with:
  - Sobel edge detection using depth buffer
  - Color quantization (flat shading bands)
  - Bold black outlines
  - Optional color palette shift for Ghibli-style warmth
- [ ] Create `src/shaders/cel-mode.ts` - Cel shader mode implementation
- [ ] Register Cel mode with pipeline manager
- [ ] Expose uniforms: `edgeThreshold`, `colorBands`, `outlineWidth`

**Completion Criteria**:
1. Implementation: Cel-shading applies edge detection and flat shading (AC-2.4)
2. Quality: Shader compiles without errors
3. Integration: Mode switching works cleanly

**Verification**:
1. `pipeline.setMode('cel')` - scene shows anime/cartoon styling
2. Buildings have visible black outlines
3. Colors are quantized into flat bands
4. Adjusting edgeThreshold changes outline sensitivity

---

#### Task 2.6: Shader Control Panel UI (Estimated: 1-2 commits)

**Description**: Create the UI control panel for shader mode selection and parameter adjustment. Extends the UI foundation from Phase 1.

**Dependencies**: Tasks 2.2-2.5 (at least one shader mode working)

**Deliverables**:
- [ ] Create `src/ui/control-panel.ts` - shader controls UI component
- [ ] Implement mode selector (radio buttons or toggle group for CRT/NVG/FLIR/Cel/None)
- [ ] Implement parameter sliders:
  - Global: bloom (0-2), pixelation (1-16), sharpening (0-2)
  - CRT-specific: scanline intensity, curvature
  - NVG-specific: noise intensity, brightness
  - FLIR-specific: heat range, edge strength
  - Cel-specific: edge threshold, color bands
- [ ] Sliders update pipeline parameters in real-time (within 16ms per AC-2.5)
- [ ] Show/hide mode-specific parameters based on active mode
- [ ] Apply dark military-tech styling consistent with Phase 1 HUD
- [ ] Add keyboard shortcut for mode cycling (e.g., 1/2/3/4/0)
- [ ] Create `src/ui/components/slider.ts` - reusable slider component

**Completion Criteria**:
1. Implementation: UI panel toggles modes and adjusts parameters (AC-2.7)
2. Quality: Slider updates are within 16ms (AC-2.5)
3. Integration: UI wired to ShaderPipeline, visual feedback immediate

**Verification**:
1. Click each shader mode button - visual mode changes
2. Drag bloom slider - bloom effect changes in real-time
3. Mode-specific sliders appear/disappear with mode changes
4. Keyboard shortcuts 1/2/3/4/0 cycle modes
5. Measure slider-to-visual latency (target: under 16ms)

---

#### Task 2.7: Phase 2 Quality Assurance (Estimated: 1 commit)

**Purpose**: Verify all Phase 2 acceptance criteria are met.

**Dependencies**: Tasks 2.1-2.6

**Deliverables**:
- [ ] Run all unit tests - all pass
- [ ] Run TypeScript type-check - zero errors
- [ ] Run ESLint - zero errors
- [ ] Run production build - succeeds
- [ ] Verify AC-2.1: CRT mode with scanlines, curvature, pixelation
- [ ] Verify AC-2.2: NVG mode with green tint, contrast, noise
- [ ] Verify AC-2.3: FLIR mode with heatmap coloring
- [ ] Verify AC-2.4: Cel-shading with edge detection and flat shading
- [ ] Verify AC-2.5: Slider updates within 16ms
- [ ] Verify AC-2.6: Multiple shader modes applied without artifacts (pipeline order test)
- [ ] Verify AC-2.7: UI control panel functional
- [ ] Performance: FPS impact of each shader mode (target: <5fps drop)
- [ ] Test shader compilation on multiple browsers (Chrome, Firefox, Edge)

#### Phase 2 Completion Criteria
- [ ] All 7 acceptance criteria (AC-2.1 through AC-2.7) verified
- [ ] All 4 shader modes compile and render correctly
- [ ] Parameter updates are real-time (under 16ms)
- [ ] Phase 1 functionality still works (regression check)

#### Phase 2 Operational Verification Procedures
1. Toggle each shader mode on/off: Visual effect matches description
2. Adjust all parameter sliders: Real-time visual feedback
3. Rapid mode switching: No crashes, artifacts, or memory leaks
4. Run Phase 1 hotkey navigation with shaders active: Camera flyTo still works
5. Check FPS: Stable 45+ fps with any single shader mode active
6. Check browser console: No GLSL compilation errors or warnings

---

### Phase 3: Data Fusion Layers (Estimated commits: 10-14)

**Purpose**: Implement real-time data layers for satellites, aircraft (commercial + military), and seismic activity. Each layer independently fetches data and renders on the globe.

**Acceptance Criteria Coverage**: AC-3.1, AC-3.2, AC-3.3, AC-3.4, AC-3.5, AC-3.6, AC-3.7

**Prerequisite**: Phase 2 QA passed and confirmed by user

**CRITICAL**: OpenSky Network OAuth2 migration happens 2026-03-18. If Phase 3 is reached after that date, the Aircraft Layer MUST use OAuth2 from the start. Register for OAuth2 credentials BEFORE starting this phase.

---

#### Task 3.1: Layer Manager Implementation (Estimated: 2 commits)

**Description**: Implement the central Layer Manager that handles lifecycle, toggle state, refresh scheduling, and error isolation for all data layers.

**Dependencies**: Phase 2 complete

**Deliverables**:
- [ ] Create `src/layers/layer-manager.ts` implementing LayerManager interface
- [ ] Implement `toggleLayer(id, enabled)` with state machine (disabled -> loading -> active -> error)
- [ ] Implement refresh timer management (configurable intervals per layer)
- [ ] Implement error isolation: failed layers do not affect other layers (AC-3.6)
- [ ] Implement `getLayerStatus(id)` and `getAllStatuses()` for UI binding
- [ ] Create `src/layers/base-layer.ts` - abstract base class implementing DataLayer interface with common patterns (fetch with retry, error handling, entity cleanup)
- [ ] Implement retry logic: 3 attempts with exponential backoff (1s, 2s, 4s)
- [ ] Create `src/utils/fetch-with-retry.ts` - reusable fetch wrapper
- [ ] Create unit tests for state machine transitions, refresh scheduling, error isolation
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Layer Manager lifecycle works (init, toggle, refresh, destroy)
2. Quality: Unit tests cover state transitions and error isolation
3. Integration: Ready for individual layer implementations

**Verification**:
1. Create mock layer, toggle on/off - state transitions correctly
2. Enable mock layer, simulate fetch failure - error state set, no crash
3. Enable two mock layers, fail one - other continues operating (AC-3.6)
4. Verify refresh timer fires at configured interval
5. Destroy manager - all timers cleared, all entities removed

---

#### Task 3.2: Satellite Layer with TLE Propagation (Estimated: 2 commits)

**Description**: Implement live satellite visualization using CelesTrak TLE data and satellite.js for orbital propagation.

**Dependencies**: Task 3.1

**Deliverables**:
- [ ] Install `satellite.js` dependency
- [ ] Create `src/layers/satellite-layer.ts` extending base layer
- [ ] Fetch TLE data from CelesTrak (active satellite catalog, ~180 satellites)
- [ ] Parse TLE three-line format into TLEData structures
- [ ] Use satellite.js `propagate()` to calculate current satellite positions
- [ ] Render satellites as PointPrimitives (color-coded by orbit type)
- [ ] Implement click handler: display NORAD ID, name, and draw orbital path (AC-3.2)
- [ ] Distinguish geostationary vs low-earth orbit in visualization (AC-3.2)
- [ ] Implement 30-second refresh interval (AC-3.7)
- [ ] Create `src/utils/tle-parser.ts` for TLE parsing logic
- [ ] Create unit tests for TLE parsing and position calculation

**Completion Criteria**:
1. Implementation: 180+ satellites rendered with orbital paths on click (AC-3.1, AC-3.2)
2. Quality: Unit tests pass for TLE parsing and propagation
3. Integration: Layer Manager controls satellite layer lifecycle

**Verification**:
1. Enable satellite layer - 180+ points appear on globe
2. Click a satellite - NORAD ID displayed, orbital path drawn
3. Verify geostationary satellites cluster around equator at correct altitude
4. Wait 30 seconds - data refreshes automatically
5. Disable layer - all satellite entities removed from globe

---

#### Task 3.3: Commercial Aircraft Layer with OpenSky Network (Estimated: 2-3 commits)

**Description**: Implement live commercial aircraft tracking using OpenSky Network API. This is the highest-entity-count layer and validates performance.

**Dependencies**: Task 3.1

**CRITICAL - OAuth2 Migration**: OpenSky Network is migrating to OAuth2 on 2026-03-18. Implementation MUST use OAuth2 client credentials flow.

**Deliverables**:
- [ ] Create `src/utils/opensky-auth.ts` - OAuth2 client credentials flow for OpenSky:
  - Token request using client_id and client_secret
  - Token caching and automatic refresh before expiry
  - Error handling for auth failures
- [ ] Create `src/layers/aircraft-layer.ts` extending base layer
- [ ] Fetch state vectors from OpenSky Network `/states/all` endpoint with OAuth2 token
- [ ] Parse OpenSky response array format into OpenSkyStateVector objects
- [ ] Render aircraft using `PointPrimitiveCollection` for performance (NOT Entity-per-aircraft)
- [ ] Position aircraft at correct lat/lng/altitude with heading orientation
- [ ] Implement 10-second refresh interval (AC-3.7)
- [ ] Implement entity budget: cap at 10,000 entities, prioritize by distance to camera
- [ ] Add performance monitoring: log FPS during data update cycles
- [ ] Create unit tests for OpenSky response parsing and entity budget logic
- [ ] Create integration test for OAuth2 token flow (mocked)

**Completion Criteria**:
1. Implementation: 7,000+ aircraft rendered at 30+ fps (AC-3.3)
2. Quality: Unit tests pass, OAuth2 flow tested with mocks
3. Integration: Layer Manager controls aircraft layer, status bar shows entity count

**Verification**:
1. Enable aircraft layer - thousands of aircraft points appear on globe
2. Check entity count in status bar (target: 5,000-8,000)
3. Check FPS counter during initial load and refresh - stays above 30fps (AC-3.3)
4. Wait 10 seconds - data refreshes, positions update
5. Disable layer - all aircraft entities removed
6. Simulate OAuth2 token expiry - token refreshes automatically
7. Simulate API failure - error status shown, other layers unaffected (AC-3.6)

---

#### Task 3.4: Military Aircraft Layer with ADS-B Exchange (Estimated: 1-2 commits)

**Description**: Implement military aircraft filtering from ADS-B Exchange API with distinct orange styling.

**Dependencies**: Task 3.1

**Deliverables**:
- [ ] Create `src/layers/military-layer.ts` extending base layer
- [ ] Fetch data from ADS-B Exchange API (requires API key)
- [ ] Filter aircraft by military ICAO type codes
- [ ] Render military aircraft as distinct orange point primitives
- [ ] Implement 10-second refresh interval (AC-3.7)
- [ ] If ADS-B Exchange unavailable, fall back to filtering OpenSky data for known military callsigns
- [ ] Create unit tests for military filtering logic
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Military aircraft displayed in orange (AC-3.4)
2. Quality: Unit tests pass for filtering logic
3. Integration: Military layer visible alongside commercial aircraft

**Verification**:
1. Enable military layer - orange aircraft points appear
2. Verify military aircraft are distinct from commercial (orange vs default)
3. Hover/click military aircraft - shows callsign/type information
4. Disable layer - orange points removed
5. Test fallback: disable ADS-B key, verify fallback to OpenSky filtering works

---

#### Task 3.5: Seismic Activity Layer with USGS API (Estimated: 1-2 commits)

**Description**: Implement live earthquake data from USGS API with glowing markers indicating magnitude.

**Dependencies**: Task 3.1

**Deliverables**:
- [ ] Create `src/layers/seismic-layer.ts` extending base layer
- [ ] Fetch from USGS Earthquake API GeoJSON feed (past 24 hours, magnitude 2.5+)
- [ ] Parse USGSFeature GeoJSON response
- [ ] Render earthquakes as glowing billboard markers:
  - Size proportional to magnitude (exponential scale)
  - Color from yellow (low mag) to red (high mag)
  - Pulsing/glowing animation for recent events
- [ ] Click handler: display magnitude, location, time, and link to USGS page
- [ ] Implement 60-second refresh interval (AC-3.7)
- [ ] Create unit tests for GeoJSON parsing and magnitude-to-size mapping
- [ ] Quality check: lint and type-check pass

**Completion Criteria**:
1. Implementation: Earthquake markers with magnitude-based sizing (AC-3.5)
2. Quality: Unit tests pass for data parsing and visualization mapping
3. Integration: Layer Manager controls seismic layer

**Verification**:
1. Enable seismic layer - earthquake markers appear at recent quake locations
2. Verify marker sizes vary by magnitude
3. Click an earthquake marker - details displayed
4. Compare with USGS website - positions match
5. Wait 60 seconds - data refreshes

---

#### Task 3.6: Layer Toggle UI with Status Indicators (Estimated: 1-2 commits)

**Description**: Create the data layer control panel with toggle switches and real-time status indicators for each layer.

**Dependencies**: Tasks 3.2-3.5 (at least one layer working)

**Deliverables**:
- [ ] Create `src/ui/layer-toggles.ts` - layer control panel component
- [ ] Toggle switch per layer (satellites, commercial flights, military flights, seismic)
- [ ] Status indicator per layer:
  - Green dot: active, data flowing
  - Yellow dot: loading/refreshing
  - Red dot: error (with error message tooltip)
  - Gray dot: disabled
- [ ] Entity count display per active layer
- [ ] Last updated timestamp per layer
- [ ] "Refresh" button per layer for manual refresh
- [ ] Apply dark military-tech styling consistent with existing UI
- [ ] Wire to LayerManager.getAllStatuses() with reactive updates

**Completion Criteria**:
1. Implementation: Toggle UI with status indicators for all layers
2. Quality: Status updates in real-time as layer states change
3. Integration: UI correctly reflects LayerManager state at all times

**Verification**:
1. Toggle each layer on - status goes yellow (loading) then green (active)
2. Simulate API failure - status turns red with error tooltip
3. Entity counts update on each refresh cycle
4. Manual refresh button triggers immediate data fetch
5. All toggles off - no entities on globe, all status gray

---

#### Task 3.7: Phase 3 Quality Assurance (Estimated: 1 commit)

**Purpose**: Verify all Phase 3 acceptance criteria and performance targets.

**Dependencies**: Tasks 3.1-3.6

**Deliverables**:
- [ ] Run all unit tests - all pass
- [ ] Run TypeScript type-check - zero errors
- [ ] Run ESLint - zero errors
- [ ] Run production build - succeeds
- [ ] Verify AC-3.1: 180+ satellites with orbital paths
- [ ] Verify AC-3.2: Satellite click shows NORAD ID + orbital path
- [ ] Verify AC-3.3: 7,000+ aircraft at 30+ fps
- [ ] Verify AC-3.4: Military aircraft in orange
- [ ] Verify AC-3.5: Seismic markers with magnitude sizing
- [ ] Verify AC-3.6: API failure isolates to single layer
- [ ] Verify AC-3.7: Refresh intervals correct (sat: 30s, aircraft: 10s, seismic: 60s)
- [ ] Performance: All Phase 3 layers active simultaneously - 30+ fps
- [ ] Memory: All layers active - under 2GB heap usage
- [ ] Regression: Phase 1 + Phase 2 features still work with layers active
- [ ] Test with shaders active + all data layers: visual result acceptable

#### Phase 3 Completion Criteria
- [ ] All 7 acceptance criteria (AC-3.1 through AC-3.7) verified
- [ ] 30+ fps with all data layers active
- [ ] Under 2GB memory with all layers
- [ ] Phase 1 and Phase 2 regression checks pass

#### Phase 3 Operational Verification Procedures
1. Enable all 4 data layers simultaneously - globe shows satellites, aircraft, military, seismic data
2. Check FPS: Maintains 30+ fps with all layers (AC-3.3)
3. Disable network: Layer status indicators turn red, existing data persists, other layers unaffected
4. Re-enable network: Layers recover on next refresh cycle
5. Toggle layers individually on/off: Entities appear/disappear correctly
6. Activate NVG shader with all data layers: Visual result is coherent
7. Navigate with hotkeys while layers are active: Camera flyTo still smooth
8. Check memory usage: Under 2GB
9. Run for 10+ minutes: No memory leaks, no increasing entity count

---

### Phase 4: Street-Level Data (Estimated commits: 8-12)

**Purpose**: Implement the most experimental features: city traffic particle system and CCTV feed projection.

**Acceptance Criteria Coverage**: AC-4.1, AC-4.2, AC-4.3, AC-4.4

**Prerequisite**: Phase 3 QA passed and confirmed by user

---

#### Task 4.1: Traffic Particle System with Sequential Road Loading (Estimated: 4-5 commits)

**Description**: Implement the WebGL particle system for city traffic visualization with OSM road network data and priority-based sequential loading (ADR-0005, ADR-0007).

**This is the most complex single task in the project.** It involves: OSM road data fetching, road classification, WebGL2 transform feedback particle system, CesiumJS custom primitive integration, and frame-rate-adaptive loading.

**Dependencies**: Phase 3 complete (uses Layer Manager patterns + OSM API patterns from Camera module)

**Sub-tasks**:
- [ ] **4.1a: Road Data Fetching and Classification**
  - Create `src/layers/traffic/road-fetcher.ts`
  - Query OSM Overpass for road network of a target city
  - Classify roads by highway tag: tier 1 (motorway, trunk, primary), tier 2 (secondary, tertiary)
  - Convert road geometry to line segment buffers
  - Unit test for road classification logic

- [ ] **4.1b: WebGL2 Particle System Core**
  - Create `src/layers/traffic/particle-system.ts`
  - Implement WebGL2 transform feedback for GPU-driven particle animation
  - Particles move along road line segments
  - Particle spawn/despawn management
  - Feature detection: fall back to PointPrimitiveCollection if WebGL2 transform feedback unavailable
  - Unit test for particle lifecycle logic

- [ ] **4.1c: Sequential Loading with Frame Budget**
  - Create `src/layers/traffic/sequential-loader.ts`
  - Load tier 1 (arterial) roads first, spawn particles (AC-4.1)
  - Monitor frame rate; only load tier 2 roads when fps > 20 (AC-4.2)
  - Pause loading if frame rate drops below 20fps (AC-4.2)
  - Resume when performance recovers
  - Visual loading progress indicator per road tier

- [ ] **4.1d: CesiumJS Integration**
  - Create `src/layers/traffic-layer.ts` extending base layer
  - Integrate particle system as CesiumJS custom Primitive
  - Hook into CesiumJS render loop for particle updates
  - Wire to Layer Manager for lifecycle management

- [ ] **4.1e: Performance Tuning**
  - Tune particle count vs visual quality
  - Tune frame budget thresholds
  - Test on multiple GPU tiers
  - Verify memory impact

**Completion Criteria**:
1. Implementation: Traffic particles animate along city roads with sequential loading (AC-4.1)
2. Quality: Frame rate stays above 20fps, adaptive loading works (AC-4.2)
3. Integration: Traffic layer managed by Layer Manager, toggle on/off works

**Verification** (Integration Point 5: Traffic + OSM + Globe):
1. Enable traffic layer for a specific city (e.g., Washington DC)
2. Observe: Arterial roads load first, particles appear and animate
3. Observe: After arterials loaded, secondary roads begin loading
4. If fps drops below 20: Secondary loading pauses automatically (AC-4.2)
5. Zoom in: Particle density appropriate for visible roads
6. Disable layer: All particles and road geometry removed
7. Test WebGL2 fallback: Force PointPrimitiveCollection, verify still works (reduced quality)

---

#### Task 4.2: CCTV Projection Layer (Estimated: 3-4 commits)

**Description**: Implement CCTV feed fetching and projective texture mapping onto 3D geometry (ADR-0006). This is the most experimental feature.

**Dependencies**: Phase 3 complete

**Sub-tasks**:
- [ ] **4.2a: CCTV Feed Fetching**
  - Create `src/layers/cctv/feed-fetcher.ts`
  - Identify 2-3 publicly available CCTV feeds (e.g., NYC DOT traffic cameras)
  - Fetch camera frame as image (canvas snapshot or direct image URL)
  - Implement ~60 second refresh interval (AC-4.4)
  - Handle feed unavailability gracefully

- [ ] **4.2b: Camera Calibration Configuration**
  - Create `src/config/cctv-cameras.ts` with calibration data:
    - Camera position (lat, lng, height)
    - Camera orientation (heading, pitch, roll)
    - Field of view (horizontal, vertical)
  - Pre-calibrate 2-3 cameras manually

- [ ] **4.2c: Projective Texture Mapping**
  - Create `src/layers/cctv/projection-shader.ts`
  - Implement CesiumJS CustomShader for projective texturing
  - Map camera intrinsics/extrinsics to projection matrix
  - Apply CCTV frame as texture projected onto local 3D Tiles geometry
  - Fallback: If projection fails, display as billboard at camera location

- [ ] **4.2d: Layer Integration**
  - Create `src/layers/cctv-layer.ts` extending base layer
  - Wire to Layer Manager for lifecycle
  - Add CCTV camera markers on globe showing camera locations
  - Click marker to fly to camera location and see projection

**Completion Criteria**:
1. Implementation: CCTV frames projected onto 3D geometry (AC-4.3)
2. Quality: Updates at ~1 frame per minute (AC-4.4)
3. Integration: Layer Manager controls CCTV layer, toggle works

**Verification**:
1. Enable CCTV layer - camera location markers appear on globe
2. Click camera marker - fly to location, see projected CCTV frame on buildings/street
3. Wait 60 seconds - frame updates (AC-4.4)
4. Disable feed source - graceful degradation, marker shows "offline"
5. Test billboard fallback if projection shader fails

---

#### Task 4.3: Phase 4 and Final Quality Assurance (Estimated: 1-2 commits)

**Purpose**: Verify all Phase 4 acceptance criteria and perform full project quality assurance.

**Dependencies**: Tasks 4.1, 4.2

**Deliverables**:
- [ ] Run all unit tests - all pass
- [ ] Run TypeScript type-check - zero errors
- [ ] Run ESLint - zero errors
- [ ] Run production build - succeeds
- [ ] Verify AC-4.1: Sequential road loading (arterials first, then secondary)
- [ ] Verify AC-4.2: Frame rate adaptive loading (pause below 20fps)
- [ ] Verify AC-4.3: CCTV frames projected onto 3D geometry
- [ ] Verify AC-4.4: CCTV updates at ~1 frame per minute

**Full Project Quality Assurance**:
- [ ] **All Phases**: Re-verify all ACs from Phases 1-4 (AC-1.1 through AC-4.4)
- [ ] **Performance**: Enable ALL layers + shader mode simultaneously:
  - Target: 30+ fps (may degrade to 20+ with Phase 4 layers)
  - Memory: Under 2GB
- [ ] **Reliability**: 30-minute continuous run test with all layers active
  - No memory leaks (heap stays stable)
  - No entity count creep
  - No console errors
- [ ] **Graceful Degradation**: Disable network mid-session
  - All layers show error status
  - Existing data persists
  - Application does not crash
  - Network recovery triggers data refresh
- [ ] **Browser Compatibility**: Test in Chrome 120+, Firefox 120+, Edge 120+
- [ ] **Production Build**: Verify dist output works (serve with static server)
- [ ] **Code Quality**: Coverage 80%+ for non-rendering logic
- [ ] **Bundle Size**: Production build reasonable (target: under 15MB including CesiumJS)

#### Phase 4 Completion Criteria
- [ ] All 4 acceptance criteria (AC-4.1 through AC-4.4) verified
- [ ] Full project: All 23 acceptance criteria verified
- [ ] Performance targets met with all features active
- [ ] 30-minute stability test passes
- [ ] Production build succeeds and serves correctly

#### Final Operational Verification Procedures
1. Fresh page load: Globe renders within 5 seconds
2. Navigate landmarks with Q/W/E/R: All work correctly
3. Cycle through all 4 shader modes: All render correctly
4. Enable all 6 data layers: Globe shows all data simultaneously
5. Adjust shader parameters: Real-time visual updates
6. Toggle layers individually: Clean enable/disable
7. Simulate API failures: Graceful degradation per layer
8. Check FPS: 20+ fps with everything active
9. Check memory: Under 2GB
10. 30-minute soak test: No degradation

---

## Quality Checklist

- [x] Design Doc consistency verification (all ACs mapped to tasks)
- [x] Phase composition based on technical dependencies
- [x] All requirements converted to tasks (FR-1 through FR-12 covered)
- [x] Quality assurance exists in final phase (Task 4.3)
- [x] E2E verification procedures placed at integration points
- [x] Risks and countermeasures documented
- [x] OpenSky OAuth2 migration flagged with mitigation

## Completion Criteria

- [ ] All phases completed (1 through 4)
- [ ] Each phase's operational verification procedures executed
- [ ] All 23 Design Doc acceptance criteria satisfied
- [ ] All unit tests pass with 80%+ coverage on non-rendering logic
- [ ] Production build succeeds and serves correctly
- [ ] 30-minute stability test with all features passes
- [ ] User review and approval obtained

## Progress Tracking

### Phase 1: World and Camera System
- Start: ____-__-__ __:__
- Complete: ____-__-__ __:__
- Notes:

### Phase 2: Post-Processing Shaders
- Start: ____-__-__ __:__
- Complete: ____-__-__ __:__
- Notes:

### Phase 3: Data Fusion Layers
- Start: ____-__-__ __:__
- Complete: ____-__-__ __:__
- Notes:

### Phase 4: Street-Level Data
- Start: ____-__-__ __:__
- Complete: ____-__-__ __:__
- Notes:

## Notes

### Pre-Phase 3 Action Item
- **Register for OpenSky Network OAuth2 credentials IMMEDIATELY** (before 2026-03-18)
- URL: https://opensky-network.org/ (check for OAuth2 registration/migration instructions)
- Store client_id and client_secret in `.env` file

### Parallel Task Opportunities
- Tasks 2.2, 2.3, 2.4, 2.5 (individual shader modes) can be developed in parallel
- Tasks 3.2, 3.3, 3.4, 3.5 (individual data layers) can be developed in parallel
- Tasks 4.1, 4.2 (traffic and CCTV) can be developed in parallel

### Vibe Coding Workflow
Each task is designed to be handed to an AI coding agent with sufficient context:
1. Read the task description and deliverables
2. Reference the Design Doc interfaces and contracts
3. Implement following the completion criteria
4. Verify using the verification steps
5. Report back completion status before moving to next task

### CelesTrak TLE Format Note
CelesTrak is expected to transition to 6-digit catalog numbers around July 2026. The satellite.js library should handle this, but monitor CelesTrak announcements during Phase 3 development.
