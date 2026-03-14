import { PostProcessStage } from 'cesium';

const FLIR_FRAGMENT_SHADER = `
  uniform sampler2D colorTexture;
  in vec2 v_textureCoordinates;

  uniform float contrast;
  uniform float noiseIntensity;

  float rand(vec2 co, float seed) {
    return fract(sin(dot(co.xy + seed, vec2(12.9898, 78.233))) * 43758.5453);
  }

  vec3 thermalRamp(float t) {
    // black -> blue -> purple -> red -> orange -> yellow -> white
    if (t < 0.15) {
      return mix(vec3(0.0), vec3(0.0, 0.0, 0.5), t / 0.15);
    } else if (t < 0.3) {
      return mix(vec3(0.0, 0.0, 0.5), vec3(0.5, 0.0, 0.5), (t - 0.15) / 0.15);
    } else if (t < 0.5) {
      return mix(vec3(0.5, 0.0, 0.5), vec3(1.0, 0.0, 0.0), (t - 0.3) / 0.2);
    } else if (t < 0.7) {
      return mix(vec3(1.0, 0.0, 0.0), vec3(1.0, 0.5, 0.0), (t - 0.5) / 0.2);
    } else if (t < 0.85) {
      return mix(vec3(1.0, 0.5, 0.0), vec3(1.0, 1.0, 0.0), (t - 0.7) / 0.15);
    } else {
      return mix(vec3(1.0, 1.0, 0.0), vec3(1.0, 1.0, 1.0), (t - 0.85) / 0.15);
    }
  }

  void main() {
    vec2 uv = v_textureCoordinates;
    vec4 texColor = texture(colorTexture, uv);

    // Convert to luminance
    float lum = dot(texColor.rgb, vec3(0.299, 0.587, 0.114));

    // Boost contrast
    lum = clamp((lum - 0.5) * contrast + 0.5, 0.0, 1.0);

    // Map to thermal ramp
    vec3 thermal = thermalRamp(lum);

    // Add sensor noise
    float seed = czm_frameNumber * 0.01;
    float noise = rand(uv, seed) * 2.0 - 1.0;
    thermal += noise * noiseIntensity;

    out_FragColor = vec4(clamp(thermal, 0.0, 1.0), 1.0);
  }
`;

export function createFLIRStage(): PostProcessStage {
  return new PostProcessStage({
    fragmentShader: FLIR_FRAGMENT_SHADER,
    uniforms: {
      contrast: 1.5,
      noiseIntensity: 0.1,
    },
  });
}
