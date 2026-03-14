import { PostProcessStage } from 'cesium';

const NVG_FRAGMENT_SHADER = `
  uniform sampler2D colorTexture;
  in vec2 v_textureCoordinates;

  uniform float greenTint;
  uniform float contrast;
  uniform float noiseIntensity;

  float rand(vec2 co, float seed) {
    return fract(sin(dot(co.xy + seed, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    vec2 uv = v_textureCoordinates;
    vec4 texColor = texture(colorTexture, uv);

    // Convert to grayscale
    float gray = dot(texColor.rgb, vec3(0.299, 0.587, 0.114));

    // Boost contrast
    gray = clamp((gray - 0.5) * contrast + 0.5, 0.0, 1.0);

    // Apply green tint
    vec3 nightVision = vec3(
      gray * (1.0 - greenTint) * 0.2,
      gray * (0.5 + greenTint * 0.5),
      gray * (1.0 - greenTint) * 0.1
    );

    // Animated noise grain
    float seed = czm_frameNumber * 0.01;
    float noise = rand(uv, seed) * 2.0 - 1.0;
    nightVision += noise * noiseIntensity * 0.15;

    // Circular vignette
    vec2 centered = uv - 0.5;
    float dist = length(centered);
    float vignette = 1.0 - smoothstep(0.3, 0.7, dist);
    nightVision *= vignette;

    out_FragColor = vec4(nightVision, 1.0);
  }
`;

export function createNVGStage(): PostProcessStage {
  return new PostProcessStage({
    fragmentShader: NVG_FRAGMENT_SHADER,
    uniforms: {
      greenTint: 0.8,
      contrast: 1.8,
      noiseIntensity: 0.3,
    },
  });
}
