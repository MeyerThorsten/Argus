import { PostProcessStage } from 'cesium';

const CRT_FRAGMENT_SHADER = `
  uniform sampler2D colorTexture;
  in vec2 v_textureCoordinates;

  uniform float scanlineIntensity;
  uniform float pixelation;
  uniform float curvature;

  void main() {
    // Barrel distortion
    vec2 uv = v_textureCoordinates;
    vec2 centered = uv - 0.5;
    float dist = dot(centered, centered);
    vec2 distorted = uv + centered * dist * curvature * 0.5;

    // Check bounds after distortion
    if (distorted.x < 0.0 || distorted.x > 1.0 || distorted.y < 0.0 || distorted.y > 1.0) {
      out_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    // Pixelation
    vec2 texSize = vec2(textureSize(colorTexture, 0));
    vec2 pixelUV = distorted;
    if (pixelation > 1.0) {
      vec2 pixelSize = texSize / pixelation;
      pixelUV = floor(distorted * pixelSize) / pixelSize;
    }

    // Chromatic aberration
    float aberration = 0.002 * curvature;
    float r = texture(colorTexture, pixelUV + vec2(aberration, 0.0)).r;
    float g = texture(colorTexture, pixelUV).g;
    float b = texture(colorTexture, pixelUV - vec2(aberration, 0.0)).b;
    vec3 color = vec3(r, g, b);

    // Scanlines
    float scanline = sin(distorted.y * texSize.y * 3.14159) * 0.5 + 0.5;
    scanline = mix(1.0, scanline, scanlineIntensity);
    color *= scanline;

    // Vignette
    float vignette = 1.0 - dist * 2.0;
    vignette = clamp(vignette, 0.0, 1.0);
    vignette = smoothstep(0.0, 0.7, vignette);
    color *= vignette;

    out_FragColor = vec4(color, 1.0);
  }
`;

export function createCRTStage(): PostProcessStage {
  return new PostProcessStage({
    fragmentShader: CRT_FRAGMENT_SHADER,
    uniforms: {
      scanlineIntensity: 0.5,
      pixelation: 1.0,
      curvature: 0.3,
    },
  });
}
