import { PostProcessStage } from 'cesium';

const CEL_FRAGMENT_SHADER = `
  uniform sampler2D colorTexture;
  in vec2 v_textureCoordinates;

  uniform float levels;
  uniform float edgeStrength;
  uniform float saturation;

  void main() {
    vec2 uv = v_textureCoordinates;
    vec2 texelSize = 1.0 / vec2(textureSize(colorTexture, 0));

    vec4 texColor = texture(colorTexture, uv);

    // Boost saturation
    float gray = dot(texColor.rgb, vec3(0.299, 0.587, 0.114));
    vec3 saturated = mix(vec3(gray), texColor.rgb, saturation);

    // Quantize colors into discrete steps
    vec3 quantized = floor(saturated * levels + 0.5) / levels;

    // Sobel edge detection
    float tl = dot(texture(colorTexture, uv + vec2(-texelSize.x,  texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));
    float t  = dot(texture(colorTexture, uv + vec2( 0.0,          texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));
    float tr = dot(texture(colorTexture, uv + vec2( texelSize.x,  texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));
    float ml = dot(texture(colorTexture, uv + vec2(-texelSize.x,  0.0)).rgb,         vec3(0.299, 0.587, 0.114));
    float mr = dot(texture(colorTexture, uv + vec2( texelSize.x,  0.0)).rgb,         vec3(0.299, 0.587, 0.114));
    float bl = dot(texture(colorTexture, uv + vec2(-texelSize.x, -texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));
    float b  = dot(texture(colorTexture, uv + vec2( 0.0,         -texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));
    float br = dot(texture(colorTexture, uv + vec2( texelSize.x, -texelSize.y)).rgb, vec3(0.299, 0.587, 0.114));

    float sobelX = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
    float sobelY = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
    float edge = sqrt(sobelX * sobelX + sobelY * sobelY);

    // Apply edge as dark outline
    float edgeFactor = 1.0 - smoothstep(0.05, 0.15, edge * edgeStrength);
    vec3 finalColor = quantized * edgeFactor;

    out_FragColor = vec4(finalColor, 1.0);
  }
`;

export function createCelStage(): PostProcessStage {
  return new PostProcessStage({
    fragmentShader: CEL_FRAGMENT_SHADER,
    uniforms: {
      levels: 6.0,
      edgeStrength: 0.8,
      saturation: 1.3,
    },
  });
}
