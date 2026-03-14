import { Viewer, PostProcessStage } from 'cesium';
import { createCRTStage } from './crt-mode';
import { createNVGStage } from './nvg-mode';
import { createFLIRStage } from './flir-mode';
import { createCelStage } from './cel-mode';

export type ShaderMode = 'none' | 'crt' | 'nvg' | 'flir' | 'cel';

const AVAILABLE_MODES: ShaderMode[] = ['none', 'crt', 'nvg', 'flir', 'cel'];

interface ShaderParam {
  name: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

const MODE_PARAMS: Record<string, ShaderParam[]> = {
  crt: [
    { name: 'scanlineIntensity', min: 0, max: 1, step: 0.05, default: 0.5 },
    { name: 'pixelation', min: 1, max: 20, step: 1, default: 1 },
    { name: 'curvature', min: 0, max: 1, step: 0.05, default: 0.3 },
  ],
  nvg: [
    { name: 'greenTint', min: 0, max: 1, step: 0.05, default: 0.8 },
    { name: 'contrast', min: 0.5, max: 3, step: 0.1, default: 1.8 },
    { name: 'noiseIntensity', min: 0, max: 1, step: 0.05, default: 0.3 },
  ],
  flir: [
    { name: 'contrast', min: 0.5, max: 3, step: 0.1, default: 1.5 },
    { name: 'noiseIntensity', min: 0, max: 0.5, step: 0.05, default: 0.1 },
  ],
  cel: [
    { name: 'levels', min: 2, max: 16, step: 1, default: 6 },
    { name: 'edgeStrength', min: 0, max: 2, step: 0.1, default: 0.8 },
    { name: 'saturation', min: 0.5, max: 2, step: 0.1, default: 1.3 },
  ],
};

let stages: Record<string, PostProcessStage> = {};
let currentMode: ShaderMode = 'none';
let viewerRef: Viewer | null = null;

export function initShaderPipeline(viewer: Viewer): void {
  viewerRef = viewer;

  const stageFactories: Record<string, () => PostProcessStage> = {
    crt: createCRTStage,
    nvg: createNVGStage,
    flir: createFLIRStage,
    cel: createCelStage,
  };

  for (const [name, factory] of Object.entries(stageFactories)) {
    const stage = factory();
    stage.enabled = false;
    viewer.scene.postProcessStages.add(stage);
    stages[name] = stage;
  }

  currentMode = 'none';
}

export function setMode(mode: ShaderMode): void {
  // Disable all stages
  for (const stage of Object.values(stages)) {
    stage.enabled = false;
  }

  // Enable selected
  if (mode !== 'none' && stages[mode]) {
    stages[mode].enabled = true;
  }

  currentMode = mode;
}

export function setParameter(name: string, value: number): void {
  if (currentMode === 'none' || !stages[currentMode]) return;
  const stage = stages[currentMode];
  const uniforms = stage.uniforms as Record<string, unknown>;
  uniforms[name] = value;
}

export function getParameters(): Record<string, number> {
  if (currentMode === 'none' || !stages[currentMode]) return {};
  const stage = stages[currentMode];
  const uniforms = stage.uniforms as Record<string, unknown>;
  const params: Record<string, number> = {};
  const paramDefs = MODE_PARAMS[currentMode] || [];
  for (const p of paramDefs) {
    params[p.name] = uniforms[p.name] as number;
  }
  return params;
}

export function getAvailableModes(): ShaderMode[] {
  return [...AVAILABLE_MODES];
}

export function getCurrentMode(): ShaderMode {
  return currentMode;
}

export function getModeParams(mode: ShaderMode): ShaderParam[] {
  return MODE_PARAMS[mode] || [];
}
